import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Area,
  AreaChart,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Boxes,
  ClipboardCheck,
  Package,
  Truck,
  Activity,
} from 'lucide-react';
import { fromMinorUnits, toMinorUnits } from '@supplysense/utils';
import { dashboardApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatCurrency, formatDateTime, humanizeLabel } from '../../utils/format.js';
import {
  Card,
  PageHeader,
  Skeleton,
  StatCard,
  StatusBadge,
} from '../../components/ui/primitives.jsx';

const tooltipStyle = {
  backgroundColor: 'var(--bg-surface)',
  borderColor: 'var(--border)',
  color: 'var(--text-primary)',
  borderRadius: '0.5rem',
  fontSize: '0.8125rem',
};

export function OverviewPage() {
  useDocumentTitle('Overview');
  const { organization } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    dashboardApi.getSummary()
      .then(setData)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-28" />)}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="ss-card p-6" style={{ color: 'var(--danger-text)' }}>
        Failed to load dashboard summary: {error}
      </div>
    );
  }

  const currency = data?.currency || organization?.defaultCurrency || 'INR';
  const spendCurrency = data?.spendCurrency || currency;
  const invByCurrency = data?.inventoryValueByCurrency || {};
  const extraInvCurrencies = Object.entries(invByCurrency).filter(([cur, val]) => cur !== currency && val > 0);
  const summary = data?.summary || {};
  const charts = data?.charts || {};
  const alerts = data?.alerts || {};

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operations Overview"
        subtitle="Real-time inventory position, supplier reliability, and purchasing activity."
        badge={
          <span
            className="text-xs font-medium rounded-full border px-2.5 py-0.5"
            style={{
              background: 'var(--info-bg)',
              color: 'var(--info-text)',
              borderColor: 'var(--info-border)',
            }}
          >
            MERN + BullMQ Active
          </span>
        }
      />

      {/* KPI Summary Cards */}
      <section aria-label="Key metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        <StatCard label="Total Products" value={summary.totalProducts ?? 0} icon={Package} tone="brand" />
        <StatCard label="Total Suppliers" value={summary.totalSuppliers ?? 0} icon={Truck} tone="info" />
        <StatCard
          label="Inventory Value"
          value={formatCurrency(summary.totalInventoryValueMinor ?? 0, currency)}
          icon={Banknote}
          tone="success"
          hint={
            extraInvCurrencies.length > 0
              ? `Also: ${extraInvCurrencies.map(([c, v]) => formatCurrency(v, c)).join(' · ')}`
              : undefined
          }
        />
        <StatCard
          label="Low / Critical Stock"
          value={summary.lowStockCount ?? 0}
          icon={Boxes}
          tone={(summary.lowStockCount || 0) > 0 ? 'warning' : 'success'}
          hint="SKUs at or below reorder point"
        />
        <StatCard
          label="Pending Recommendations"
          value={summary.pendingRecommendations ?? 0}
          icon={ClipboardCheck}
          tone={(summary.pendingRecommendations || 0) > 0 ? 'info' : 'neutral'}
          hint="Awaiting human approval"
        />
        <StatCard
          label="Active Price Anomalies"
          value={summary.activeAnomalies ?? 0}
          icon={AlertTriangle}
          tone={(summary.activeAnomalies || 0) > 0 ? 'danger' : 'neutral'}
          hint="ML scoring enabled in Python AI phase"
        />
      </section>

      {/* Analytics Charts */}
      <section aria-label="Analytics charts" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold m-0" style={{ color: 'var(--text-primary)' }}>
                Historical Demand (Weekly Units)
              </h2>
              <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Forecast overlay unlocks with Python XGBoost service
              </p>
            </div>
          </div>
          <div className="h-64 w-full">
            {charts.historicalDemand?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={charts.historicalDemand}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                  <XAxis dataKey="week" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Area
                    type="monotone"
                    dataKey="actualQuantity"
                    name="Actual Demand"
                    stroke="var(--chart-1)"
                    fill="var(--chart-1)"
                    fillOpacity={0.16}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-sm pt-20 text-center" style={{ color: 'var(--text-muted)' }}>
                No sales history recorded yet.
              </p>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold m-0" style={{ color: 'var(--text-primary)' }}>
              Inventory Distribution by Category
            </h2>
            <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Total on-hand units across warehouses
            </p>
          </div>
          <div className="h-64 w-full">
            {charts.inventoryDistribution?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.inventoryDistribution}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                  <XAxis dataKey="category" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="quantity" name="On-hand Units" fill="var(--chart-2)" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-sm pt-20 text-center" style={{ color: 'var(--text-muted)' }}>
                No inventory balances recorded yet.
              </p>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold m-0" style={{ color: 'var(--text-primary)' }}>
              Supplier Delivery Performance
            </h2>
            <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>
              On-time vs late deliveries across recorded POs
            </p>
          </div>
          <div className="h-64 w-full">
            {charts.supplierDeliveryPerformance?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.supplierDeliveryPerformance}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                  <XAxis dataKey="code" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="onTimeOrders" name="On Time" stackId="a" fill="var(--chart-1)" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="lateOrders" name="Late" stackId="a" fill="var(--chart-4)" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-sm pt-20 text-center" style={{ color: 'var(--text-muted)' }}>
                Record deliveries to visualize supplier performance.
              </p>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold m-0" style={{ color: 'var(--text-primary)' }}>
              Historical Purchasing Expenditure
            </h2>
            <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Monthly non-cancelled PO spend ({spendCurrency})
            </p>
          </div>
          <div className="h-64 w-full">
            {charts.purchasingExpenditure?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={charts.purchasingExpenditure.map((m) => ({
                    ...m,
                    amountMajor: Number(fromMinorUnits(m.totalMinor, m.currency || spendCurrency)),
                  }))}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val) => [formatCurrency(toMinorUnits(val, spendCurrency), spendCurrency), 'PO Spend']}
                  />
                  <Line
                    type="monotone"
                    dataKey="amountMajor"
                    stroke="var(--chart-3)"
                    strokeWidth={2.5}
                    dot={{ r: 4, fill: 'var(--chart-3)' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-sm pt-20 text-center" style={{ color: 'var(--text-muted)' }}>
                Create purchase orders to track expenditure.
              </p>
            )}
          </div>
        </Card>
      </section>

      {/* Alerts & Recent Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold m-0" style={{ color: 'var(--text-primary)' }}>
              Operational Alerts
            </h2>
            <Link to="/inventory" className="text-xs font-medium inline-flex items-center gap-1 no-underline" style={{ color: 'var(--brand)' }}>
              View inventory <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="space-y-2.5">
            {(alerts.lowStock || []).map((item, idx) => (
              <Link
                key={`${item.sku}-${item.warehouse}-${idx}`}
                to={`/inventory?sku=${encodeURIComponent(item.sku || '')}`}
                className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 no-underline hover:opacity-90 transition-opacity"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium m-0 truncate" style={{ color: 'var(--text-primary)' }}>
                    <span className="font-mono-data">{item.sku}</span> — {item.name}
                  </p>
                  <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
                    {item.warehouse} · Position {item.inventoryPosition} / ROP {item.reorderPoint}
                  </p>
                </div>
                <StatusBadge status={item.stockStatus} />
              </Link>
            ))}
            {(alerts.failedJobsCount || 0) > 0 && (
              <div
                className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5"
                style={{ borderColor: 'var(--danger-border)', background: 'var(--danger-bg)' }}
              >
                <div>
                  <p className="text-sm font-medium m-0" style={{ color: 'var(--danger-text)' }}>
                    {alerts.failedJobsCount} failed background job(s)
                  </p>
                  <p className="text-xs m-0" style={{ color: 'var(--danger-text)', opacity: 0.85 }}>
                    Review error details and retry eligible jobs
                  </p>
                </div>
                <Link to="/jobs?status=failed" className="text-xs font-semibold underline shrink-0" style={{ color: 'var(--danger-text)' }}>
                  Review jobs
                </Link>
              </div>
            )}
            {(alerts.highRiskSuppliers || []).map((sup) => (
              <div
                key={sup.supplierId}
                className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5"
                style={{ borderColor: 'var(--danger-border)', background: 'var(--danger-bg)' }}
              >
                <div>
                  <p className="text-sm font-medium m-0" style={{ color: 'var(--danger-text)' }}>
                    High delivery risk: {sup.name}
                  </p>
                  <p className="text-xs m-0" style={{ color: 'var(--danger-text)', opacity: 0.85 }}>
                    {sup.latePercent}% late-delivery rate
                  </p>
                </div>
                <Link to={`/suppliers/${sup.supplierId}`} className="text-xs font-semibold underline" style={{ color: 'var(--danger-text)' }}>
                  Inspect
                </Link>
              </div>
            ))}
            {(!alerts.lowStock?.length && !alerts.highRiskSuppliers?.length && !(alerts.failedJobsCount > 0)) && (
              <p className="text-sm py-4 text-center m-0" style={{ color: 'var(--text-muted)' }}>
                No urgent stock, job, or supplier alerts.
              </p>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold m-0" style={{ color: 'var(--text-primary)' }}>
              Recent Activity
            </h2>
            <Activity className="h-4 w-4" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          </div>
          <ul className="list-none p-0 m-0 divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {(data?.recentActivity || []).map((entry) => (
              <li key={entry.id} className="py-2.5 flex items-center justify-between gap-3 border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="min-w-0">
                  <p className="text-sm m-0 truncate" style={{ color: 'var(--text-primary)' }}>
                    <span className="font-medium">{entry.user}</span> · {humanizeLabel(entry.action)}
                  </p>
                  <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
                    {humanizeLabel(entry.entityType)}
                  </p>
                </div>
                <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                  {formatDateTime(entry.createdAt, organization?.timezone)}
                </span>
              </li>
            ))}
            {!data?.recentActivity?.length && (
              <li className="py-6 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
                No activity recorded yet.
              </li>
            )}
          </ul>
        </Card>
      </section>
    </div>
  );
}
