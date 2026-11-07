import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ComposedChart, Line, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'
import type { Category, WorkoutData } from '../types'
import { CATEGORIES, CATEGORY_ICONS } from '../data/exercises'
import {
  buildExerciseIndex, buildNextTargets, buildRepBests, buildSessionPoints, daysBetween,
  dayType, detectKind, findComparable, fmtNum, relativeDay, todayKey,
  type ExerciseKind, type SessionPoint,
} from '../utils/exerciseStats'

interface Props {
  data: WorkoutData
}

type RangeKey = '1m' | '3m' | '6m' | 'all'
const RANGES: { key: RangeKey; label: string; months: number | null }[] = [
  { key: '1m', label: '1ヶ月', months: 1 },
  { key: '3m', label: '3ヶ月', months: 3 },
  { key: '6m', label: '6ヶ月', months: 6 },
  { key: 'all', label: '全期間', months: null },
]

type MetricKey = 'e1rm' | 'topWeight' | 'volume' | 'maxReps' | 'totalReps' | 'duration' | 'distance'
const METRICS: Record<MetricKey, { label: string; unit: string; bar?: boolean }> = {
  e1rm: { label: '推定1RM', unit: 'kg' },
  topWeight: { label: '最大重量', unit: 'kg' },
  volume: { label: 'ボリューム', unit: 'kg', bar: true },
  maxReps: { label: '最大レップ', unit: '回' },
  totalReps: { label: '総レップ', unit: '回', bar: true },
  duration: { label: '時間', unit: '分', bar: true },
  distance: { label: '距離', unit: 'km', bar: true },
}
const METRICS_BY_KIND: Record<ExerciseKind, MetricKey[]> = {
  weighted: ['e1rm', 'topWeight', 'volume'],
  bodyweight: ['maxReps', 'totalReps'],
  cardio: ['duration', 'distance'],
}

const SELECTED_KEY = 'graph_selected_exercise'
const ACCENT = '#00d4ff'
const PR_COLOR = '#39ff14'

