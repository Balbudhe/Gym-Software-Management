export default function StatCard({ label, value, hint }) {
  return (
    <div className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)] sm:text-sm sm:normal-case sm:tracking-normal sm:font-normal">
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
        {value ?? '—'}
      </p>
      {hint ? <p className="mt-1 text-xs text-[var(--text-muted)]">{hint}</p> : null}
    </div>
  );
}
