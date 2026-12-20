import { Link } from 'react-router-dom';
import { ExternalLink, RotateCcw, XCircle } from 'lucide-react';
import { formatDateTime, humanizeLabel } from '../../utils/format.js';
import { Badge, Button, Card, Modal, StatusBadge } from '../../components/ui/index.js';

function resolveEntityLink(job) {
  if (!job?.entityType) return null;
  switch (job.entityType) {
    case 'document':
      return { to: '/documents', label: 'Open Documents' };
    case 'supplier':
      return {
        to: job.entityId ? `/suppliers/${job.entityId}` : '/suppliers',
        label: 'Inspect Supplier',
      };
    case 'simulation_run':
      return { to: '/simulations', label: 'Open Simulations' };
    case 'procurement_recommendation_run':
      return { to: '/procurement', label: 'Open Recommendations' };
    case 'forecast_run':
      return { to: '/forecasting', label: 'Open Forecasting' };
    case 'price_anomaly_scan':
      return { to: '/anomalies', label: 'Open Price Intelligence' };
    default:
      return null;
  }
}

function formatDuration(startedAt, completedAt) {
  if (!startedAt || !completedAt) return '—';
  const ms = new Date(completedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

/**
 * Inspectable review modal for a single background ProcessingJob.
 * Displays live SSE progress, stage, attempts, correlation ID, error details,
 * timing/duration, linked entity deep-link, and Retry / Cancel controls.
 */
export function JobDetailModal({
  job,
  timezone = 'Asia/Kolkata',
  canRetry = false,
  canCancel = false,
  busy = false,
  onRetry,
  onCancel,
  onClose,
}) {
  const pct = Math.max(0, Math.min(100, Number(job?.progress ?? 0)));
  const entityLink = job ? resolveEntityLink(job) : null;
  const showRetry = Boolean(job && job.status === 'failed' && canRetry);
  const showCancel = Boolean(
    job && ['queued', 'awaiting_review'].includes(job.status) && canCancel,
  );

  return (
    <Modal
      open={Boolean(job)}
      onClose={onClose}
      title={job ? `Job: ${humanizeLabel(job.jobType)}` : 'Job Details'}
      size="lg"
    >
      {job && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3">
              <p className="text-xs m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Status</p>
              <StatusBadge status={job.status} />
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Stage</p>
              <p className="font-mono-data text-xs font-semibold m-0 mt-1 break-all">
                {job.stage || '—'}
              </p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Attempts</p>
              <p className="text-lg font-semibold m-0 tabular-nums">{job.attemptCount ?? 0}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Duration</p>
              <p className="font-mono-data text-sm font-semibold m-0 mt-0.5 tabular-nums">
                {formatDuration(job.startedAt, job.completedAt)}
              </p>
            </Card>
          </div>

          <Card className="p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Progress
              </span>
              <span className="font-mono-data font-semibold tabular-nums">{pct}%</span>
            </div>
            <progress
              value={pct}
              max={100}
              aria-label={`${humanizeLabel(job.jobType)} completion progress`}
              className="h-2.5 w-full accent-[var(--brand)]"
            />
            <p className="text-sm m-0 pt-1" style={{ color: 'var(--text-primary)' }}>
              {job.safeMessage || 'No status message recorded yet.'}
            </p>
          </Card>

          {job.errorCode && (
            <Card
              className="p-3.5 border"
              style={{
                background: 'var(--danger-bg)',
                borderColor: 'var(--danger-border)',
                color: 'var(--danger-text)',
              }}
            >
              <div className="flex items-center gap-2 flex-wrap">
                <Badge tone="danger" showIcon={false}>Error Code</Badge>
                <span className="font-mono-data text-xs font-semibold">{job.errorCode}</span>
              </div>
            </Card>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <Card className="p-3 space-y-1">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Job ID</p>
              <p className="m-0 font-mono-data break-all">{job.id}</p>
            </Card>
            <Card className="p-3 space-y-1">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Correlation ID</p>
              <p className="m-0 font-mono-data break-all">{job.correlationId || '—'}</p>
            </Card>
            <Card className="p-3 space-y-1">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Linked Entity</p>
              <p className="m-0 font-mono-data break-all">
                {job.entityType ? `${humanizeLabel(job.entityType)}${job.entityId ? ` · ${job.entityId}` : ''}` : '—'}
              </p>
            </Card>
            <Card className="p-3 space-y-1">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Timestamps</p>
              <p className="m-0">Created: {formatDateTime(job.createdAt, timezone)}</p>
              <p className="m-0">Started: {formatDateTime(job.startedAt, timezone)}</p>
              <p className="m-0">Completed: {formatDateTime(job.completedAt, timezone)}</p>
            </Card>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div>
              {entityLink && (
                <Link
                  to={entityLink.to}
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 text-sm font-medium no-underline hover:underline"
                  style={{ color: 'var(--brand)' }}
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  {entityLink.label}
                </Link>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={onClose}>Close</Button>
              {showCancel && (
                <Button variant="danger" loading={busy} onClick={() => onCancel?.(job.id)}>
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  Cancel Job
                </Button>
              )}
              {showRetry && (
                <Button loading={busy} onClick={() => onRetry?.(job.id)}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Retry Job
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
