import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { PERMISSIONS } from '@supplysense/contracts';
import { jobsApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatDateTime, humanizeLabel } from '../../utils/format.js';
import { Button, PageHeader, StatusBadge } from '../../components/ui/primitives.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';

export function JobsPage() {
  useDocumentTitle('Background Jobs');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [jobs, setJobs] = useState([]);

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

  async function retryJob(id) {
    try {
      await jobsApi.retry(id);
      toast.success('Job re-queued in MongoDB');
      loadJobs();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Processing Jobs"
        subtitle="Durable MongoDB workflow jobs (BullMQ execution workers connect in the next phase)."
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
