import { notify } from './store'

export function SettingsAction({
  children,
  onAction,
}: {
  children: string
  onAction: () => Promise<void>
}) {
  async function run() {
    try {
      await onAction()
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error))
    }
  }
  return (
    <button type="button" onClick={run}>
      {children}
    </button>
  )
}
