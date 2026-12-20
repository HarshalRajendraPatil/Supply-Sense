import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  FlaskConical,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { PERMISSIONS } from '@supplysense/contracts';
import { intelligenceApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatCurrency, formatDate } from '../../utils/format.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  StatusBadge,
} from '../../components/ui/primitives.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';

function PhaseNoticeCard({ title, description, plannedTech }) {
  return (
    <Card
      className="p-4 mb-5 border-l-4"
      style={{
        borderLeftColor: 'var(--info-text)',
        background: 'var(--info-bg)',
        borderColor: 'var(--info-border)',
      }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <p className="text-sm font-semibold m-0" style={{ color: 'var(--info-text)' }}>
            {title}
          </p>
          <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--info-text)', opacity: 0.9 }}>
            {description}
          </p>
        </div>
        <Badge tone="info" showIcon={false}>{plannedTech}</Badge>
      </div>
    </Card>
  );
}

export function ForecastingPage() {
  useDocumentTitle('Demand Forecasting');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    intelligenceApi.listForecasts().then((r) => setItems(r.items || [])).catch(() => {});
  }, []);

  async function queueForecast() {
    setLoading(true);
    try {
      const res = await intelligenceApi.queueForecast(14);
      toast.info(res.message);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Demand Forecasting"
        subtitle="P10 / P50 / P90 quantile forecasts per SKU and warehouse."
        actions={
          can(PERMISSIONS.FORECASTS_TRIGGER) && (
            <Button variant="secondary" loading={loading} onClick={queueForecast}>
              <TrendingUp className="h-4 w-4" aria-hidden="true" />
              Queue Forecast Run
            </Button>
          )
        }
      />
      <PhaseNoticeCard
        title="Pending BullMQ + Python AI Service Phase"
        description="The MongoDB demandForecasts schema, API endpoints, and durable job tracking are ready. Model execution starts once BullMQ workers and the private FastAPI XGBoost service are deployed."
        plannedTech="XGBoost + statsmodels"
      />
      {items.length > 0 ? (
        <DataTable
          caption="Demand forecasts"
          columns={[
            { key: 'sku', label: 'SKU', render: (r) => r.productId?.sku || '—' },
            { key: 'horizonDays', label: 'Horizon', align: 'right', render: (r) => `${r.horizonDays}d` },
            { key: 'lowerBound', label: 'P10', align: 'right' },
            { key: 'predictedQuantity', label: 'P50', align: 'right' },
            { key: 'upperBound', label: 'P90', align: 'right' },
            { key: 'generatedAt', label: 'Generated', render: (r) => formatDate(r.generatedAt, organization?.timezone) },
          ]}
          rows={items}
        />
      ) : (
        <EmptyState
          icon={TrendingUp}
          title="No forecasts generated yet"
          description="You can already upload historical sales data in Inventory -> Sales History and queue a placeholder forecast job visible on the Jobs page."
        />
      )}
    </div>
  );
}

