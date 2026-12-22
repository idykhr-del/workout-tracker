import type { RestTimer, WorkoutSession } from '../types'

/** セット間レストの上限（秒）。設定の restSeconds（カロリー計算用）とは無関係 */
export const REST_LIMIT_SECONDS = 120

/** 経過秒数（切り捨て）。加算ではなく時刻の差で求めるので、画面ロック後も正しい */
export function restElapsedSeconds(timer: RestTimer, now = Date.now()): number {
  return Math.max(0, Math.floor(((timer.stoppedAt ?? now) - timer.startedAt) / 1000))
}

/** 上限を超えた秒数。超過がなければ undefined */
export function restOverSeconds(timer: RestTimer, now = Date.now()): number | undefined {
  const over = restElapsedSeconds(timer, now) - REST_LIMIT_SECONDS
  return over >= 1 ? over : undefined
}

/** 計測状態は下書き専用の一時データ。完了セッションとして保存する前に取り除く */
export function withoutRestTimer(session: WorkoutSession): WorkoutSession {
  const { restTimer: _omit, ...rest } = session
  return rest
}

export function formatElapsed(sec: number): string {
  if (sec < 0) sec = 0
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
}
