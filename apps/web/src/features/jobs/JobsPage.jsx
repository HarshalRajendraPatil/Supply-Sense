import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Eye, RefreshCw, RotateCcw, Search, XCircle } from 'lucide-react';
import { JOB_STATUSES, PERMISSIONS } from '@supplysense/contracts';
import { jobsApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatDateTime, humanizeLabel } from '../../utils/format.js';
import {
  Badge,
  Button,
  Card,
  DataTable,
  Input,
  PageHeader,
  Select,
  StatusBadge,
} from '../../components/ui/index.js';
import { JobDetailModal } from './JobDetailModal.jsx';

const STREAM_BADGE_MAP = Object.freeze({
  connected: { tone: 'success', label: 'Live' },
  connecting: { tone: 'info', label: 'Connecting' },
  reconnecting: { tone: 'warning', label: 'Reconnecting' },
  disconnected: { tone: 'neutral', label: 'Offline' },
});

const KNOWN_JOB_TYPES = Object.freeze([
  'document_ocr_nlp',
  'procurement_optimization',
  'supplier_metrics_refresh',
  'demand_forecasting',
  'price_anomaly_scan',
  'simulation_backtest',
  'email_password_reset',
  'email_org_invite',
  'alert_email_dispatch',
]);

const EMPTY_PAG = { page: 1, limit: 10, total: 0, totalPages: 1, hasNextPage: false, hasPreviousPage: false };

