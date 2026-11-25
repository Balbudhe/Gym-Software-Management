import { MapPin } from 'lucide-react';
import AuthImage from '../common/AuthImage';
import Badge, { statusBadge } from '../common/Badge';
import AttendanceLocation from './AttendanceLocation';
import AttendanceStatus from './AttendanceStatus';
import MobileCard, { MobileCardActions, MobileCardHeader, MobileCardMeta } from '../mobile/MobileCard';
import { cn, formatDateTime } from '../../utils/format';

function EmptyDash() {
  return <span className="text-[13px] font-medium text-[var(--text-muted)]">—</span>;
}

function PunchCell({ time, photo, location, alt, onPhoto }) {
  if (!time && !photo) return <EmptyDash />;

  return (
    <div className="flex min-w-[150px] items-start gap-2.5">
      {photo ? (
        <button
          type="button"
          onClick={() => onPhoto?.({ src: photo, alt })}
          className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[var(--surface-border)] bg-[var(--surface-muted)] p-0 transition hover:ring-2 hover:ring-brand-400/40"
          title="View photo"
        >
          <AuthImage src={photo} alt={alt} className="h-11 w-11" />
        </button>
      ) : (
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-muted)] text-[10px] font-semibold text-[var(--text-muted)] ring-1 ring-[var(--surface-border)]">
          —
        </div>
      )}
      <div className="min-w-0">
        <p className="text-[13px] font-semibold tabular-nums tracking-tight text-[var(--text-primary)]">
          {time || '—'}
        </p>
        <div className="mt-0.5">
          <AttendanceLocation location={location} compact label="Map" />
        </div>
      </div>
    </div>
  );
}

export default function OwnerAttendanceTable({ rows, onPhoto }) {
  if (!rows?.length) {
    return (
      <div className="rounded-2xl border border-dashed border-[var(--surface-border)] bg-[var(--surface-card)] px-6 py-12 text-center text-sm text-[var(--text-muted)]">
        No attendance records for this day
      </div>
    );
  }

  return (
    <>
      <div className="space-y-3 lg:hidden">
        {rows.map((r) => {
          const live = !!(r.checkInTime && !r.checkOutTime);
          return (
            <MobileCard key={r._id || r.id}>
              <MobileCardHeader
                title={r.trainerId?.name || '—'}
                subtitle={r.branchId?.name}
                meta={
                  live && r.outsideGym ? (
                    <Badge tone="amber">Left check-in area</Badge>
                  ) : (
                    statusBadge(r.status)
                  )
                }
              />
              <MobileCardMeta
                items={[
                  {
                    label: 'Check in',
                    value: r.checkInLabel || (r.checkInTime ? formatDateTime(r.checkInTime) : '—'),
                  },
                  {
                    label: 'Check out',
                    value: r.checkOutLabel || (r.checkOutTime ? formatDateTime(r.checkOutTime) : '—'),
                  },
                  { label: 'Hours', value: r.workingHours || '—' },
                  { label: 'Status', value: (r.status || '—').replace(/_/g, ' ') },
                ]}
              />
              {r.checkInPhoto || r.checkOutPhoto ? (
                <MobileCardActions>
                  {r.checkInPhoto ? (
                    <button
                      type="button"
                      className="min-h-10 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-elevated)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)]"
                      onClick={() => onPhoto?.({ src: r.checkInPhoto, alt: 'Check in photo' })}
                    >
                      Check-in photo
                    </button>
                  ) : null}
                  {r.checkOutPhoto ? (
                    <button
                      type="button"
                      className="min-h-10 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-elevated)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)]"
                      onClick={() => onPhoto?.({ src: r.checkOutPhoto, alt: 'Check out photo' })}
                    >
                      Check-out photo
                    </button>
                  ) : null}
                </MobileCardActions>
              ) : null}
            </MobileCard>
          );
        })}
      </div>

      <div className="hidden overflow-hidden rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] shadow-sm lg:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[var(--surface-border)] bg-[var(--surface-muted)]">
                {['Trainer', 'Check in', 'Check out', 'Hours', 'Live location', 'Status'].map((label) => (
                  <th
                    key={label}
                    className="px-5 py-3.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]"
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const live = !!(r.checkInTime && !r.checkOutTime);
                return (
                  <tr
                    key={r._id || r.id}
                    className={cn(
                      'border-b border-[var(--surface-border)] last:border-b-0',
                      live
                        ? 'bg-sky-500/[0.06] shadow-[inset_3px_0_0_0_#0ea5e9]'
                        : 'hover:bg-[var(--surface-hover)]'
                    )}
                  >
                    <td className="whitespace-nowrap px-5 py-4 align-middle">
                      <p className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
                        {r.trainerId?.name || '—'}
                      </p>
                      <p className="mt-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                        {r.branchId?.name || '—'}
                      </p>
                    </td>
                    <td className="px-5 py-4 align-middle">
                      <PunchCell
                        time={r.checkInLabel || (r.checkInTime ? formatDateTime(r.checkInTime) : null)}
                        photo={r.checkInPhoto}
                        location={r.checkInLocation}
                        alt="Check in photo"
                        onPhoto={onPhoto}
                      />
                    </td>
                    <td className="px-5 py-4 align-middle">
                      <PunchCell
                        time={r.checkOutLabel || (r.checkOutTime ? formatDateTime(r.checkOutTime) : null)}
                        photo={r.checkOutPhoto}
                        location={r.checkOutLocation}
                        alt="Check out photo"
                        onPhoto={onPhoto}
                      />
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 align-middle">
                      <span className="text-[13px] font-semibold tabular-nums tracking-tight text-[var(--text-primary)]">
                        {r.workingHours || '—'}
                      </span>
                    </td>
                    <td className="px-5 py-4 align-middle">
                      <div className="min-w-[170px]">
                        {live ? (
                          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded-md bg-sky-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                              <MapPin size={10} />
                              Live
                            </span>
                            {r.outsideGym ? <Badge tone="amber">Left area</Badge> : null}
                          </div>
                        ) : null}
                        <AttendanceLocation location={r.lastKnownLocation || r.checkInLocation} compact />
                      </div>
                    </td>
                    <td className="px-5 py-4 align-middle">
                      <AttendanceStatus row={r} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
