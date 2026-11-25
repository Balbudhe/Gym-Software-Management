import { useState } from 'react';
import { Bell, Pencil, UserCheck, UserCog, UserX } from 'lucide-react';
import api from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { canSendMembershipReminder } from '../../utils/membershipReminder';
import { cn } from '../../utils/format';

const baseBtn =
  'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-semibold tracking-tight transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50';

const variants = {
  reminder:
    'border-amber-500/25 bg-amber-500/10 text-amber-800 hover:border-amber-500/40 hover:bg-amber-500/15 dark:text-amber-200',
  edit:
    'border-[var(--surface-border)] bg-[var(--surface-elevated)] text-[var(--text-primary)] hover:border-zinc-400/50 hover:bg-[var(--surface-hover)]',
  assign:
    'border-brand-500/25 bg-brand-500/10 text-brand-700 hover:border-brand-500/40 hover:bg-brand-500/15 dark:text-brand-300',
  activate:
    'border-emerald-500/25 bg-emerald-500/10 text-emerald-800 hover:border-emerald-500/40 hover:bg-emerald-500/15 dark:text-emerald-300',
  deactivate:
    'border-rose-500/20 bg-rose-500/[0.06] text-rose-700 hover:border-rose-500/35 hover:bg-rose-500/10 dark:text-rose-300',
};

export default function MemberRowActions({
  member,
  onChanged,
  onAssign,
  onEdit,
  className,
  compact = false,
}) {
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [toggling, setToggling] = useState(false);
  const inactive = member?.status === 'inactive';
  const showReminder = canSendMembershipReminder(member);

  const sendReminder = async (event) => {
    event?.stopPropagation?.();
    if (sending) return;
    setSending(true);
    try {
      const { data } = await api.post(`/members/${member._id}/send-reminder`);
      const result = data.result || {};
      const ok = result.emailSent || result.smsSent;
      toast.push(
        data.message ||
          (ok
            ? `Sent${result.emailSent ? ` email to ${result.emailTo || member.email}` : ''}${
                result.emailSent && result.smsSent ? ' and' : ''
              }${result.smsSent ? ` SMS to ${result.smsTo || member.phone}` : ''}`
            : 'Reminder processed'),
        ok ? 'success' : 'error'
      );
    } catch (error) {
      toast.push(error.response?.data?.message || 'Could not send reminder', 'error');
    } finally {
      setSending(false);
    }
  };

  const toggleStatus = async (event) => {
    event?.stopPropagation?.();
    if (toggling) return;
    const nextStatus = inactive ? 'active' : 'inactive';
    setToggling(true);
    try {
      await api.put(`/members/${member._id}`, { status: nextStatus });
      toast.push(
        nextStatus === 'inactive'
          ? 'Member set inactive. Reminders stopped.'
          : 'Member activated'
      );
      await onChanged?.();
    } catch (error) {
      toast.push(error.response?.data?.message || 'Could not update status', 'error');
    } finally {
      setToggling(false);
    }
  };

  return (
    <div
      className={cn(
        'inline-flex flex-wrap items-center gap-1.5',
        compact && 'w-full',
        className
      )}
      role="group"
      aria-label="Member actions"
    >
      {showReminder ? (
        <button
          type="button"
          onClick={sendReminder}
          disabled={sending}
          className={cn(baseBtn, variants.reminder, compact && 'min-h-10 flex-1 justify-center px-3')}
          title="Send membership reminder"
        >
          <Bell size={13} strokeWidth={2.25} className="shrink-0" />
          <span>{sending ? 'Sending…' : 'Remind'}</span>
        </button>
      ) : null}

      {onEdit ? (
        <button
          type="button"
          onClick={(event) => {
            event?.stopPropagation?.();
            onEdit(member);
          }}
          className={cn(baseBtn, variants.edit, compact && 'min-h-10 flex-1 justify-center px-3')}
          title="Edit member"
        >
          <Pencil size={13} strokeWidth={2.25} className="shrink-0" />
          <span>Edit</span>
        </button>
      ) : null}

      <button
        type="button"
        onClick={(event) => {
          event?.stopPropagation?.();
          onAssign?.(member);
        }}
        className={cn(baseBtn, variants.assign, compact && 'min-h-10 flex-1 justify-center px-3')}
        title="Assign trainer"
      >
        <UserCog size={13} strokeWidth={2.25} className="shrink-0" />
        <span>Assign</span>
      </button>

      <button
        type="button"
        onClick={toggleStatus}
        disabled={toggling}
        className={cn(
          baseBtn,
          inactive ? variants.activate : variants.deactivate,
          compact && 'min-h-10 flex-1 justify-center px-3'
        )}
        title={inactive ? 'Activate member' : 'Deactivate member'}
      >
        {inactive ? (
          <UserCheck size={13} strokeWidth={2.25} className="shrink-0" />
        ) : (
          <UserX size={13} strokeWidth={2.25} className="shrink-0" />
        )}
        <span>{toggling ? 'Updating…' : inactive ? 'Activate' : 'Deactivate'}</span>
      </button>
    </div>
  );
}
