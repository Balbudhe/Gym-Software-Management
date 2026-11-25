export default function Spinner({ label = 'Loading...' }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-sm text-[var(--text-muted)]">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--surface-border)] border-t-brand-500" />
      {label}
    </div>
  );
}
