import { useRef, useState, type ComponentProps } from 'react'
import { notify } from './store'

type Props = Omit<ComponentProps<'button'>, 'onClick' | 'type'> & {
  onAction: () => Promise<unknown>
}

export function AsyncButton({ onAction, disabled, ...props }: Props) {
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  async function run() {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await onAction()
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return <button type="button" {...props} aria-busy={busy} disabled={disabled || busy} onClick={run} />
}
