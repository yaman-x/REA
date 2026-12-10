/** Shared route-level loading skeleton. */
export default function PageSkeleton() {
  return (
    <div className="page" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <div className="skeleton" style={{ height: 108, borderRadius: 18 }} />
      <div className="skeleton" style={{ height: 168, borderRadius: 18 }} />
      <div className="grid-2">
        <div className="skeleton" style={{ height: 120 }} />
        <div className="skeleton" style={{ height: 120 }} />
      </div>
      <div className="skeleton" style={{ height: 200, borderRadius: 18 }} />
    </div>
  );
}
