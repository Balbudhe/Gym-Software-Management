export default function EmptyState({ title, description }) {
  return (
    <div className="rounded-xl border border-dashed border-[var(--surface-border)] bg-[var(--surface-card)] px-6 py-16 text-center">
      <p className="text-sm font-medium text-[var(--text-primary)]">{title}</p>
      {description ? <p className="mt-1 text-sm text-[var(--text-muted)]">{description}</p> : null}
    </div>
  );
}
