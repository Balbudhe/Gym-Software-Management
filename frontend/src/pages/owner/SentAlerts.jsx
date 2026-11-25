import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Plus } from 'lucide-react';
import api from '../../services/api';
import { useBranch } from '../../context/BranchContext';
import { useToast } from '../../context/ToastContext';
import Skeleton from '../../components/common/Skeleton';
import { formatDateTime } from '../../utils/format';

function StatBar({ label, value, max, tone }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const tones = {
    sent: 'bg-brand-500',
    delivered: 'bg-emerald-400',
    failed: 'bg-rose-400',
  };
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="text-[var(--text-muted)]">{label}</span>
        <span className="font-medium text-[var(--text-primary)]">{value}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-muted)] dark:bg-white/10">
        <div className={`h-full rounded-full ${tones[tone]}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function SentAlerts() {
  const { selectedBranch } = useBranch();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState([]);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const { data } = await api.get('/alerts/campaigns');
        setItems(data.items || []);
      } catch (error) {
        toast.push(error.response?.data?.message || 'Could not load sent alerts', 'error');
      } finally {
        setLoading(false);
      }
    };
    load();
    const onRefresh = () => load();
    window.addEventListener('app:refresh', onRefresh);
    return () => window.removeEventListener('app:refresh', onRefresh);
  }, [selectedBranch]);

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl">
        <Skeleton rows={8} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">
            Alerts / Sent alerts
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            Sent alerts
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">History of campaigns sent to members.</p>
        </div>
        <Link
          to="/owner/alerts/send"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-400"
        >
          <Plus size={16} />
          New alert
        </Link>
      </div>

      {items.length ? (
        <div className="space-y-3">
          {items.map((c) => {
            const max = Math.max(c.sentCount || 0, 1);
            return (
              <article
                key={c._id || c.id}
                className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 shadow-sm transition hover:border-brand-400/30"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-500/15 text-brand-600 dark:text-brand-400">
                        <Bell size={14} />
                      </span>
                      <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {c.title}
                      </h2>
                    </div>
                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                      {c.audienceLabel || c.audienceKey}
                      {c.sentByName ? ` · ${c.sentByName}` : ''}
                      {' · '}
                      {formatDateTime(c.createdAt)}
                    </p>
                  </div>
                </div>

                <p className="mt-3 line-clamp-2 text-sm leading-6 text-[var(--text-muted)]">
                  {c.messagePreview}
                </p>

                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <StatBar label="Sent" value={c.sentCount || 0} max={max} tone="sent" />
                  <StatBar label="Delivered" value={c.deliveredCount || 0} max={max} tone="delivered" />
                  <StatBar label="Failed" value={c.failedCount || 0} max={max} tone="failed" />
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-[var(--surface-border)] bg-[var(--surface-card)] px-6 py-16 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">No alerts sent yet</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Create your first campaign to notify members.
          </p>
          <Link
            to="/owner/alerts/send"
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white"
          >
            <Plus size={16} />
            New alert
          </Link>
        </div>
      )}
    </div>
  );
}
