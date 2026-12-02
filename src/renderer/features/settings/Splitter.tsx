import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { panelWidths } from '../../../shared/domain'

export type WidthPreference = keyof typeof panelWidths

export function Splitter({ preference, panelId, label, width, maxWidth, reverse = false, pending, preview, commit }: {
  preference: WidthPreference
  panelId: string
  label: string
  width: number
  maxWidth?: number
  reverse?: boolean
  pending: boolean
  preview: (width: number | null) => void
  commit: (width: number) => void
}) {
  const drag = useRef<{ pointer: number; x: number; width: number } | null>(null)
  const { min, max: configuredMax } = panelWidths[preference]
  const max = maxWidth ?? configuredMax
  const clamp = (value: number) => Math.min(max, Math.max(min, Math.round(value)))
  const direction = reverse ? -1 : 1

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pending || drag.current) return
    drag.current = { pointer: event.pointerId, x: event.clientX, width }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (current?.pointer !== event.pointerId) return
    preview(clamp(current.width + direction * (event.clientX - current.x)))
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (current?.pointer !== event.pointerId) return
    drag.current = null
    const next = clamp(current.width + direction * (event.clientX - current.x))
    if (next === current.width) preview(null)
    else commit(next)
  }

  function cancel(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return
    drag.current = null
    preview(null)
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (pending || drag.current) return
    const keys = {
      ArrowLeft: width - 16 * direction,
      ArrowRight: width + 16 * direction,
      Home: min,
      End: max
    }
    const next = keys[event.key as keyof typeof keys]
    if (next === undefined) return
    event.preventDefault()
    if (clamp(next) !== width) commit(clamp(next))
  }

  return (
    <div
      className="splitter"
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-controls={panelId}
      aria-disabled={pending}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-valuetext={width + ' pixels'}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={keyDown}
    />
  )
}
