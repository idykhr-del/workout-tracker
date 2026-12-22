import { useEffect, useState } from 'react'
import type { RestTimer } from '../types'
import { REST_LIMIT_SECONDS, formatElapsed, restElapsedSeconds } from '../utils/restTimer'

interface Props {
  timer: RestTimer
  /** 「セット開始」⇔「計測に戻る」の切り替え */
  onToggleStop: () => void
}

/** 毎秒の更新を記録画面全体に波及させないため、現在時刻はここだけで持つ */
export default function RestTimerBanner({ timer, onToggleStop }: Props) {
  const [, setElapsed] = useState(0)

  useEffect(() => {
    if (timer.stoppedAt != null) return
    // 秒が変わったときだけ再描画される（同じ値の setState は無視される）
    const tick = () => setElapsed(restElapsedSeconds(timer))
    tick()
    const id = setInterval(tick, 250)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [timer])

  const elapsed = restElapsedSeconds(timer)
  const isOver  = elapsed >= REST_LIMIT_SECONDS
  const stopped = timer.stoppedAt != null

  return (
    <div className={`mx-4 mt-2 px-3 py-2 rounded-xl border flex items-center gap-2 ${
      isOver ? 'bg-red-500 border-red-500 text-white' : 'bg-accent/10 border-accent/30 text-accent'
    }`}>
      <span className="text-sm">⏱️</span>
      <span className="text-sm font-bold tabular-nums">
        {isOver
          ? `レスト超過 ${formatElapsed(elapsed)}（+${formatElapsed(elapsed - REST_LIMIT_SECONDS)}）`
          : `レスト ${formatElapsed(elapsed)}`}
      </span>
      <button
        onClick={onToggleStop}
        className={`ml-auto shrink-0 text-xs font-bold rounded-lg px-3 py-2 border transition-all active:scale-95 ${
          stopped
            ? 'bg-card text-muted border-border'
            : isOver ? 'bg-white text-red-600 border-white' : 'bg-accent text-bg border-accent'
        }`}
      >
        {stopped ? '計測に戻る' : 'セット開始'}
      </button>
    </div>
  )
}
