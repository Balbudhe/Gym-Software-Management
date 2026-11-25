import { statusBadge } from '../common/Badge';
import { cn } from '../../utils/format';

const REASONS = {
  no_check_in: 'No check-in',
  no_check_out: 'No check-out',
  short_hours: 'Left before required hours',
};

export default function AttendanceStatus({ row }) {
  if (!row) return statusBadge();
  const reason = row.status === 'absent' ? REASONS[row.absentReason] : null;
  const hours =
    row.workedLabel && row.requiredLabel
      ? `Worked ${row.workedLabel} of ${row.requiredLabel} required`
      : row.status === 'in_progress' && row.requiredLabel
        ? `Needs ${row.requiredLabel} to be present`
        : null;

  return (
    <div className="min-w-[148px]">
      {statusBadge(row.status)}
      {reason ? (
        <p className="mt-1.5 text-[11px] font-semibold leading-4 text-rose-600 dark:text-rose-300">
          {reason}
        </p>
      ) : null}
      {hours ? (
        <p
          className={cn(
            'mt-1 text-[11px] font-medium leading-4',
            row.status === 'in_progress'
              ? 'text-sky-700 dark:text-sky-300'
              : 'text-[var(--text-primary)]'
          )}
        >
          {hours}
        </p>
      ) : null}
    </div>
  );
}
