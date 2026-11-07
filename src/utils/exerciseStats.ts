/**
 * exerciseStats.ts — 種目別分析のための純粋関数群（UI非依存）
 *
 * - 1セッション内で同じ種目が複数回出てくる場合（instanceId違い）は1点にまとめる
 * - 推定1RMは Epley式 w × (1 + r/30)。13レップ以上は推定が大きく外れるので計算に使わない
 * - PR判定は全期間を時系列に走査して「その時点での自己ベスト更新か」を記録する
 */
import type { Category, WorkoutData } from '../types'

export type ExerciseKind = 'weighted' | 'bodyweight' | 'cardio'

export const E1RM_MAX_REPS = 12

export interface SetLite {
  weight: number
  reps: number
  duration: number
  distance: number
  grip?: string
}

export interface SessionPoint {
  sessionId: string
  date: string // YYYY-MM-DD
  sets: SetLite[]
  setCount: number
  topWeight: number
  topWeightReps: number // トップ重量で出した最大レップ
  e1rm: number | null
  volume: number
  totalReps: number
  maxReps: number
  duration: number
  distance: number
  isE1rmPR: boolean
  isWeightPR: boolean
  isRepsPR: boolean
}

export interface ExerciseIndexItem {
  key: string
  category: Category
  name: string
  count: number
  lastDate: string
}

export const exKey = (category: string, name: string) => `${category}/${name}`

export function epley(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0
  if (reps === 1) return weight
  return weight * (1 + reps / 30)
}

/** 記録のある種目一覧（最終実施日の新しい順） */
export function buildExerciseIndex(data: WorkoutData): ExerciseIndexItem[] {
  const map = new Map<string, ExerciseIndexItem & { sessionIds: Set<string> }>()
  for (const s of data.sessions) {
    for (const ex of s.exercises) {
      if (ex.sets.length === 0) continue
      const key = exKey(ex.category, ex.name)
      let item = map.get(key)
      if (!item) {
        item = { key, category: ex.category, name: ex.name, count: 0, lastDate: '', sessionIds: new Set() }
        map.set(key, item)
      }
      if (!item.sessionIds.has(s.id)) {
        item.sessionIds.add(s.id)
        item.count++
      }
      if (s.date > item.lastDate) item.lastDate = s.date
    }
  }
  return [...map.values()]
    .map(({ sessionIds: _ignored, ...rest }) => rest)
    .sort((a, b) => b.lastDate.localeCompare(a.lastDate) || b.count - a.count)
}

export function detectKind(category: Category, points: SessionPoint[]): ExerciseKind {
  if (category === '有酸素') return 'cardio'
  const sets = points.flatMap(p => p.sets)
  if (sets.length > 0 && sets.every(s => s.reps <= 0 && s.duration > 0)) return 'cardio'
  if (sets.length > 0 && sets.every(s => s.weight <= 0)) return 'bodyweight'
  return 'weighted'
}

/** 1種目の全セッション履歴（古い順）。PRフラグは全期間で判定 */
export function buildSessionPoints(data: WorkoutData, category: Category, name: string): SessionPoint[] {
  const byDate = [...data.sessions].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''),
  )
  const points: SessionPoint[] = []
  let bestE1rm = 0
  let bestWeight = 0
  let bestReps = 0

  for (const s of byDate) {
    const entries = s.exercises.filter(e => e.category === category && e.name === name)
    if (entries.length === 0) continue
    const sets: SetLite[] = entries
      .flatMap(e => e.sets)
      .map(st => ({
        weight: st.weight ?? 0,
        reps: st.reps ?? 0,
        duration: st.durationMinutes ?? 0,
        distance: st.distanceKm ?? 0,
        grip: st.grip,
      }))
      .filter(st => st.reps > 0 || st.duration > 0 || st.distance > 0)
    if (sets.length === 0) continue

    const topWeight = Math.max(0, ...sets.map(st => st.weight))
    const topWeightReps = Math.max(0, ...sets.filter(st => st.weight === topWeight).map(st => st.reps))
    const e1rmCandidates = sets
      .filter(st => st.weight > 0 && st.reps > 0 && st.reps <= E1RM_MAX_REPS)
      .map(st => epley(st.weight, st.reps))
    const e1rm = e1rmCandidates.length ? Math.max(...e1rmCandidates) : null
    const volume = sets.reduce((sum, st) => sum + st.weight * st.reps, 0)
    const totalReps = sets.reduce((sum, st) => sum + st.reps, 0)
    const maxReps = Math.max(0, ...sets.map(st => st.reps))

    const isE1rmPR = e1rm != null && e1rm > bestE1rm + 1e-9
    const isWeightPR = topWeight > 0 && topWeight > bestWeight
    const isRepsPR = maxReps > bestReps
    if (e1rm != null) bestE1rm = Math.max(bestE1rm, e1rm)
    bestWeight = Math.max(bestWeight, topWeight)
    bestReps = Math.max(bestReps, maxReps)

    points.push({
      sessionId: s.id,
      date: s.date,
      sets,
      setCount: sets.length,
      topWeight,
      topWeightReps,
      e1rm,
      volume,
      totalReps,
      maxReps,
      duration: sets.reduce((sum, st) => sum + st.duration, 0),
      distance: sets.reduce((sum, st) => sum + st.distance, 0),
      isE1rmPR,
      isWeightPR,
      isRepsPR,
    })
  }
  // 最初の1回は「比較対象なし」なのでPR扱いしない
  if (points[0]) {
    points[0].isE1rmPR = false
    points[0].isWeightPR = false
    points[0].isRepsPR = false
  }
  return points
}

