import { useEffect, useId, useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  X,
  XCircle,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { humanizeLabel } from '../../utils/format.js';

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  type = 'button',
  className = '',
  disabled = false,
  ...props
}) {
  const sizes = {
    sm: 'px-3 py-1.5 text-xs min-h-[32px]',
    md: 'px-4 py-2 text-sm min-h-[38px]',
    lg: 'px-5 py-2.5 text-sm min-h-[44px]',
  };

  const styles = {
    primary: {
      background: 'var(--brand)',
      color: 'var(--brand-text)',
      borderColor: 'transparent',
    },
    secondary: {
      background: 'var(--bg-surface)',
      color: 'var(--text-primary)',
      borderColor: 'var(--border)',
    },
    subtle: {
      background: 'var(--bg-subtle)',
      color: 'var(--text-primary)',
      borderColor: 'transparent',
    },
    danger: {
      background: 'var(--danger-bg)',
      color: 'var(--danger-text)',
      borderColor: 'var(--danger-border)',
    },
    ghost: {
      background: 'transparent',
      color: 'var(--text-secondary)',
      borderColor: 'transparent',
    },
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      style={styles[variant] || styles.primary}
      className={`inline-flex items-center justify-center gap-2 rounded-lg border font-medium transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${sizes[size] || sizes.md} ${className}`}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function Field({ label, htmlFor, required = false, hint, error, children, className = '' }) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      {label && (
        <label
          htmlFor={htmlFor}
          className="text-sm font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          {label}
          {required && (
            <span className="ml-1" style={{ color: 'var(--danger-text)' }} aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}
      {children}
      {hint && !error && (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {hint}
        </p>
      )}
      {error && (
        <p className="text-xs font-medium" style={{ color: 'var(--danger-text)' }} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const inputBaseClass =
  'w-full rounded-lg border px-3 py-2 text-sm min-h-[40px] transition-colors';

const inputBaseStyle = {
  background: 'var(--bg-surface)',
  color: 'var(--text-primary)',
  borderColor: 'var(--border)',
};

export function Input({ className = '', style = {}, ...props }) {
  return (
    <input
      className={`${inputBaseClass} ${className}`}
      style={{ ...inputBaseStyle, ...style }}
      {...props}
    />
  );
}

export function Select({ className = '', style = {}, children, ...props }) {
  return (
    <select
      className={`${inputBaseClass} ${className}`}
      style={{ ...inputBaseStyle, ...style }}
      {...props}
    >
      {children}
    </select>
  );
}

export function Textarea({ className = '', style = {}, rows = 3, ...props }) {
  return (
    <textarea
      rows={rows}
      className={`w-full rounded-lg border px-3 py-2 text-sm resize-y ${className}`}
      style={{ ...inputBaseStyle, ...style }}
      {...props}
    />
  );
}

export function Card({ children, className = '', style = {} }) {
  return (
    <div className={`ss-card ${className}`} style={style}>
      {children}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, badge }) {
  return (
    <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between mb-6">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1
            id="page-heading"
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight m-0"
            style={{ color: 'var(--text-primary)' }}
          >
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && (
          <p className="mt-1 text-sm mb-0" style={{ color: 'var(--text-muted)' }}>
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex items-center gap-2 flex-wrap xl:flex-nowrap xl:shrink-0 xl:justify-end">
          {actions}
        </div>
      )}
    </div>
  );
}

export function StatCard({ label, value, icon: Icon, hint, tone = 'neutral' }) {
  const toneColors = {
    neutral: { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
    brand: { bg: 'var(--brand-soft)', color: 'var(--brand-soft-text)' },
    success: { bg: 'var(--success-bg)', color: 'var(--success-text)' },
    warning: { bg: 'var(--warning-bg)', color: 'var(--warning-text)' },
    danger: { bg: 'var(--danger-bg)', color: 'var(--danger-text)' },
    info: { bg: 'var(--info-bg)', color: 'var(--info-text)' },
  };
  const badgeStyle = toneColors[tone] || toneColors.neutral;

  return (
    <Card className="p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          {label}
        </span>
        {Icon && (
          <span
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg shrink-0"
            style={badgeStyle}
            aria-hidden="true"
          >
            <Icon className="h-4 w-4" />
          </span>
        )}
      </div>
      <div>
        <div
          className="text-2xl font-semibold tabular-nums tracking-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          {value}
        </div>
        {hint && (
          <p className="text-xs mt-1 mb-0" style={{ color: 'var(--text-muted)' }}>
            {hint}
          </p>
        )}
      </div>
    </Card>
  );
}

const BADGE_TONES = {
  success: {
    bg: 'var(--success-bg)',
    text: 'var(--success-text)',
    border: 'var(--success-border)',
    Icon: CheckCircle2,
  },
  warning: {
    bg: 'var(--warning-bg)',
    text: 'var(--warning-text)',
    border: 'var(--warning-border)',
    Icon: AlertTriangle,
  },
  danger: {
    bg: 'var(--danger-bg)',
    text: 'var(--danger-text)',
    border: 'var(--danger-border)',
    Icon: XCircle,
  },
  info: {
    bg: 'var(--info-bg)',
    text: 'var(--info-text)',
    border: 'var(--info-border)',
    Icon: Info,
  },
  pending: {
    bg: 'var(--bg-subtle)',
    text: 'var(--text-secondary)',
    border: 'var(--border)',
    Icon: Clock,
  },
};

export function Badge({ tone = 'pending', children, showIcon = true, className = '' }) {
  const cfg = BADGE_TONES[tone] || BADGE_TONES.pending;
  const Icon = cfg.Icon;
  return (
    <span
      style={{ background: cfg.bg, color: cfg.text, borderColor: cfg.border }}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${className}`}
    >
      {showIcon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function StatusBadge({ status }) {
  const toneMap = {
    healthy: 'success',
    active: 'success',
    on_time: 'success',
    approved: 'success',
    completed: 'success',
    received: 'success',
    confirmed: 'info',
    sent: 'info',
    partially_received: 'info',
    low: 'warning',
    approaching_reorder: 'warning',
    medium: 'warning',
    overstock: 'warning',
    partial: 'warning',
    awaiting_review: 'warning',
    pending_review: 'warning',
    modified: 'info',
    corrected: 'info',
    deferred: 'pending',
    draft: 'pending',
    queued: 'pending',
    running: 'info',
    uploaded: 'pending',
    insufficient_data: 'pending',
    partially_completed: 'warning',
    out_of_stock: 'danger',
    critical: 'danger',
    high: 'danger',
    late: 'danger',
    rejected: 'danger',
    failed: 'danger',
    cancelled: 'danger',
    archived: 'pending',
    inactive: 'pending',
    duplicate_flagged: 'danger',
    converted: 'success',
    expired: 'warning',
    legitimate: 'success',
    requires_investigation: 'warning',
    dismissed: 'pending',
  };
  return <Badge tone={toneMap[status] || 'pending'}>{humanizeLabel(status)}</Badge>;
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <Card className="px-6 py-12 text-center flex flex-col items-center justify-center gap-3">
      {Icon && (
        <span
          className="inline-flex h-12 w-12 items-center justify-center rounded-xl"
          style={{ background: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
          aria-hidden="true"
        >
          <Icon className="h-6 w-6" />
        </span>
      )}
      <h2 className="text-base font-semibold m-0" style={{ color: 'var(--text-primary)' }}>
        {title}
      </h2>
      {description && (
        <p className="text-sm max-w-md m-0" style={{ color: 'var(--text-muted)' }}>
          {description}
        </p>
      )}
      {action && <div className="mt-2">{action}</div>}
    </Card>
  );
}

export function Skeleton({ className = 'h-24 w-full' }) {
  return (
    <div
      className={`animate-pulse rounded-xl ${className}`}
      style={{ background: 'var(--bg-subtle)' }}
      aria-hidden="true"
    />
  );
}

export function Pagination({ pagination, onPageChange }) {
  if (!pagination || pagination.totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-4 pt-4">
      <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
        Page {pagination.page} of {pagination.totalPages} ({pagination.total} records)
      </p>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={!pagination.hasPreviousPage}
          onClick={() => onPageChange(pagination.page - 1)}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Previous
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!pagination.hasNextPage}
          onClick={() => onPageChange(pagination.page + 1)}
        >
          Next
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

export function Tabs({ tabs, activeTab, onChange, ariaLabel = 'Sections' }) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex items-center gap-1 overflow-x-auto border-b mb-5"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      {tabs.map((tab) => {
        const selected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(tab.id)}
            style={{
              color: selected ? 'var(--brand)' : 'var(--text-muted)',
              borderBottomColor: selected ? 'var(--brand)' : 'transparent',
            }}
            className="px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap cursor-pointer hover:opacity-90 transition-colors"
          >
            {tab.label}
            {typeof tab.count === 'number' && (
              <span
                className="ml-2 rounded-full px-1.5 py-0.5 text-[11px] tabular-nums"
                style={{
                  background: selected ? 'var(--brand-soft)' : 'var(--bg-subtle)',
                  color: selected ? 'var(--brand-soft-text)' : 'var(--text-muted)',
                }}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Accessible native <dialog> modal following Modern Web Guidance:
 * - Uses showModal() for native top-layer, Esc dismissal, inert background & focus return.
 * - No redundant role="dialog" or aria-modal.
 * - Pointer-outside fallback for browsers without <dialog closedby="any">.
 */
export function Modal({ open, onClose, title, children, size = 'md' }) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose?.();
    };
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e) => {
      pressedOutsideRef.current = isOutside(e);
    };
    const onPointerUp = (e) => {
      if (!('closedBy' in HTMLDialogElement.prototype) && pressedOutsideRef.current && isOutside(e)) {
        dialog.close();
      }
      pressedOutsideRef.current = false;
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      className={`ss-dialog ${size === 'lg' ? 'ss-dialog-lg' : ''}`}
    >
      <div
        className="flex items-center justify-between gap-4 border-b px-5 py-4 shrink-0"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2 id={titleId} className="text-lg font-semibold m-0 min-w-0 break-words" style={{ color: 'var(--text-primary)' }}>
          {title}
        </h2>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Close dialog"
          className="rounded-lg p-1.5 shrink-0 cursor-pointer hover:opacity-80"
          style={{ color: 'var(--text-muted)', background: 'var(--bg-subtle)' }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="p-5 overflow-y-auto">{open ? children : null}</div>
    </dialog>
  );
}
