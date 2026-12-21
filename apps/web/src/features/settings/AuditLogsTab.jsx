import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, Search, X } from 'lucide-react';
import { formatAuditValue } from '@supplysense/utils';
import { auditApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDebounce } from '../../hooks/useDebounce.js';
import { formatDateTime, humanizeLabel } from '../../utils/format.js';
import {
  Badge,
  Button,
  Card,
  DataTable,
  Input,
  Modal,
  Select,
} from '../../components/ui/index.js';

const CHANGE_TONE = Object.freeze({
  added: 'success',
  changed: 'info',
  removed: 'danger',
});

function truncate(str, max = 42) {
  const s = String(str ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function AuditLogsTab({ onTotalChange }) {
  const { organization } = useAuth();
  const toast = useToast();

  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false,
  });
  const [filtersMeta, setFiltersMeta] = useState({ entityTypes: [], actions: [], users: [] });
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');
  const [userId, setUserId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [selected, setSelected] = useState(null);
  const reqSeqRef = useRef(0);

  const loadLogs = useCallback(async () => {
    const reqId = ++reqSeqRef.current;
    setLoading(true);
    try {
      const res = await auditApi.list({
        page,
        limit,
        sortBy,
        sortOrder,
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
        ...(entityType ? { entityType } : {}),
        ...(action ? { action } : {}),
        ...(userId ? { userId } : {}),
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
      });
      if (reqId !== reqSeqRef.current) return;
      setRows(res.items || []);
      if (res.pagination) {
        setPagination(res.pagination);
        if (!debouncedSearch && !entityType && !action && !userId && !dateFrom && !dateTo) {
          onTotalChange?.(res.pagination.total);
        }
      }
      if (res.availableFilters) setFiltersMeta(res.availableFilters);
    } catch (err) {
      if (reqId !== reqSeqRef.current) return;
      toast.error(err.message);
    } finally {
      if (reqId === reqSeqRef.current) setLoading(false);
    }
  }, [page, limit, sortBy, sortOrder, debouncedSearch, entityType, action, userId, dateFrom, dateTo, toast, onTotalChange]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const hasFilters = Boolean(search || entityType || action || userId || dateFrom || dateTo);

  function clearFilters() {
    setSearch('');
    setEntityType('');
    setAction('');
    setUserId('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  }

  return (
    <div className="space-y-4">
      <div role="search">
        <Card className="p-3.5 space-y-3">
          <div className="flex flex-col md:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search
                className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-muted)' }}
                aria-hidden="true"
              />
              <Input
                aria-label="Search audit logs"
                placeholder="Search action, entity, SKU, PO #, invoice #, user, or ID..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="pl-9"
              />
            </div>
            <Select
              aria-label="Filter audit logs by entity type"
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value);
                setPage(1);
              }}
              className="md:w-48"
            >
              <option value="">All entities</option>
              {filtersMeta.entityTypes.map((et) => (
                <option key={et} value={et}>{humanizeLabel(et)}</option>
              ))}
            </Select>
            <Select
              aria-label="Filter audit logs by action"
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setPage(1);
              }}
              className="md:w-52"
            >
              <option value="">All actions</option>
              {filtersMeta.actions.map((act) => (
                <option key={act} value={act}>{humanizeLabel(act)}</option>
              ))}
            </Select>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-wrap">
            <Select
              aria-label="Filter audit logs by actor"
              value={userId}
              onChange={(e) => {
                setUserId(e.target.value);
                setPage(1);
              }}
              className="sm:w-52"
            >
              <option value="">All actors</option>
              {filtersMeta.users.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
              ))}
            </Select>
            <div className="flex items-center gap-2">
              <label htmlFor="audit-from" className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                From
              </label>
              <Input
                id="audit-from"
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                className="w-auto min-h-[36px] text-xs"
              />
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="audit-to" className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                To
              </label>
              <Input
                id="audit-to"
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                className="w-auto min-h-[36px] text-xs"
              />
            </div>
            {hasFilters && (
              <Button size="sm" variant="ghost" onClick={clearFilters}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>
        </Card>
      </div>

      <DataTable
        caption="Append-only organization audit log"
        serverMode
        searchable={false}
        loading={loading}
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
            key: 'createdAt',
            label: 'Timestamp',
            render: (r) => (
              <span className="whitespace-nowrap text-xs">
                {formatDateTime(r.createdAt, organization?.timezone)}
              </span>
            ),
          },
          {
            key: 'user',
            label: 'Actor',
            sortable: false,
            render: (r) => (
              <div>
                <span className="block text-sm font-medium">{r.user?.name || 'System'}</span>
                {r.user?.email && (
                  <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                    {r.user.email}
                  </span>
                )}
              </div>
            ),
          },
          {
            key: 'action',
            label: 'Action',
            render: (r) => <Badge tone="info" showIcon={false}>{humanizeLabel(r.action)}</Badge>,
          },
          {
            key: 'entityType',
            label: 'Entity',
            render: (r) => (
              <div>
                <span className="block text-sm">{humanizeLabel(r.entityType)}</span>
                {r.entityId && (
                  <span className="block font-mono-data text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {truncate(r.entityId, 16)}
                  </span>
                )}
              </div>
            ),
          },
          {
            key: 'changes',
            label: 'Changes',
            sortable: false,
            render: (r) => {
              const list = r.changes || [];
              if (list.length === 0) {
                return <span className="text-xs" style={{ color: 'var(--text-muted)' }}>No field delta</span>;
              }
              return (
                <div className="space-y-1 max-w-[340px]">
                  {list.slice(0, 3).map((ch) => (
                    <div key={ch.field} className="text-xs leading-snug break-words">
                      <span className="font-mono-data font-medium">{ch.field}</span>
                      {ch.changeType === 'added' ? (
                        <span style={{ color: 'var(--success-text)' }}>
                          {' '}= {truncate(formatAuditValue(ch.after))}
                        </span>
                      ) : ch.changeType === 'removed' ? (
                        <span style={{ color: 'var(--danger-text)' }}>
                          {' '}removed ({truncate(formatAuditValue(ch.before))})
                        </span>
                      ) : (
                        <>
                          <span style={{ color: 'var(--text-muted)' }}>: </span>
                          <span style={{ color: 'var(--danger-text)' }}>{truncate(formatAuditValue(ch.before), 24)}</span>
                          <span style={{ color: 'var(--text-muted)' }}> → </span>
                          <span style={{ color: 'var(--success-text)' }}>{truncate(formatAuditValue(ch.after), 24)}</span>
                        </>
                      )}
                    </div>
                  ))}
                  {list.length > 3 && (
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      +{list.length - 3} more change(s)
                    </span>
                  )}
                </div>
              );
            },
          },
          {
            key: 'actions',
            label: 'Inspect',
            align: 'right',
            sortable: false,
            render: (r) => (
              <Button size="sm" variant="secondary" onClick={() => setSelected(r)}>
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                Diff
              </Button>
            ),
          },
        ]}
        rows={rows}
        emptyMessage={hasFilters ? 'No audit log entries match the active filters.' : 'No audit logs recorded yet.'}
      />

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `Audit Entry: ${humanizeLabel(selected.action)}` : 'Audit Entry'}
        size="lg"
      >
        {selected && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <Card className="p-3">
                <p className="m-0" style={{ color: 'var(--text-muted)' }}>Timestamp</p>
                <p className="m-0 mt-0.5 font-medium">{formatDateTime(selected.createdAt, organization?.timezone)}</p>
              </Card>
              <Card className="p-3">
                <p className="m-0" style={{ color: 'var(--text-muted)' }}>Actor</p>
                <p className="m-0 mt-0.5 font-medium">{selected.user?.name || 'System'}</p>
                {selected.user?.email && <p className="m-0" style={{ color: 'var(--text-muted)' }}>{selected.user.email}</p>}
              </Card>
              <Card className="p-3">
                <p className="m-0" style={{ color: 'var(--text-muted)' }}>Entity</p>
                <p className="m-0 mt-0.5 font-medium">{humanizeLabel(selected.entityType)}</p>
                <p className="m-0 font-mono-data break-all" style={{ color: 'var(--text-muted)' }}>{selected.entityId || '—'}</p>
              </Card>
              <Card className="p-3">
                <p className="m-0" style={{ color: 'var(--text-muted)' }}>Correlation ID</p>
                <p className="m-0 mt-0.5 font-mono-data break-all">{selected.correlationId || '—'}</p>
              </Card>
            </div>

            <DataTable
              caption="Audit entry field changes"
              compact
              defaultPageSize={10}
              searchPlaceholder="Search changed fields..."
              rowKey={(c) => c.field}
              columns={[
                { key: 'field', label: 'Field', render: (c) => <span className="font-mono-data text-xs font-medium">{c.field}</span> },
                {
                  key: 'changeType',
                  label: 'Change',
                  render: (c) => <Badge tone={CHANGE_TONE[c.changeType] || 'pending'} showIcon={false}>{humanizeLabel(c.changeType)}</Badge>,
                },
                {
                  key: 'before',
                  label: 'Before',
                  sortValue: (c) => formatAuditValue(c.before),
                  render: (c) => <span className="font-mono-data text-xs break-all" style={{ color: 'var(--text-secondary)' }}>{formatAuditValue(c.before)}</span>,
                },
                {
                  key: 'after',
                  label: 'After',
                  sortValue: (c) => formatAuditValue(c.after),
                  render: (c) => <span className="font-mono-data text-xs break-all font-medium">{formatAuditValue(c.after)}</span>,
                },
              ]}
              rows={selected.changes || []}
              emptyMessage="No before/after field differences captured for this event."
            />

            <details className="rounded-lg border p-3 text-xs" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
              <summary className="cursor-pointer font-medium" style={{ color: 'var(--text-secondary)' }}>
                View raw before / after JSON snapshots
              </summary>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                <div>
                  <p className="font-semibold m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Before State</p>
                  <pre className="m-0 p-2 rounded border overflow-auto max-h-60 font-mono-data text-[11px]" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                    {JSON.stringify(selected.beforeState ?? null, null, 2)}
                  </pre>
                </div>
                <div>
                  <p className="font-semibold m-0 mb-1" style={{ color: 'var(--text-muted)' }}>After State</p>
                  <pre className="m-0 p-2 rounded border overflow-auto max-h-60 font-mono-data text-[11px]" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                    {JSON.stringify(selected.afterState ?? null, null, 2)}
                  </pre>
                </div>
              </div>
            </details>
          </div>
        )}
      </Modal>
    </div>
  );
}
