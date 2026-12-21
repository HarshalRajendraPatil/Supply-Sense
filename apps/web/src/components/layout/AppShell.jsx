import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  Bell,
  Boxes,
  FileText,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Settings,
  ShoppingCart,
  Sparkles,
  Sun,
  TrendingUp,
  Truck,
  X,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTheme } from '../../context/ThemeContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { notificationsApi } from '../../api/endpoints.js';
import { humanizeLabel } from '../../utils/format.js';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/inventory', label: 'Inventory', icon: Boxes },
  { to: '/products', label: 'Products', icon: Package },
  { to: '/forecasting', label: 'Forecasting', icon: TrendingUp },
  { to: '/suppliers', label: 'Suppliers', icon: Truck },
  { to: '/anomalies', label: 'Price Intelligence', icon: AlertTriangle },
  { to: '/procurement', label: 'Procurement', icon: ShoppingCart },
  { to: '/documents', label: 'Documents', icon: FileText },
  { to: '/simulations', label: 'Simulations', icon: FlaskConical },
  { to: '/assistant', label: 'AI Assistant', icon: Sparkles },
  { to: '/jobs', label: 'Jobs', icon: Activity },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell() {
  const {
    user,
    organization,
    memberships = [],
    role,
    logout,
    switchOrganization,
    acceptInvitation,
    declineInvitation,
  } = useAuth();
  const { resolvedScheme, toggleScheme } = useTheme();
  const toast = useToast();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [switchingOrg, setSwitchingOrg] = useState(false);
  const activeMemberships = memberships.filter((m) => m.status === 'active');
  const pendingInvitations = memberships.filter((m) => m.status === 'invited');

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const refreshCount = () => {
      notificationsApi.list(1)
        .then((res) => setUnreadCount(res?.unreadCount || 0))
        .catch(() => {});
    };
    refreshCount();
    window.addEventListener('ss:notifications-changed', refreshCount);
    return () => window.removeEventListener('ss:notifications-changed', refreshCount);
  }, [location.pathname]);

  const navContent = (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
        <Link to="/" className="flex items-center gap-2.5 no-underline">
          <span
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg font-bold text-sm"
            style={{ background: '#14b8a6', color: '#042f2e' }}
            aria-hidden="true"
          >
            SS
          </span>
          <div className="leading-tight">
            <span className="block font-semibold text-sm text-white tracking-tight">SupplySense</span>
            <span className="block text-[11px] text-slate-400">Procurement OS</span>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden rounded-lg p-1.5 text-slate-300 hover:bg-white/10 cursor-pointer"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-4">
        <ul className="list-none m-0 p-0 flex flex-col gap-0.5" role="list">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium no-underline transition-colors ${
                    isActive
                      ? 'bg-teal-500/20 text-teal-300'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className="border-t border-white/10 p-4">
        <div className="rounded-lg bg-white/5 px-3 py-2.5 mb-2">
          <p className="text-xs font-medium text-white truncate m-0">{user?.name}</p>
          <p className="text-[11px] text-slate-400 truncate m-0">{humanizeLabel(role)}</p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--bg-canvas)' }}>
      <a href="#page-heading" className="skip-link visually-hidden">
        Skip to main content
      </a>

      {/* Desktop persistent sidebar */}
      <aside
        className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen"
        style={{ background: 'var(--bg-sidebar)', color: 'var(--text-sidebar)' }}
      >
        {navContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside
            className="relative z-50 w-64 max-w-[82vw] h-full"
            style={{ background: 'var(--bg-sidebar)', color: 'var(--text-sidebar)' }}
          >
            {navContent}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header
          className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b px-4 sm:px-6 h-14"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-lg p-1.5 cursor-pointer"
              style={{ color: 'var(--text-secondary)', background: 'var(--bg-subtle)' }}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              {activeMemberships.length > 1 ? (
                <select
                  aria-label="Switch active organization"
                  value={organization?.id || ''}
                  disabled={switchingOrg}
                  onChange={async (e) => {
                    const nextOrgId = e.target.value;
                    if (!nextOrgId || nextOrgId === organization?.id) return;
                    setSwitchingOrg(true);
                    try {
                      await switchOrganization(nextOrgId);
                      window.location.assign('/');
                    } catch (err) {
                      toast.error(err.message || 'Unable to switch organization');
                    } finally {
                      setSwitchingOrg(false);
                    }
                  }}
                  className="text-sm font-semibold rounded-md border px-2 py-1 max-w-[220px] truncate cursor-pointer"
                  style={{
                    color: 'var(--text-primary)',
                    background: 'var(--bg-subtle)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  {activeMemberships.map((m) => (
                    <option key={m.organizationId} value={m.organizationId}>
                      {m.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span
                  className="text-sm font-semibold truncate block"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {organization?.name || 'SupplySense'}
                </span>
              )}
            </div>
            {organization?.isDemoSynthetic && (
              <span
                className="hidden sm:inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap"
                style={{
                  background: 'var(--warning-bg)',
                  color: 'var(--warning-text)',
                  borderColor: 'var(--warning-border)',
                }}
              >
                Synthetic Demo Data
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleScheme}
              aria-label={
                resolvedScheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
              }
              title={resolvedScheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border cursor-pointer hover:opacity-85"
              style={{
                background: 'var(--bg-subtle)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {resolvedScheme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <Link
              to="/notifications"
              aria-label={`Notifications (${unreadCount} unread)`}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border no-underline hover:opacity-85"
              style={{
                background: 'var(--bg-subtle)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span
                  className="absolute -top-1 -right-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold"
                  style={{ background: 'var(--danger-text)', color: '#fff' }}
                >
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Link>
          </div>
        </header>

        {pendingInvitations.length > 0 && (
          <div
            role="status"
            className="border-b px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            style={{
              background: 'var(--info-bg)',
              color: 'var(--info-text)',
              borderColor: 'var(--info-border)',
            }}
          >
            {pendingInvitations.map((inv) => (
              <div key={inv.memberId} className="flex flex-wrap items-center justify-between gap-3 w-full">
                <span>
                  You have been invited to join <strong>{inv.name}</strong> as <strong>{humanizeLabel(inv.role)}</strong>.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => acceptInvitation(inv.memberId).catch(() => {})}
                    className="rounded px-2.5 py-1 font-semibold cursor-pointer border-0"
                    style={{ background: 'var(--brand)', color: 'var(--brand-text)' }}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => declineInvitation(inv.memberId).catch(() => {})}
                    className="rounded px-2.5 py-1 font-medium cursor-pointer border bg-transparent"
                    style={{ borderColor: 'var(--info-border)', color: 'var(--info-text)' }}
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
