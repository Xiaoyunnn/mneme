import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef, useState, type ReactNode, type TouchEvent } from 'react'

export function ComparisonPanel<T>({
  heading,
  itemLabel,
  items,
  describe,
  children,
}: {
  heading: string
  itemLabel: string
  items: T[]
  describe: (item: T) => string
  children: (item: T) => ReactNode
}) {
  const [position, setPosition] = useState(0)
  const touch = useRef<React.Touch | null>(null)
  if (!items.length) return null

  // An action may remove the visible item. Stay at the same slot, or step back at the end.
  const index = Math.min(position, items.length - 1)
  function move(delta: number) {
    setPosition((index + delta + items.length) % items.length)
  }
  function swipe(e: TouchEvent) {
    const start = touch.current
    touch.current = null
    if (!start || e.touches.length || items.length < 2) return
    const end = e.changedTouches[0]
    const dx = end.clientX - start.clientX
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(end.clientY - start.clientY) * 1.5) return
    e.preventDefault()
    move(dx < 0 ? 1 : -1)
  }

  return (
    <section
      className="suggestions"
      aria-label={heading}
      onTouchStart={(e: TouchEvent) => {
        touch.current =
          e.currentTarget.contains(e.target as Node) && e.touches.length === 1 ? e.touches[0] : null
      }}
      onTouchEnd={swipe}
      onTouchCancel={() => {
        touch.current = null
      }}
      onKeyDown={(e: React.KeyboardEvent) => {
        if (!e.currentTarget.contains(e.target as Node)) return
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || items.length < 2) return
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        move(e.key === 'ArrowLeft' ? -1 : 1)
      }}
    >
      <header>
        <h2>{heading}</h2>
        {items.length > 1 && (
          <div className="suggestion-pager">
            <button aria-label={'Previous ' + itemLabel} onClick={() => move(-1)}>
              <ChevronLeft />
            </button>
            <span aria-live="polite" aria-atomic="true">
              {index + 1} of {items.length}
              <span className="sr-only"> · {describe(items[index])}</span>
            </span>
            <button aria-label={'Next ' + itemLabel} onClick={() => move(1)}>
              <ChevronRight />
            </button>
          </div>
        )}
      </header>
      {children(items[index])}
    </section>
  )
}
