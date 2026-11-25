export default function Skeleton({ rows = 5 }) {
  return (
    <div className="space-y-3 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-10 animate-pulse rounded-lg bg-[var(--surface-muted)]" />
      ))}
    </div>
  );
}
