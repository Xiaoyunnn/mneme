export function Loading({ page = false, label = 'Loading' }: { page?: boolean; label?: string }) {
  const Container = page ? 'main' : 'div'
  return <Container className="loading" role="status" aria-label={label} />
}
