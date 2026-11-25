import { useState } from 'react';
import { MapPin } from 'lucide-react';
import LocationMapModal from './LocationMapModal';
import { cn, formatDateTime } from '../../utils/format';

const coordLabel = (location) =>
  `${Number(location.lat).toFixed(6)}, ${Number(location.lng).toFixed(6)}`;

const locationLabel = (location) => location.address || coordLabel(location);

const osmEmbed = (location) => {
  const pad = 0.003;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${location.lng - pad}%2C${location.lat - pad}%2C${location.lng + pad}%2C${location.lat + pad}&layer=mapnik&marker=${location.lat}%2C${location.lng}`;
};

export default function AttendanceLocation({
  location,
  compact = false,
  showMap = false,
  updatedAt,
  className,
  label = 'Map',
}) {
  const [open, setOpen] = useState(false);

  if (location?.lat == null || location?.lng == null) {
    return <span className="text-[var(--text-muted)]">—</span>;
  }

  const trigger = (
    <button
      type="button"
      onClick={() => setOpen(true)}
      title={locationLabel(location)}
      className={cn(
        'inline-flex max-w-full items-start gap-1 whitespace-normal text-left text-brand-700 transition hover:text-brand-800 dark:text-brand-300 dark:hover:text-brand-200',
        compact ? 'text-xs font-semibold' : 'text-sm font-medium',
        className
      )}
    >
      <MapPin size={compact ? 12 : 14} className="mt-0.5 shrink-0" />
      <span className={compact ? 'line-clamp-2' : ''}>
        {compact ? label : locationLabel(location)}
        {!compact && location.accuracy != null ? (
          <span className="block font-normal text-[var(--text-muted)]">
            Exact pin · ±{Math.round(location.accuracy)}m
          </span>
        ) : null}
        {!compact && location.accuracy == null ? (
          <span className="block font-normal text-[var(--text-muted)]">{coordLabel(location)}</span>
        ) : null}
      </span>
    </button>
  );

  return (
    <>
      {showMap ? (
        <div className="space-y-2">
          {trigger}
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="block w-full overflow-hidden rounded-xl border border-[var(--surface-border)] bg-[var(--surface-muted)] text-left transition hover:ring-2 hover:ring-brand-400/30"
          >
            <iframe
              title="Trainer location map"
              src={osmEmbed(location)}
              className="pointer-events-none h-52 w-full border-0"
              loading="lazy"
              tabIndex={-1}
            />
          </button>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>{coordLabel(location)}</span>
            {updatedAt ? <span>Updated {formatDateTime(updatedAt)}</span> : null}
          </div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex text-xs font-semibold text-brand-700 dark:text-brand-300"
          >
            Open map popup
          </button>
        </div>
      ) : (
        trigger
      )}

      <LocationMapModal
        open={open}
        location={location}
        updatedAt={updatedAt}
        title="Attendance location"
        onClose={() => setOpen(false)}
      />
    </>
  );
}