export function PriceIntelligencePage() {
  useDocumentTitle('Price Intelligence');
  const { can } = useAuth();
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  const load = () => intelligenceApi.listAnomalies().then((r) => setItems(r.items || [])).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  async function queueScan() {
    setLoading(true);
    try {
      const res = await intelligenceApi.queueAnomalyScan();
      toast.info(res.message);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function review(id, reviewStatus) {
    try {
      await intelligenceApi.reviewAnomaly(id, { reviewStatus });
      toast.success(`Anomaly labeled as ${reviewStatus}`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Price Intelligence & Anomalies"
        subtitle="Detect unusual normalized supplier unit prices and collect reviewer feedback."
        actions={
          can(PERMISSIONS.ANOMALIES_REVIEW) && (
            <Button variant="secondary" loading={loading} onClick={queueScan}>
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              Queue Anomaly Scan
            </Button>
          )
        }
      />
      <PhaseNoticeCard
        title="Pending BullMQ + Python AI Service Phase"
        description="Price normalization utilities, anomaly review feedback APIs, and the priceAnomalies schema are ready. Automated scoring runs once the Python scikit-learn service is wired."
        plannedTech="IsolationForest + IQR"
      />
      {items.length > 0 ? (
        <DataTable
          caption="Detected price anomalies"
          columns={[
            { key: 'product', label: 'SKU', render: (r) => r.product?.sku || '—' },
            { key: 'supplier', label: 'Supplier', render: (r) => r.supplier?.name || '—' },
            { key: 'observed', label: 'Observed', align: 'right', render: (r) => formatCurrency(r.observedPriceMinor, r.currency) },
            { key: 'score', label: 'Score', align: 'right', render: (r) => r.anomalyScore?.toFixed(2) },
            { key: 'reviewStatus', label: 'Status', render: (r) => <StatusBadge status={r.reviewStatus} /> },
            {
              key: 'actions',
              label: 'Review',
              align: 'right',
              render: (r) =>
                can(PERMISSIONS.ANOMALIES_REVIEW) ? (
                  <div className="inline-flex gap-1.5">
                    <Button size="sm" variant="subtle" onClick={() => review(r.id, 'legitimate')}>Legitimate</Button>
                    <Button size="sm" variant="danger" onClick={() => review(r.id, 'requires_investigation')}>Investigate</Button>
                  </div>
                ) : '—',
            },
          ]}
          rows={items}
        />
      ) : (
        <EmptyState
          icon={AlertTriangle}
          title="No price anomalies flagged"
          description="Once invoices and supplier price histories are scored by the Python IsolationForest worker, flagged transactions appear here for human labeling."
        />
      )}
    </div>
  );
}

export function SimulationsPage() {
  useDocumentTitle('Policy Simulations');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(false);

  const load = () => intelligenceApi.listSimulations().then((r) => setRuns(r.items || [])).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  async function queueSimulation() {
    setLoading(true);
    try {
      const end = new Date().toISOString().slice(0, 10);
      const start = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
      const res = await intelligenceApi.queueSimulation({ policyName: 'Fixed ROP Baseline vs SupplySense', startDate: start, endDate: end, randomSeed: 42 });
      toast.info(res.message);
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Policy Simulations"
        subtitle="Compare reorder policies without look-ahead bias (clearly labeled as simulated)."
        actions={
          can(PERMISSIONS.SIMULATIONS_TRIGGER) && (
            <Button variant="secondary" loading={loading} onClick={queueSimulation}>
              <FlaskConical className="h-4 w-4" aria-hidden="true" />
              Queue Backtest Run
            </Button>
          )
        }
      />
      <PhaseNoticeCard
        title="Pending BullMQ + Python AI Service Phase"
        description="Simulation runs persist cleanly in MongoDB simulationRuns and queue durable job records, awaiting the Python simulation engine."
        plannedTech="Python Backtest Engine"
      />
      <DataTable
        caption="Policy simulation runs"
        columns={[
          { key: 'policyName', label: 'Policy' },
          { key: 'range', label: 'Window', render: (r) => `${formatDate(r.startDate, organization?.timezone)} – ${formatDate(r.endDate, organization?.timezone)}` },
          { key: 'randomSeed', label: 'Seed', align: 'right' },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]}
        rows={runs}
        emptyMessage="No simulation runs queued yet."
      />
    </div>
  );
}

export function AssistantPage() {
  useDocumentTitle('AI Assistant');
  const suggested = [
    'Which products may run out of stock next month?',
    'Which supplier has the highest late-delivery rate?',
    'Compare offers for SEN-IND-500 across suppliers.',
    'Explain why current reorder drafts were generated.',
  ];

  return (
    <div>
      <PageHeader
        title="AI Procurement Assistant"
        subtitle="Grounded conversational Q&A backed by tenant-scoped backend tools (Could-tier module)."
      />
      <PhaseNoticeCard
        title="Pending Python FastAPI LLM/RAG Service"
        description="The assistant backend enforces tenant isolation and returns HTTP 503 (AI_SERVICE_NOT_CONFIGURED) until the private Python LLM/RAG service is connected. It never invents stock or pricing numbers."
        plannedTech="Python LLM SDK + RAG"
      />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <EmptyState
          icon={Sparkles}
          title="Assistant coming in the AI phase"
          description="Conversation history storage (assistantConversations) and RBAC endpoints are already provisioned in MongoDB."
        />
        <Card className="p-5">
          <h2 className="text-sm font-semibold m-0 mb-3">Planned Grounded Queries</h2>
          <ul className="list-none p-0 m-0 space-y-2">
            {suggested.map((q) => (
              <li
                key={q}
                className="rounded-lg border px-3 py-2 text-sm"
                style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                {q}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
