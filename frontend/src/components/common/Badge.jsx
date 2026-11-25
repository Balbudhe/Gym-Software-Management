import { cn } from '../../utils/format';

export default function Badge({ children, tone = 'slate' }) {
  const tones = {
    slate: 'bg-zinc-100 text-zinc-700 dark:bg-white/10 dark:text-zinc-300',
    green: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
    amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400',
    red: 'bg-red-50 text-red-700 dark:bg-rose-500/15 dark:text-rose-400',
    blue: 'bg-sky-50 text-sky-700 dark:bg-brand-500/15 dark:text-brand-400',
    purple: 'bg-violet-50 text-violet-700 dark:bg-brand-500/15 dark:text-brand-400',
  };
  return (
    <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium', tones[tone] || tones.slate)}>
      {children}
    </span>
  );
}

export const statusBadge = (status) => {
  const map = {
    active: ['green', 'Active'],
    present: ['green', 'Present'],
    expired: ['red', 'Expired'],
    inactive: ['slate', 'Inactive'],
    late: ['amber', 'Late'],
    absent: ['red', 'Absent'],
    holiday: ['blue', 'Holiday'],
    in_progress: ['blue', 'On shift'],
    expiring: ['amber', 'Expiring'],
  };
  const [tone, label] = map[status] || ['slate', status || '—'];
  return <Badge tone={tone}>{label}</Badge>;
};
