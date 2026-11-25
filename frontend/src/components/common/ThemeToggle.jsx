import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { cn } from '../../utils/format';

const LABELS = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

export default function ThemeToggle({ className }) {
  const { mode, cycleMode } = useTheme();
  const Icon = mode === 'dark' ? Moon : mode === 'light' ? Sun : Monitor;

  return (
    <button
      type="button"
      onClick={cycleMode}
      className={cn(
        'inline-flex items-center gap-2 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-elevated)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--surface-hover)]',
        className
      )}
      aria-label={`Theme: ${LABELS[mode]}. Click to cycle.`}
      title={`Theme: ${LABELS[mode]}`}
    >
      <Icon size={15} className="shrink-0 text-[var(--text-muted)]" />
      <span className="hidden sm:inline">Theme: {LABELS[mode]}</span>
    </button>
  );
}