export interface RepBest {
  reps: number
  weight: number
  date: string
  /** より多いレップで同重量以上を挙げている＝実質的に上書き済み */
  dominated: boolean
}

/** レップ数ごとの最高重量（1〜20レップ） */
export function buildRepBests(points: SessionPoint[]): RepBest[] {
  const best = new Map<number, { weight: number; date: string }>()
  for (const p of points) {
    for (const st of p.sets) {
      if (st.weight <= 0 || st.reps <= 0 || st.reps > 20) continue
      const cur = best.get(st.reps)
      if (!cur || st.weight > cur.weight) best.set(st.reps, { weight: st.weight, date: p.date })
    }
  }
  const rows = [...best.entries()]
    .map(([reps, v]) => ({ reps, ...v, dominated: false }))
    .sort((a, b) => a.reps - b.reps)
  for (const r of rows) {
    r.dominated = rows.some(o => o.reps > r.reps && o.weight >= r.weight)
  }
  return rows
}

/** 高重量日(トップセット6回以下) / 中〜高回数日 の区別 */
export function dayType(p: SessionPoint): 'heavy' | 'light' {
  return p.topWeightReps > 0 && p.topWeightReps <= 6 ? 'heavy' : 'light'
}

/** 直近セッションと比べる相手：同じタイプ（高重量日どうし／高回数日どうし）の直前の回 */
export function findComparable(points: SessionPoint[]): SessionPoint | null {
  const last = points[points.length - 1]
  if (!last) return null
  for (let i = points.length - 2; i >= 0; i--) {
    if (dayType(points[i]) === dayType(last)) return points[i]
  }
  return points[points.length - 2] ?? null
}

export interface NextTarget {
  weight: number
  reps: number
}

/**
 * 推定1RMの自己ベストを超えるのに必要なレップ数を、前回のトップ重量と1段階上の重量で出す
 */
export function buildNextTargets(points: SessionPoint[]): NextTarget[] {
  const bestE1rm = Math.max(0, ...points.map(p => p.e1rm ?? 0))
  const last = points[points.length - 1]
  if (!last || bestE1rm <= 0 || last.topWeight <= 0) return []
  const w = last.topWeight
  const inc = w < 20 ? 1 : 2.5
  const out: NextTarget[] = []
  for (const weight of [w, w + inc]) {
    // Epley: w(1 + r/30) > best  ⇔  r > 30(best/w − 1)
    const reps = weight >= bestE1rm ? 1 : Math.floor(30 * (bestE1rm / weight - 1)) + 1
    if (reps >= 1 && reps <= E1RM_MAX_REPS) out.push({ weight, reps })
  }
  return out
}

export function fmtNum(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return '-'
  const r = Math.round(n * 10 ** digits) / 10 ** digits
  return Number.isInteger(r) ? String(r) : r.toFixed(digits)
}

export function todayKey(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export function daysBetween(fromKey: string, toKey: string): number {
  const a = Date.UTC(+fromKey.slice(0, 4), +fromKey.slice(5, 7) - 1, +fromKey.slice(8, 10))
  const b = Date.UTC(+toKey.slice(0, 4), +toKey.slice(5, 7) - 1, +toKey.slice(8, 10))
  return Math.round((b - a) / 86_400_000)
}

export function relativeDay(dateKey: string): string {
  const d = daysBetween(dateKey, todayKey())
  if (d <= 0) return '今日'
  if (d === 1) return '昨日'
  if (d < 7) return `${d}日前`
  if (d < 31) return `${Math.floor(d / 7)}週間前`
  return `${Math.floor(d / 30)}ヶ月前`
}
