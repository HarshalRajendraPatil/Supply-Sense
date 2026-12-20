import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { PERMISSIONS } from '@supplysense/contracts';
import { jobsApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatDateTime, humanizeLabel } from '../../utils/format.js';
import { Badge, Button, DataTable, PageHeader, StatusBadge } from '../../components/ui/index.js';

const STREAM_BADGE_MAP = Object.freeze({
  connected: { tone: 'success', label: 'Live' },
  connecting: { tone: 'info', label: 'Connecting' },
  reconnecting: { tone: 'warning', label: 'Reconnecting' },
  disconnected: { tone: 'neutral', label: 'Offline' },
});

export function JobsPage() {
  useDocumentTitle('Background Jobs');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [jobs, setJobs] = useState([]);
  const [streamStatus, setStreamStatus] = useState('connecting');

  const loadJobs = useCallback(async () => {
    try {
      const res = await jobsApi.list(50);
      setJobs(res.items || []);
    } catch (err) {
      toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    const controller = new AbortController();
    const stop = jobsApi.stream({
      signal: controller.signal,
      onStatus: setStreamStatus,
      onEvent: (eventName, payload) => {
        if (eventName !== 'job' || !payload?.id) return;
        setJobs((prev) => {
          const idx = prev.findIndex((j) => j.id === payload.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...payload };
            return next;
          }
          return [payload, ...prev].slice(0, 50);
        });
      },
    });
    return () => {
      stop();
      controller.abort();
    };
  }, []);

  async function retryJob(id) {
    try {
      await jobsApi.retry(id);
      toast.success('Job re-queued for background execution');
      loadJobs();
    } catch (err) {
      toast.error(err.message);
    }
  }

  const streamMeta = STREAM_BADGE_MAP[streamStatus] || STREAM_BADGE_MAP.disconnected;

  return (
    <div>
      <PageHeader
        title="Processing Jobs"
        badge={<Badge tone={streamMeta.tone}>{streamMeta.label}</Badge>}
        subtitle="Real-time background jobs powered by Redis, BullMQ, and Server-Sent Events (SSE)."
        actions={
          <Button variant="secondary" onClick={loadJobs}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        }
      />
      <DataTable
        caption="Organization processing jobs"
        columns={[
          { key: 'jobType', label: 'Job Type', render: (r) => <span className="font-medium">{humanizeLabel(r.jobType)}</span> },
          { key: 'stage', label: 'Stage', render: (r) => <span className="font-mono-data text-xs">{r.stage}</span> },
          {
            key: 'progress',
            label: 'Progress',
            render: (r) => {
              const pct = Math.max(0, Math.min(100, Number(r.progress ?? 0)));
              return (
                <div className="flex items-center gap-2 min-w-[96px]">
                  <progress
                    value={pct}
                    max={100}
                    aria-label={`${humanizeLabel(r.jobType)} progress`}
                    className="h-2 w-16 accent-[var(--brand)]"
                  />
                  <span className="font-mono-data text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {pct}%
                  </span>
                </div>
              );
            },
          },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'attemptCount', label: 'Attempts', align: 'right' },
          { key: 'safeMessage', label: 'Details', render: (r) => <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{r.safeMessage || '—'}</span> },
          { key: 'createdAt', label: 'Created', render: (r) => formatDateTime(r.createdAt, organization?.timezone) },
          {
            key: 'actions',
            label: 'Action',
            align: 'right',
            render: (r) =>
              r.status === 'failed' && can(PERMISSIONS.JOBS_RETRY) ? (
                <Button size="sm" variant="secondary" onClick={() => retryJob(r.id)}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </Button>
              ) : '—',
          },
        ]}
        rows={jobs}
        emptyMessage="No processing jobs recorded yet."
      />
    </div>
  );
}
