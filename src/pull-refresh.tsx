import { useEffect, useState } from 'react'
import { RotateCw } from 'lucide-react'
import { notify, queue, sync } from './store'

const threshold = 90

function atTop(target: Element) {
  if (window.scrollY > 0 || target.closest('input, textarea, select, [contenteditable], .bottom, aside'))
    return false
  for (let el: Element | null = target; el; el = el.parentElement) {
    if (el.scrollTop > 0) return false
  }
  // The list header stays fixed while the notes underneath it scroll.
  return !target.closest('.list')?.querySelector(':scope > div')?.scrollTop
}

export function PullRefresh() {
  const [distance, setDistance] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => {
    const mobile = matchMedia('(max-width: 1050px)')
    let start: Touch | undefined
    let pull = 0
    let busy = false
    function cancel() {
      start = undefined
      pull = 0
      setDistance(0)
      document.removeEventListener('touchmove', move)
    }
    function begin(e: TouchEvent) {
      cancel()
      if (
        busy ||
        !mobile.matches ||
        e.touches.length !== 1 ||
        !(e.target instanceof Element) ||
        !e.target.closest('.shell, .focus') ||
        !atTop(e.target) ||
        document.querySelector('[role="dialog"], .note-editor') ||
        !window.getSelection()?.isCollapsed
      )
        return
      start = e.touches[0]
      document.addEventListener('touchmove', move, { passive: false })
    }
    function move(e: TouchEvent) {
      if (!start || !e.cancelable || e.touches.length !== 1) return cancel()
      const dy = e.touches[0].clientY - start.clientY
      const dx = Math.abs(e.touches[0].clientX - start.clientX)
      if (dy <= 0 || dx >= dy || window.scrollY > 0) return cancel()
      e.preventDefault()
      pull = Math.min(dy, 130)
      setDistance(pull)
    }
    async function end() {
      const ready = pull >= threshold
      cancel()
      if (!ready || busy) return
      if (!navigator.onLine) return notify('Offline · showing saved data')
      if (document.querySelector('[aria-busy="true"]')) return notify('Wait for the current action to finish')
      if (
        document.querySelector('[data-unsaved="true"]') &&
        !confirm('Refresh and discard unsaved changes on this page?')
      )
        return
      busy = true
      setRefreshing(true)
      if (queue.length && !(await sync())) {
        busy = false
        setRefreshing(false)
        return
      }
      window.location.reload()
    }
    document.addEventListener('touchstart', begin, { passive: true })
    document.addEventListener('touchend', end)
    document.addEventListener('touchcancel', cancel)
    return () => {
      document.removeEventListener('touchstart', begin)
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', cancel)
    }
  }, [])
  if (!distance && !refreshing) return null
  return (
    <div
      className="pull-refresh"
      role="status"
      style={{ translate: `-50% ${refreshing ? 12 : distance * 0.65 - 44}px` }}
    >
      <RotateCw aria-hidden="true" style={{ rotate: distance * 3 + 'deg' }} />
      {refreshing ? 'Refreshing…' : distance >= threshold ? 'Release to refresh' : 'Pull to refresh'}
    </div>
  )
}