export function JobsPage() {
  useDocumentTitle('Background Jobs');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const statusFilter = searchParams.get('status') || '';
  const jobTypeFilter = searchParams.get('jobType') || '';

  const [jobs, setJobs] = useState([]);
  const [pagination, setPagination] = useState(EMPTY_PAG);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [streamStatus, setStreamStatus] = useState('connecting');
  const [selectedJob, setSelectedJob] = useState(null);
  const [actionBusyId, setActionBusyId] = useState(null);

  const jobsReqRef = useRef(0);
  const jobsRef = useRef([]);
  jobsRef.current = jobs;
  const filterRef = useRef({ status: statusFilter, jobType: jobTypeFilter, page, limit, search: debouncedSearch, sortBy, sortOrder });
  filterRef.current = { status: statusFilter, jobType: jobTypeFilter, page, limit, search: debouncedSearch, sortBy, sortOrder };

  const loadJobs = useCallback(async () => {
    const reqId = ++jobsReqRef.current;
    try {
      const res = await jobsApi.list({
        page,
        limit,
        sortBy,
        sortOrder,
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(jobTypeFilter ? { jobType: jobTypeFilter } : {}),
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
      });
      if (reqId !== jobsReqRef.current) return;
      setJobs(res.items || []);
      if (res.pagination) setPagination(res.pagination);
    } catch (err) {
      if (reqId !== jobsReqRef.current) return;
      toast.error(err.message);
    }
  }, [page, limit, sortBy, sortOrder, statusFilter, jobTypeFilter, debouncedSearch, toast]);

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

        setSelectedJob((curr) => (curr && curr.id === payload.id ? { ...curr, ...payload } : curr));

        const {
          status: fStatus,
          jobType: fType,
          page: currPage,
          limit: currLimit,
          search: currSearch,
          sortBy: currSortBy,
          sortOrder: currSortOrder,
        } = filterRef.current;
        const matchesFilter =
          (!fStatus || payload.status === fStatus) &&
          (!fType || payload.jobType === fType) &&
          !currSearch;

        const prev = jobsRef.current;
        const idx = prev.findIndex((j) => j.id === payload.id);
        let delta = 0;
        let nextJobs = prev;
        if (!matchesFilter) {
          if (idx >= 0) {
            delta = -1;
            nextJobs = prev.filter((j) => j.id !== payload.id);
          }
        } else if (idx >= 0) {
          nextJobs = [...prev];
          nextJobs[idx] = { ...nextJobs[idx], ...payload };
        } else if (currPage === 1 && currSortBy === 'createdAt' && currSortOrder === 'desc' && !currSearch) {
          delta = 1;
          nextJobs = [payload, ...prev].slice(0, currLimit);
        }
        if (nextJobs !== prev) {
          jobsRef.current = nextJobs;
          setJobs(nextJobs);
        }
        if (delta !== 0) {
          setPagination((p) => {
            const nextTotal = Math.max(0, (p.total || 0) + delta);
            return {
              ...p,
              total: nextTotal,
              totalPages: Math.max(1, Math.ceil(nextTotal / Math.max(1, p.limit || 10))),
            };
          });
        }
      },
    });
    return () => {
      stop();
      controller.abort();
    };
  }, []);

  function updateFilter(key, value) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
    setPage(1);
  }

  async function openJobDetail(jobId) {
    try {
      const res = await jobsApi.get(jobId);
      setSelectedJob(res.job);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function retryJob(id) {
    setActionBusyId(id);
    try {
      const res = await jobsApi.retry(id);
      toast.success('Job re-queued for background execution');
      setSelectedJob((curr) => (curr && curr.id === id ? res.job : curr));
      loadJobs();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setActionBusyId(null);
    }
  }

  async function cancelJob(id) {
    setActionBusyId(id);
    try {
      const res = await jobsApi.cancel(id);
      toast.success('Job cancelled');
      setSelectedJob((curr) => (curr && curr.id === id ? res.job : curr));
      loadJobs();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setActionBusyId(null);
    }
  }

  const jobTypeOptions = useMemo(() => {
    const seen = new Set(KNOWN_JOB_TYPES);
    for (const j of jobs) {
      if (j.jobType) seen.add(j.jobType);
    }
    return [...seen].sort();
  }, [jobs]);

  const streamMeta = STREAM_BADGE_MAP[streamStatus] || STREAM_BADGE_MAP.disconnected;

  return (
    <div>
      <PageHeader
        title="Processing Jobs"
        badge={<Badge tone={streamMeta.tone}>{streamMeta.label}</Badge>}
        subtitle="Real-time background jobs powered by Redis, BullMQ, and Server-Sent Events (SSE). Click any job to review full details."
        actions={
          <Button variant="secondary" onClick={loadJobs}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      <search className="block mb-4">
        <Card className="p-3.5 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            <Input
              aria-label="Search jobs"
              placeholder="Search type, stage, error, or details..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="pl-9"
            />
          </div>
          <Select
            aria-label="Filter jobs by status"
            value={statusFilter}
            onChange={(e) => updateFilter('status', e.target.value)}
            className="sm:w-48"
          >
            <option value="">All statuses</option>
            {JOB_STATUSES.map((st) => (
              <option key={st} value={st}>{humanizeLabel(st)}</option>
            ))}
          </Select>
          <Select
            aria-label="Filter jobs by type"
            value={jobTypeFilter}
            onChange={(e) => updateFilter('jobType', e.target.value)}
            className="sm:w-56"
          >
            <option value="">All job types</option>
            {jobTypeOptions.map((jt) => (
              <option key={jt} value={jt}>{humanizeLabel(jt)}</option>
            ))}
          </Select>
          {(statusFilter || jobTypeFilter || search) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSearch('');
                setSearchParams({}, { replace: true });
                setPage(1);
              }}
            >
              Clear filters
            </Button>
          )}
        </Card>
      </search>

      <DataTable
        caption="Organization processing jobs"
        serverMode
        searchable={false}
        pagination={pagination}
        onPageChange={setPage}
        onPageSizeChange={(nextLimit) => {
          setLimit(nextLimit);
          setPage(1);
        }}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={(nextKey, nextOrder) => {
          setSortBy(nextKey || 'createdAt');
          setSortOrder(nextOrder || 'desc');
          setPage(1);
        }}
        columns={[
          {
            key: 'jobType',
            label: 'Job Type',
            render: (r) => (
              <button
                type="button"
                onClick={() => openJobDetail(r.id)}
                className="text-left font-medium bg-transparent border-0 p-0 cursor-pointer hover:underline"
                style={{ color: 'var(--brand)' }}
              >
                {humanizeLabel(r.jobType)}
              </button>
            ),
          },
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
          { key: 'safeMessage', label: 'Details', sortable: false, render: (r) => <span className="text-xs line-clamp-2" style={{ color: 'var(--text-muted)' }}>{r.safeMessage || '—'}</span> },
          { key: 'createdAt', label: 'Created', render: (r) => <span className="whitespace-nowrap">{formatDateTime(r.createdAt, organization?.timezone)}</span> },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            sortable: false,
            render: (r) => (
              <div className="inline-flex flex-wrap justify-end gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => openJobDetail(r.id)}>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Review
                </Button>
                {r.status === 'failed' && can(PERMISSIONS.JOBS_RETRY) && (
                  <Button size="sm" variant="subtle" loading={actionBusyId === r.id} onClick={() => retryJob(r.id)}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry
                  </Button>
                )}
                {['queued', 'awaiting_review'].includes(r.status) && can(PERMISSIONS.JOBS_CANCEL) && (
                  <Button size="sm" variant="danger" loading={actionBusyId === r.id} onClick={() => cancelJob(r.id)}>
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Cancel
                  </Button>
                )}
              </div>
            ),
          },
        ]}
        rows={jobs}
        emptyMessage={statusFilter || jobTypeFilter || search ? 'No processing jobs match the active filters.' : 'No processing jobs recorded yet.'}
      />

      <JobDetailModal
        job={selectedJob}
        timezone={organization?.timezone}
        canRetry={can(PERMISSIONS.JOBS_RETRY)}
        canCancel={can(PERMISSIONS.JOBS_CANCEL)}
        busy={Boolean(selectedJob && actionBusyId === selectedJob.id)}
        onRetry={retryJob}
        onCancel={cancelJob}
        onClose={() => setSelectedJob(null)}
      />
    </div>
  );
}
