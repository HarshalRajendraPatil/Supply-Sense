import { useCallback, useEffect, useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import { PERMISSIONS } from '@supplysense/contracts';
import { procurementApi, productsApi, suppliersApi, warehousesApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatCurrency, formatDate } from '../../utils/format.js';
import { Badge, Button, DataTable, PageHeader, StatusBadge, Tabs } from '../../components/ui/index.js';
import { RecommendationReviewModal } from './RecommendationReviewModal.jsx';
import { CreatePoModal } from './CreatePoModal.jsx';
import { CreateInvoiceModal } from './CreateInvoiceModal.jsx';
import { InvoiceDetailModal } from './InvoiceDetailModal.jsx';
import { PurchaseOrderDetailModal } from './PurchaseOrderDetailModal.jsx';
import { RecordDeliveryModal } from './RecordDeliveryModal.jsx';

export function ProcurementPage() {
  useDocumentTitle('Procurement');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState('recommendations');
  const [selectedRec, setSelectedRec] = useState(null);
  const [selectedPo, setSelectedPo] = useState(null);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [deliveryModalOpen, setDeliveryModalOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [state, setState] = useState({
    recs: [],
    pos: [],
    invoices: [],
    deliveries: [],
    suppliers: [],
    warehouses: [],
    products: [],
  });

  const loadAll = useCallback(async () => {
    try {
      const [recRes, poRes, invRes, delRes, supRes, whRes, prodRes] = await Promise.all([
        procurementApi.listRecommendations(50),
        procurementApi.listPurchaseOrders(50),
        procurementApi.listInvoices(50),
        procurementApi.listDeliveries(50),
        suppliersApi.list({ limit: 100 }),
        warehousesApi.list(),
        productsApi.list({ limit: 100 }),
      ]);
      setState({
        recs: recRes.items || [],
        pos: poRes.items || [],
        invoices: invRes.items || [],
        deliveries: delRes.items || [],
        suppliers: supRes.items || [],
        warehouses: whRes.items || [],
        products: prodRes.items || [],
      });
    } catch (err) {
      toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleGenerateRecs() {
    setGenerating(true);
    try {
      const res = await procurementApi.generateRecommendations({});
      toast.success(`Generated ${res.generatedCount} rule-based recommendation(s)`);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGenerating(false);
    }
  }

  async function openRecDetail(id) {
    try {
      setSelectedRec(await procurementApi.getRecommendation(id));
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function openPoDetail(id) {
    try {
      const res = await procurementApi.getPurchaseOrder(id);
      setSelectedPo(res.purchaseOrder);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function openInvoiceDetail(id) {
    try {
      const res = await procurementApi.getInvoice(id);
      setSelectedInvoice(res.invoice);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handlePoStatus(id, status) {
    try {
      await procurementApi.updatePoStatus(id, status);
      toast.success(`PO marked ${status.replaceAll('_', ' ')}`);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleInvoiceApproval(id, approvalStatus) {
    try {
      await procurementApi.updateInvoiceApproval(id, approvalStatus);
      toast.success(`Invoice ${approvalStatus}`);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  }

  const openPosForDelivery = state.pos.filter((p) => ['confirmed', 'partially_received'].includes(p.status));

  function renderPoActions(po) {
    if (!can(PERMISSIONS.PROCUREMENT_WRITE)) return '—';
    const actions = [];
    if (po.status === 'draft') {
      actions.push(<Button key="send" size="sm" variant="secondary" onClick={() => handlePoStatus(po.id, 'sent')}>Mark Sent</Button>);
      actions.push(<Button key="confirm" size="sm" variant="subtle" onClick={() => handlePoStatus(po.id, 'confirmed')}>Confirm</Button>);
    } else if (po.status === 'sent') {
      actions.push(<Button key="confirm" size="sm" variant="subtle" onClick={() => handlePoStatus(po.id, 'confirmed')}>Confirm</Button>);
    }
    if (['draft', 'sent', 'confirmed', 'partially_received'].includes(po.status)) {
      actions.push(<Button key="cancel" size="sm" variant="danger" onClick={() => handlePoStatus(po.id, 'cancelled')}>Cancel</Button>);
    }
    return actions.length ? <div className="inline-flex flex-wrap justify-end gap-1.5">{actions}</div> : '—';
  }

  return (
    <div>
      <PageHeader
        title="Procurement & Approvals"
        subtitle="Human-in-the-loop purchase recommendations, POs, invoices, and delivery tracking."
        actions={
          <>
            {can(PERMISSIONS.RECOMMENDATIONS_GENERATE) && (
              <Button variant="secondary" loading={generating} onClick={handleGenerateRecs}>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Generate Recommendations
              </Button>
            )}
            {can(PERMISSIONS.PROCUREMENT_WRITE) && (
              <>
                <Button variant="secondary" onClick={() => setInvoiceModalOpen(true)}>Record Supplier Invoice</Button>
                <Button variant="secondary" onClick={() => setDeliveryModalOpen(true)}>Record Delivery</Button>
                <Button onClick={() => setPoModalOpen(true)}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  New PO
                </Button>
              </>
            )}
          </>
        }
      />

      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Procurement sections"
        tabs={[
          { id: 'recommendations', label: 'Recommendations', count: state.recs.length },
          { id: 'purchase-orders', label: 'Purchase Orders', count: state.pos.length },
          { id: 'invoices', label: 'Invoices', count: state.invoices.length },
          { id: 'deliveries', label: 'Deliveries', count: state.deliveries.length },
        ]}
      />

      {activeTab === 'recommendations' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <Badge tone="info">Rule-Based MERN</Badge>
            <span>Human approval is mandatory before any purchase order is created. OR-Tools optimization unlocks in the Python AI phase.</span>
          </div>
          <DataTable
            caption="Procurement recommendations awaiting review"
            columns={[
              {
                key: 'product',
                label: 'Product',
                render: (r) => (
                  <button type="button" onClick={() => openRecDetail(r.id)} className="text-left bg-transparent border-0 p-0 cursor-pointer hover:underline" style={{ color: 'var(--brand)' }}>
                    <span className="font-mono-data text-xs block">{r.product?.sku}</span>
                    <span className="text-sm font-medium">{r.product?.canonicalName}</span>
                  </button>
                ),
              },
              { key: 'warehouse', label: 'Warehouse', render: (r) => r.warehouse?.code || '—' },
              { key: 'supplier', label: 'Supplier', render: (r) => r.supplier?.name || '—' },
              { key: 'recommendedQuantity', label: 'Qty', align: 'right', render: (r) => <span className="tabular-nums font-semibold">{r.recommendedQuantity}</span> },
              { key: 'estimatedCostMinor', label: 'Est. Cost', align: 'right', render: (r) => <span className="font-mono-data text-xs">{formatCurrency(r.estimatedCostMinor, r.currency)}</span> },
              { key: 'source', label: 'Engine', render: (r) => <Badge tone="pending" showIcon={false}>{r.source === 'rule_based_mern' ? 'Rule-Based' : r.source}</Badge> },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'action', label: 'Review', align: 'right', render: (r) => <Button size="sm" variant="secondary" onClick={() => openRecDetail(r.id)}>Review</Button> },
            ]}
            rows={state.recs}
            emptyMessage="No procurement recommendations yet. Click Generate Recommendations to analyze stock vs reorder points."
          />
        </div>
      )}

      {activeTab === 'purchase-orders' && (
        <DataTable
          caption="Purchase orders"
          columns={[
            {
              key: 'orderNumber',
              label: 'PO Number',
              render: (r) => (
                <button
                  type="button"
                  onClick={() => openPoDetail(r.id)}
                  className="font-mono-data text-xs font-medium bg-transparent border-0 p-0 cursor-pointer hover:underline"
                  style={{ color: 'var(--brand)' }}
                >
                  {r.orderNumber}
                </button>
              ),
            },
            { key: 'supplier', label: 'Supplier', render: (r) => r.supplier?.name || '—' },
            { key: 'warehouse', label: 'Warehouse', render: (r) => r.warehouse?.code || '—' },
            { key: 'promisedDeliveryDate', label: 'Promised Date', render: (r) => formatDate(r.promisedDeliveryDate, organization?.timezone) },
            { key: 'total', label: 'Total', align: 'right', render: (r) => <span className="font-mono-data text-xs">{formatCurrency(r.totalAmountMinor, r.currency)}</span> },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'actions', label: 'Status Actions', align: 'right', render: renderPoActions },
          ]}
          rows={state.pos}
          emptyMessage="No purchase orders created yet."
        />
      )}

      {activeTab === 'invoices' && (
        <DataTable
          caption="Supplier invoices"
          columns={[
            {
              key: 'invoiceNumber',
              label: 'Invoice #',
              render: (r) => (
                <button
                  type="button"
                  onClick={() => openInvoiceDetail(r.id)}
                  className="font-mono-data text-xs font-medium bg-transparent border-0 p-0 cursor-pointer hover:underline"
                  style={{ color: 'var(--brand)' }}
                >
                  {r.invoiceNumber}
                </button>
              ),
            },
            { key: 'supplier', label: 'Supplier', render: (r) => r.supplier?.name || '—' },
            { key: 'invoiceDate', label: 'Date', render: (r) => formatDate(r.invoiceDate, organization?.timezone) },
            { key: 'total', label: 'Total', align: 'right', render: (r) => <span className="font-mono-data text-xs">{formatCurrency(r.totalAmountMinor, r.currency)}</span> },
            { key: 'approvalStatus', label: 'Approval', render: (r) => <StatusBadge status={r.approvalStatus} /> },
            {
              key: 'actions',
              label: 'Action',
              align: 'right',
              render: (r) =>
                can(PERMISSIONS.INVOICES_APPROVE) && ['pending_review', 'duplicate_flagged'].includes(r.approvalStatus) ? (
                  <div className="inline-flex gap-1.5">
                    <Button size="sm" variant="subtle" onClick={() => handleInvoiceApproval(r.id, 'approved')}>Approve</Button>
                    <Button size="sm" variant="danger" onClick={() => handleInvoiceApproval(r.id, 'rejected')}>Reject</Button>
                  </div>
                ) : '—',
            },
          ]}
          rows={state.invoices}
          emptyMessage="No invoices recorded yet."
        />
      )}

      {activeTab === 'deliveries' && (
        <DataTable
          caption="Recorded deliveries and timeliness"
          columns={[
            {
              key: 'po',
              label: 'PO #',
              render: (r) =>
                r.purchaseOrder?.id ? (
                  <button
                    type="button"
                    onClick={() => openPoDetail(r.purchaseOrder.id)}
                    className="font-mono-data text-xs font-medium bg-transparent border-0 p-0 cursor-pointer hover:underline"
                    style={{ color: 'var(--brand)' }}
                  >
                    {r.purchaseOrder.orderNumber}
                  </button>
                ) : (
                  <span className="font-mono-data text-xs">{r.purchaseOrder?.orderNumber || '—'}</span>
                ),
            },
            { key: 'supplier', label: 'Supplier', render: (r) => r.supplier?.name || '—' },
            { key: 'promised', label: 'Promised', render: (r) => formatDate(r.promisedDeliveryDate, organization?.timezone) },
            { key: 'actual', label: 'Actual', render: (r) => formatDate(r.actualDeliveryDate, organization?.timezone) },
            { key: 'delayDays', label: 'Delay', align: 'right', render: (r) => `${r.delayDays || 0}d` },
            { key: 'deliveryStatus', label: 'Status', render: (r) => <StatusBadge status={r.deliveryStatus} /> },
          ]}
          rows={state.deliveries}
          emptyMessage="No deliveries recorded yet."
        />
      )}

      <RecommendationReviewModal selected={selectedRec} suppliers={state.suppliers} onClose={() => setSelectedRec(null)} onUpdated={loadAll} />
      <PurchaseOrderDetailModal po={selectedPo} timezone={organization?.timezone} onClose={() => setSelectedPo(null)} />
      <InvoiceDetailModal
        invoice={selectedInvoice}
        timezone={organization?.timezone}
        canApprove={can(PERMISSIONS.INVOICES_APPROVE)}
        onApprove={handleInvoiceApproval}
        onClose={() => setSelectedInvoice(null)}
      />
      <CreatePoModal open={poModalOpen} onClose={() => setPoModalOpen(false)} suppliers={state.suppliers} warehouses={state.warehouses} products={state.products} onSuccess={loadAll} />
      <CreateInvoiceModal open={invoiceModalOpen} onClose={() => setInvoiceModalOpen(false)} suppliers={state.suppliers} products={state.products} purchaseOrders={state.pos} onSuccess={loadAll} />
      <RecordDeliveryModal open={deliveryModalOpen} onClose={() => setDeliveryModalOpen(false)} openPos={openPosForDelivery} products={state.products} onSuccess={loadAll} />
    </div>
  );
}
