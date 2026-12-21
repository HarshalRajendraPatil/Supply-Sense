import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCheck } from 'lucide-react';
import { notificationsApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatDateTime } from '../../utils/format.js';
import { Badge, Button, Card, PageHeader } from '../../components/ui/primitives.jsx';

export function NotificationsPage() {
  useDocumentTitle('Notifications');
  const { organization } = useAuth();
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });

  const load = useCallback(async () => {
    try {
      const res = await notificationsApi.list({ page, limit: 20, ...(unreadOnly ? { unreadOnly: 'true' } : {}) });
      setItems(res.items || []);
      setUnreadCount(res.unreadCount || 0);
      if (res.pagination) setPagination(res.pagination);
    } catch (err) {
      toast.error(err.message);
    }
  }, [page, unreadOnly, toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function markRead(id) {
    try {
      await notificationsApi.markRead(id);
      window.dispatchEvent(new Event('ss:notifications-changed'));
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function markAll() {
    try {
      await notificationsApi.markAllRead();
      toast.success('All notifications marked read');
      window.dispatchEvent(new Event('ss:notifications-changed'));
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Notifications"
        subtitle={`${unreadCount} unread operational alert(s).`}
        actions={
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => {
                  setUnreadOnly(e.target.checked);
                  setPage(1);
                }}
              />
              Unread only
            </label>
            {unreadCount > 0 && (
              <Button variant="secondary" onClick={markAll}>
                <CheckCheck className="h-4 w-4" aria-hidden="true" />
                Mark all read
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-3">
        {items.map((n) => (
          <Card
            key={n.id}
            className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
            style={{ opacity: n.isRead ? 0.72 : 1 }}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge tone={n.severity === 'critical' ? 'danger' : n.severity === 'warning' ? 'warning' : 'info'}>
                  {n.severity}
                </Badge>
                <span className="text-sm font-semibold">{n.title}</span>
              </div>
              <p className="text-sm m-0" style={{ color: 'var(--text-secondary)' }}>{n.message}</p>
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
                {formatDateTime(n.createdAt, organization?.timezone)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {n.link && (
                <Link to={n.link} className="text-xs font-medium underline" style={{ color: 'var(--brand)' }}>
                  Open record
                </Link>
              )}
              {!n.isRead && (
                <Button size="sm" variant="subtle" onClick={() => markRead(n.id)}>
                  Mark read
                </Button>
              )}
            </div>
          </Card>
        ))}
        {items.length === 0 && (
          <Card className="p-10 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
            {unreadOnly ? 'No unread notifications.' : 'You are all caught up. No notifications yet.'}
          </Card>
        )}
        {pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <span>Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)</span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" disabled={pagination.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Prev
              </Button>
              <Button size="sm" variant="secondary" disabled={pagination.page >= pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