function cutoffKey(months: number | null): string {
  if (months == null) return '0000-00-00'
  const d = new Date()
  d.setMonth(d.getMonth() - months)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

const fmtDate = (key: string) => `${+key.slice(5, 7)}/${+key.slice(8, 10)}`

function metricValue(p: SessionPoint, m: MetricKey): number | null {
  const v = p[m]
  return v == null ? null : Math.round(v * 10) / 10
}

function isPRFor(p: SessionPoint, m: MetricKey): boolean {
  if (m === 'e1rm') return p.isE1rmPR
  if (m === 'topWeight') return p.isWeightPR
  if (m === 'maxReps') return p.isRepsPR
  return false
}

function setLabel(kind: ExerciseKind, st: SessionPoint['sets'][number]): string {
  if (kind === 'cardio') {
    const parts = []
    if (st.duration) parts.push(`${fmtNum(st.duration)}分`)
    if (st.distance) parts.push(`${fmtNum(st.distance, 2)}km`)
    return parts.join(' / ') || '-'
  }
  if (kind === 'bodyweight' || st.weight <= 0) return `${st.reps}回`
  return `${fmtNum(st.weight)}×${st.reps}`
}

// ── 小物 ─────────────────────────────────────────────────────────────────────

function StatTile({ label, value, unit, sub, tone }: {
  label: string; value: string; unit?: string; sub?: string; tone?: 'up' | 'down' | 'pr'
}) {
  const color = tone === 'up' || tone === 'pr' ? 'text-accentGreen' : tone === 'down' ? 'text-rose-400' : 'text-white'
  return (
    <div className="bg-card border border-border rounded-2xl px-3 py-3 min-w-0">
      <div className="text-[11px] text-muted mb-1">{label}</div>
      <div className={`text-xl font-bold leading-tight ${color}`}>
        {value}
        {unit && <span className="text-xs font-medium text-muted ml-0.5">{unit}</span>}
      </div>
      {sub && <div className="text-[11px] text-muted mt-1 truncate">{sub}</div>}
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mb-4">
      <div className="flex items-baseline justify-between mb-2 px-1">
        <h2 className="text-sm font-bold text-white">{title}</h2>
        {hint && <span className="text-[11px] text-muted">{hint}</span>}
      </div>
      {children}
    </section>
  )
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ChartTooltip = ({ active, payload, unit }: any) => {
  if (!active || !payload?.length) return null
  const p = payload[0].payload as SessionPoint & { value: number | null; pr: boolean }
  return (
    <div className="bg-surface border border-border rounded-xl px-3 py-2 text-xs shadow-xl">
      <div className="text-muted mb-1">{p.date.replace(/-/g, '/')}</div>
      <div className="font-bold text-sm" style={{ color: p.pr ? PR_COLOR : ACCENT }}>
        {p.value == null ? '-' : `${fmtNum(p.value)} ${unit}`}{p.pr ? '  PR' : ''}
      </div>
    </div>
  )
}

// ── 種目ピッカー ─────────────────────────────────────────────────────────────

function ExercisePicker({ items, selectedKey, onSelect, onClose }: {
  items: ReturnType<typeof buildExerciseIndex>
  selectedKey: string | null
  onSelect: (key: string) => void
  onClose: () => void
}) {
  const [cat, setCat] = useState<Category | 'all'>('all')
  const [q, setQ] = useState('')
  const cats = CATEGORIES.filter(c => items.some(i => i.category === c))
  const list = items.filter(i => (cat === 'all' || i.category === cat) && (!q || i.name.includes(q)))

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60" onClick={onClose}>
      <div
        className="bg-surface border-t border-border rounded-t-3xl max-h-[80vh] flex flex-col slide-in"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-4 pt-3 pb-2 shrink-0">
          <div className="w-10 h-1 rounded-full bg-border mx-auto mb-3" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="種目名で検索"
            className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-muted mb-2 outline-none focus:border-accent/60"
          />
          <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
            {(['all', ...cats] as const).map(c => (
              <button
                key={c}
                onClick={() => setCat(c)}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs border ${
                  cat === c ? 'bg-accent text-bg border-accent font-bold' : 'bg-card text-muted border-border'
                }`}
              >
                {c === 'all' ? 'すべて' : `${CATEGORY_ICONS[c]} ${c}`}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-y-auto px-2 pb-8">
          {list.length === 0 && <div className="text-center text-sm text-muted py-10">該当する種目がありません</div>}
          {list.map(i => (
            <button
              key={i.key}
              onClick={() => { onSelect(i.key); onClose() }}
              className={`w-full flex items-center gap-3 px-3 py-3 rounded-xl text-left ${
                i.key === selectedKey ? 'bg-accent/15' : 'active:bg-card'
              }`}
            >
              <span className="text-base w-6 text-center">{CATEGORY_ICONS[i.category]}</span>
              <span className="flex-1 min-w-0">
                <span className={`block text-sm truncate ${i.key === selectedKey ? 'text-accent font-bold' : 'text-white'}`}>
                  {i.name}
                </span>
                <span className="block text-[11px] text-muted">{i.category}・{i.count}回</span>
              </span>
              <span className="text-[11px] text-muted shrink-0">{relativeDay(i.lastDate)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── 本体 ─────────────────────────────────────────────────────────────────────

export default function GraphScreen({ data }: Props) {
  const index = useMemo(() => buildExerciseIndex(data), [data])

  const [selectedKey, setSelectedKey] = useState<string | null>(() => {
    try { return localStorage.getItem(SELECTED_KEY) } catch { return null }
  })
  const [pickerOpen, setPickerOpen] = useState(false)
  const [range, setRange] = useState<RangeKey>('3m')
  const [metric, setMetric] = useState<MetricKey>('e1rm')
  const [showAllHistory, setShowAllHistory] = useState(false)

  // 選択中の種目が存在しなければ最近やった種目へ
  const current = index.find(i => i.key === selectedKey) ?? index[0] ?? null
  useEffect(() => {
    if (!current) return
    try { localStorage.setItem(SELECTED_KEY, current.key) } catch { /* ignore */ }
  }, [current])

  const points = useMemo(
    () => (current ? buildSessionPoints(data, current.category, current.name) : []),
    [data, current],
  )
  const kind: ExerciseKind = current ? detectKind(current.category, points) : 'weighted'
  const metrics = METRICS_BY_KIND[kind]
  const activeMetric: MetricKey = metrics.includes(metric) ? metric : metrics[0]

  const rangeMonths = RANGES.find(r => r.key === range)!.months
  const inRange = useMemo(() => {
    const c = cutoffKey(rangeMonths)
    return points.filter(p => p.date >= c)
  }, [points, rangeMonths])

  const chartData = inRange.map(p => ({
    ...p,
    label: fmtDate(p.date),
    value: metricValue(p, activeMetric),
    pr: isPRFor(p, activeMetric),
  }))

  // ── サマリー指標 ──
  const last = points[points.length - 1]
  const prev = kind === 'weighted' ? findComparable(points) : points[points.length - 2]
  const bestE1rmPoint = points.reduce<SessionPoint | null>(
    (b, p) => (p.e1rm != null && (!b || p.e1rm > (b.e1rm ?? 0)) ? p : b), null,
  )
  const bestWeightPoint = points.reduce<SessionPoint | null>(
    (b, p) => (p.topWeight > 0 && (!b || p.topWeight > b.topWeight) ? p : b), null,
  )
  const bestRepsPoint = points.reduce<SessionPoint | null>(
    (b, p) => (!b || p.maxReps > b.maxReps ? p : b), null,
  )

  const trend = useMemo(() => {
    const vals = inRange.map(p => metricValue(p, activeMetric)).filter((v): v is number => v != null)
    if (vals.length < 2) return null
    const first = vals[0]
    const lastV = vals[vals.length - 1]
    return { diff: lastV - first, pct: first > 0 ? ((lastV - first) / first) * 100 : 0 }
  }, [inRange, activeMetric])

  const frequency = useMemo(() => {
    if (inRange.length === 0) return 0
    const start = rangeMonths == null ? inRange[0].date : cutoffKey(rangeMonths)
    const weeks = Math.max(1, daysBetween(start, todayKey()) / 7)
    return inRange.length / weeks
  }, [inRange, rangeMonths])

  const repBests = useMemo(() => (kind === 'weighted' ? buildRepBests(points) : []), [points, kind])
  const nextTargets = useMemo(() => (kind === 'weighted' ? buildNextTargets(points) : []), [points, kind])

  const history = [...inRange].reverse()
  const historyShown = showAllHistory ? history : history.slice(0, 8)

  // ── 空状態 ──
  if (!current) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted">
        <div className="text-4xl mb-3">📊</div>
        <div className="text-sm">まだ記録がありません</div>
        <div className="text-xs mt-1">記録タブでトレーニングを記録すると、ここに種目ごとの分析が出ます</div>
      </div>
    )
  }

  const m = METRICS[activeMetric]

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="px-4 pt-4 pb-8">
        {/* 種目セレクタ */}
        <button
          onClick={() => setPickerOpen(true)}
          className="w-full flex items-center gap-3 bg-card border border-border rounded-2xl px-4 py-3 mb-4 text-left active:border-accent/50"
        >
          <span className="text-2xl">{CATEGORY_ICONS[current.category]}</span>
          <span className="flex-1 min-w-0">
            <span className="block text-base font-bold text-white truncate">{current.name}</span>
            <span className="block text-xs text-muted">
              {current.category}・全{current.count}回・最終 {relativeDay(current.lastDate)}
            </span>
          </span>
          <span className="text-muted text-sm">変更 ▾</span>
        </button>

        {/* サマリー */}
        <div className="grid grid-cols-2 gap-2 mb-4">
          {kind === 'weighted' && (
            <>
              <StatTile
                label="推定1RM 自己ベスト"
                value={bestE1rmPoint?.e1rm != null ? fmtNum(bestE1rmPoint.e1rm) : '-'}
                unit="kg"
                sub={bestE1rmPoint ? `${fmtDate(bestE1rmPoint.date)}・${relativeDay(bestE1rmPoint.date)}` : undefined}
              />
              <StatTile
                label="最大重量"
                value={bestWeightPoint ? fmtNum(bestWeightPoint.topWeight) : '-'}
                unit="kg"
                sub={bestWeightPoint ? `×${bestWeightPoint.topWeightReps}回・${fmtDate(bestWeightPoint.date)}` : undefined}
              />
            </>
          )}
          {kind === 'bodyweight' && (
            <>
              <StatTile
                label="最大レップ"
                value={bestRepsPoint ? String(bestRepsPoint.maxReps) : '-'}
                unit="回"
                sub={bestRepsPoint ? fmtDate(bestRepsPoint.date) : undefined}
              />
              <StatTile
                label="前回の総レップ"
                value={last ? String(last.totalReps) : '-'}
                unit="回"
                sub={last ? `${last.setCount}セット・${fmtDate(last.date)}` : undefined}
              />
            </>
          )}
          {kind === 'cardio' && (
            <>
              <StatTile label="最長時間" value={fmtNum(Math.max(0, ...points.map(p => p.duration)))} unit="分" />
              <StatTile label="最長距離" value={fmtNum(Math.max(0, ...points.map(p => p.distance)), 2)} unit="km" />
            </>
          )}
          <StatTile
            label={`${m.label}の変化（${RANGES.find(r => r.key === range)!.label}）`}
            value={trend ? `${trend.diff >= 0 ? '+' : ''}${fmtNum(trend.diff)}` : '-'}
            unit={trend ? m.unit : undefined}
            sub={trend ? `${trend.pct >= 0 ? '+' : ''}${fmtNum(trend.pct)}%` : '記録が2回以上で表示'}
            tone={trend ? (trend.diff > 0 ? 'up' : trend.diff < 0 ? 'down' : undefined) : undefined}
          />
          <StatTile
            label="頻度"
            value={fmtNum(frequency)}
            unit="回/週"
            sub={`期間内 ${inRange.length}回`}
          />
        </div>

        {/* 前回 vs 前々回 ＋ 次回の目安 */}
        {last && (
          <Section title="前回の記録" hint={`${last.date.replace(/-/g, '/')}（${relativeDay(last.date)}）`}>
            <div className="bg-card border border-border rounded-2xl p-4">
              <div className="flex flex-wrap gap-1.5 mb-3">
                {last.sets.map((st, i) => (
                  <span key={i} className="px-2.5 py-1 rounded-lg bg-bg border border-border text-sm text-white font-medium">
                    {setLabel(kind, st)}
                    {st.grip && <span className="text-[10px] text-muted ml-1">{st.grip}</span>}
                  </span>
                ))}
              </div>
              {prev && kind !== 'cardio' && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                  {kind === 'weighted' && last.e1rm != null && prev.e1rm != null && (
                    <Delta label="推定1RM" now={last.e1rm} before={prev.e1rm} unit="kg" />
                  )}
                  {kind === 'weighted' && <Delta label="ボリューム" now={last.volume} before={prev.volume} unit="kg" />}
                  {kind === 'bodyweight' && <Delta label="総レップ" now={last.totalReps} before={prev.totalReps} unit="回" />}
                  <span className="ml-auto">
                    比較: {fmtDate(prev.date)}{kind === 'weighted' && (dayType(prev) === dayType(last) ? (dayType(last) === 'heavy' ? '（高重量日）' : '（高回数日）') : '')}
                  </span>
                </div>
              )}
              {nextTargets.length > 0 && (
                <div className="mt-3 pt-3 border-t border-border/60">
                  <div className="text-[11px] text-muted mb-1.5">次回の目安（これを超えれば推定1RMの自己ベスト更新）</div>
                  <div className="flex gap-2">
                    {nextTargets.map(t => (
                      <span key={t.weight} className="flex-1 text-center px-2 py-2 rounded-xl bg-accentGreen/10 border border-accentGreen/30 text-accentGreen font-bold text-sm">
                        {fmtNum(t.weight)}kg × {t.reps}回
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {kind === 'bodyweight' && bestRepsPoint && (
                <div className="mt-3 pt-3 border-t border-border/60 text-xs text-muted">
                  次回の目安: <span className="text-accentGreen font-bold">{bestRepsPoint.maxReps + 1}回</span>（最大レップ更新）
                </div>
              )}
            </div>
          </Section>
        )}

        {/* 推移グラフ */}
        <Section title="推移">
          <div className="bg-card border border-border rounded-2xl p-3">
            <div className="flex gap-1.5 mb-2">
              {metrics.map(k => (
                <button
                  key={k}
                  onClick={() => setMetric(k)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium border ${
                    activeMetric === k ? 'bg-accent/20 text-accent border-accent/40' : 'text-muted border-border'
                  }`}
                >
                  {METRICS[k].label}
                </button>
              ))}
            </div>
            {chartData.filter(d => d.value != null).length === 0 ? (
              <div className="flex items-center justify-center h-44 text-sm text-muted">この期間の記録はありません</div>
            ) : (
              <ResponsiveContainer width="100%" height={200}>
                <ComposedChart data={chartData} margin={{ top: 10, right: 6, bottom: 0, left: -18 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#2a2a4a" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#8892a4', fontSize: 10 }} tickLine={false} axisLine={{ stroke: '#2a2a4a' }} minTickGap={12} />
                  <YAxis
                    tick={{ fill: '#8892a4', fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    domain={m.bar ? [0, 'auto'] : ['auto', 'auto']}
                    allowDecimals={false}
                  />
                  <Tooltip content={<ChartTooltip unit={m.unit} />} cursor={{ stroke: '#2a2a4a' }} />
                  {m.bar ? (
                    <Bar dataKey="value" fill={ACCENT} radius={[4, 4, 0, 0]} maxBarSize={22} />
                  ) : (
                    <Line
                      type="monotone"
                      dataKey="value"
                      stroke={ACCENT}
                      strokeWidth={2}
                      connectNulls
                      isAnimationActive={false}
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      dot={(props: any) => {
                        const { cx, cy, payload, index } = props
                        if (cx == null || cy == null || payload.value == null) return <g key={index} />
                        return payload.pr
                          ? <circle key={index} cx={cx} cy={cy} r={5} fill={PR_COLOR} stroke="#0f0f1a" strokeWidth={2} />
                          : <circle key={index} cx={cx} cy={cy} r={3} fill={ACCENT} />
                      }}
                      activeDot={{ r: 6 }}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            )}
            <div className="mt-1 px-1 space-y-0.5">
              {!m.bar && <div className="text-[10px] text-accentGreen">● 自己ベスト更新</div>}
              {activeMetric === 'e1rm' && <div className="text-[10px] text-muted">推定1RM＝重量×(1+回数/30)。12回以下のセットで計算</div>}
              {activeMetric === 'volume' && <div className="text-[10px] text-muted">ボリューム＝重量×回数の合計</div>}
            </div>
            <div className="flex gap-1.5 mt-3">
              {RANGES.map(r => (
                <button
                  key={r.key}
                  onClick={() => setRange(r.key)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium ${
                    range === r.key ? 'bg-bg text-white border border-border' : 'text-muted'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        </Section>

        {/* レップ別ベスト */}
        {repBests.length > 0 && (
          <Section title="レップ数別ベスト" hint="全期間">
            <div className="bg-card border border-border rounded-2xl p-3">
              <div className="grid grid-cols-4 gap-1.5">
                {repBests.map(r => (
                  <div
                    key={r.reps}
                    className={`rounded-xl px-2 py-2 text-center border ${
                      r.dominated ? 'border-border/40 opacity-45' : 'border-border bg-bg'
                    }`}
                  >
                    <div className="text-[10px] text-muted">{r.reps}回</div>
                    <div className="text-sm font-bold text-white">{fmtNum(r.weight)}<span className="text-[10px] text-muted">kg</span></div>
                    <div className="text-[9px] text-muted">{fmtDate(r.date)}</div>
                  </div>
                ))}
              </div>
              <div className="text-[10px] text-muted mt-2 px-1">
                薄い表示は「もっと多い回数で同じ重量以上を挙げている」もの
              </div>
            </div>
          </Section>
        )}

        {/* 履歴 */}
        <Section title="履歴" hint={`${RANGES.find(r => r.key === range)!.label}・${history.length}回`}>
          <div className="bg-card border border-border rounded-2xl overflow-hidden">
            {history.length === 0 && <div className="text-center text-sm text-muted py-8">この期間の記録はありません</div>}
            {historyShown.map(p => (
              <div key={p.sessionId + p.date} className="px-4 py-3 border-b border-border/50 last:border-0">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="text-sm text-white font-medium">{fmtDate(p.date)}</span>
                  {(p.isE1rmPR || p.isWeightPR || (kind === 'bodyweight' && p.isRepsPR)) && (
                    <span className="text-[10px] font-bold text-bg bg-accentGreen rounded px-1.5 py-0.5">PR</span>
                  )}
                  <span className="ml-auto text-xs text-muted">
                    {kind === 'weighted' && `${p.e1rm != null ? `1RM ${fmtNum(p.e1rm)}・` : ''}${fmtNum(p.volume, 0)}kg`}
                    {kind === 'bodyweight' && `計${p.totalReps}回`}
                    {kind === 'cardio' && `${fmtNum(p.duration)}分${p.distance ? `・${fmtNum(p.distance, 2)}km` : ''}`}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {p.sets.map((st, i) => (
                    <span key={i} className="text-xs text-white/85 bg-bg rounded-md px-1.5 py-0.5">
                      {setLabel(kind, st)}
                    </span>
                  ))}
                </div>
              </div>
            ))}
            {history.length > 8 && (
              <button
                onClick={() => setShowAllHistory(v => !v)}
                className="w-full py-3 text-xs text-accent border-t border-border/50"
              >
                {showAllHistory ? '閉じる' : `すべて表示（残り${history.length - 8}回）`}
              </button>
            )}
          </div>
        </Section>
      </div>

      {pickerOpen && (
        <ExercisePicker
          items={index}
          selectedKey={current.key}
          onSelect={k => { setSelectedKey(k); setShowAllHistory(false) }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  )
}

function Delta({ label, now, before, unit }: { label: string; now: number; before: number; unit: string }) {
  const d = now - before
  const color = d > 0 ? 'text-accentGreen' : d < 0 ? 'text-rose-400' : 'text-muted'
  return (
    <span>
      {label} <span className={`font-bold ${color}`}>{d >= 0 ? '+' : ''}{fmtNum(d)}{unit}</span>
    </span>
  )
}

