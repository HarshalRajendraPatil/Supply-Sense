import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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
  Field,
  Input,
  Modal,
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
    intelligenceApi
      .listForecasts()
      .then((r) => setItems(r.items || []))
      .catch((err) => toast.error(err.message));
  }, [toast]);

  async function queueForecast() {
    setLoading(true);
    try {
      const res = await intelligenceApi.queueForecast(14);
      toast.info(`${res.message} Open Jobs to watch progress live.`);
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
          <>
            <Link to="/jobs?jobType=demand_forecasting" className="text-xs font-medium underline px-2" style={{ color: 'var(--brand)' }}>
              View Jobs
            </Link>
            {can(PERMISSIONS.FORECASTS_TRIGGER) && (
              <Button variant="secondary" loading={loading} onClick={queueForecast}>
                <TrendingUp className="h-4 w-4" aria-hidden="true" />
                Queue Forecast Run
              </Button>
            )}
          </>
        }
      />
      <PhaseNoticeCard
        title="BullMQ Active — Python AI/ML Service Pending (Phase C)"
        description="The MongoDB demandForecasts schema, API endpoints, Redis/BullMQ queue, and SSE live job tracking are active. Quantile model execution starts once the private FastAPI XGBoost service is connected."
        plannedTech="XGBoost + statsmodels"
      />
      {items.length > 0 ? (
        <DataTable
          caption="Demand forecasts"
          columns={[
            { key: 'sku', label: 'SKU', sortValue: (r) => r.productId?.sku || '', render: (r) => r.productId?.sku || '—' },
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
          description="You can already upload historical sales data in Inventory → Sales History and queue a forecast job to verify the live BullMQ + SSE pipeline on the Jobs page."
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

  const load = useCallback(() => {
    intelligenceApi
      .listAnomalies()
      .then((r) => setItems(r.items || []))
      .catch((err) => toast.error(err.message));
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function queueScan() {
    setLoading(true);
    try {
      const res = await intelligenceApi.queueAnomalyScan();
      toast.info(`${res.message} Open Jobs to watch progress live.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function review(id, reviewStatus) {
    try {
      await intelligenceApi.reviewAnomaly(id, { reviewStatus });
      toast.success(`Anomaly labeled as ${reviewStatus.replaceAll('_', ' ')}`);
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
          <>
            <Link to="/jobs?jobType=price_anomaly_scan" className="text-xs font-medium underline px-2" style={{ color: 'var(--brand)' }}>
              View Jobs
            </Link>
            {can(PERMISSIONS.ANOMALIES_REVIEW) && (
              <Button variant="secondary" loading={loading} onClick={queueScan}>
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                Queue Anomaly Scan
              </Button>
            )}
          </>
        }
      />
      <PhaseNoticeCard
        title="BullMQ Active — Python AI/ML Service Pending (Phase C)"
        description="Price normalization utilities, anomaly review feedback APIs, BullMQ queueing, and the priceAnomalies schema are active. Automated scoring runs once the Python scikit-learn service is wired."
        plannedTech="IsolationForest + IQR"
      />
      {items.length > 0 ? (
        <DataTable
          caption="Detected price anomalies"
          columns={[
            { key: 'product', label: 'SKU', sortValue: (r) => r.product?.sku || '', render: (r) => r.product?.sku || '—' },
            { key: 'supplier', label: 'Supplier', sortValue: (r) => r.supplier?.name || '', render: (r) => r.supplier?.name || '—' },
            { key: 'observed', label: 'Observed', align: 'right', sortValue: (r) => r.observedPriceMinor ?? 0, render: (r) => formatCurrency(r.observedPriceMinor, r.currency) },
            { key: 'score', label: 'Score', align: 'right', sortValue: (r) => r.anomalyScore ?? 0, render: (r) => (r.anomalyScore == null ? '—' : r.anomalyScore.toFixed(2)) },
            { key: 'reviewStatus', label: 'Status', render: (r) => <StatusBadge status={r.reviewStatus} /> },
            {
              key: 'actions',
              label: 'Review',
              align: 'right',
              sortable: false,
              render: (r) =>
                can(PERMISSIONS.ANOMALIES_REVIEW) ? (
                  <div className="inline-flex flex-wrap justify-end gap-1.5">
                    <Button size="sm" variant="subtle" onClick={() => review(r.id, 'legitimate')}>Legitimate</Button>
                    <Button size="sm" variant="danger" onClick={() => review(r.id, 'requires_investigation')}>Investigate</Button>
                    <Button size="sm" variant="ghost" onClick={() => review(r.id, 'dismissed')}>Dismiss</Button>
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
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(() => ({
    policyName: 'Fixed ROP Baseline vs SupplySense',
    startDate: new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    randomSeed: 42,
  }));

  const load = useCallback(() => {
    intelligenceApi
      .listSimulations()
      .then((r) => setRuns(r.items || []))
      .catch((err) => toast.error(err.message));
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function queueSimulation(e) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await intelligenceApi.queueSimulation({
        policyName: form.policyName,
        startDate: form.startDate,
        endDate: form.endDate,
        randomSeed: form.randomSeed === '' ? 42 : Number(form.randomSeed),
      });
      toast.info(`${res.message} Open Jobs to watch progress live.`);
      setModalOpen(false);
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
          <>
            <Link to="/jobs?jobType=simulation_backtest" className="text-xs font-medium underline px-2" style={{ color: 'var(--brand)' }}>
              View Jobs
            </Link>
            {can(PERMISSIONS.SIMULATIONS_TRIGGER) && (
              <Button variant="secondary" onClick={() => setModalOpen(true)}>
                <FlaskConical className="h-4 w-4" aria-hidden="true" />
                Queue Backtest Run
              </Button>
            )}
          </>
        }
      />
      <PhaseNoticeCard
        title="BullMQ Active — Python AI/ML Service Pending (Phase C)"
        description="Simulation runs persist cleanly in MongoDB simulationRuns and dispatch live jobs through Redis/BullMQ, awaiting the Phase C Python policy simulation engine."
        plannedTech="Python Backtest Engine"
      />
      <DataTable
        caption="Policy simulation runs"
        columns={[
          { key: 'policyName', label: 'Policy' },
          { key: 'range', label: 'Window', sortValue: (r) => r.startDate || '', render: (r) => `${formatDate(r.startDate, organization?.timezone)} – ${formatDate(r.endDate, organization?.timezone)}` },
          { key: 'randomSeed', label: 'Seed', align: 'right' },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]}
        rows={runs}
        emptyMessage="No simulation runs queued yet."
      />

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Queue Policy Backtest Run">
        <form onSubmit={queueSimulation} className="space-y-4">
          <Field label="Policy Name" htmlFor="sim-name" required>
            <Input
              id="sim-name"
              value={form.policyName}
              onChange={(e) => setForm((p) => ({ ...p, policyName: e.target.value }))}
              required
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Start Date" htmlFor="sim-start" required>
              <Input
                id="sim-start"
                type="date"
                value={form.startDate}
                onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))}
                required
              />
            </Field>
            <Field label="End Date" htmlFor="sim-end" required>
              <Input
                id="sim-end"
                type="date"
                value={form.endDate}
                onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
                required
              />
            </Field>
          </div>
          <Field label="Random Seed" htmlFor="sim-seed">
            <Input
              id="sim-seed"
              type="number"
              value={form.randomSeed}
              onChange={(e) => setForm((p) => ({ ...p, randomSeed: e.target.value }))}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" loading={loading}>Queue Backtest</Button>
          </div>
        </form>
      </Modal>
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
        title="Pending Python FastAPI LLM/RAG Service (Phase C)"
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
