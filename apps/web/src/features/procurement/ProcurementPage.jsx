import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Archive, History, Pencil, Plus, RotateCcw, Search, Sparkles } from 'lucide-react';
import { INVOICE_APPROVAL_STATUSES, PERMISSIONS, PO_STATUSES, QUOTATION_STATUSES } from '@supplysense/contracts';
import { procurementApi, productsApi, suppliersApi, warehousesApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatCurrency, formatDate, humanizeLabel } from '../../utils/format.js';
import {
  Badge,
  Button,
  Card,
  DataTable,
  Input,
  PageHeader,
  Select,
  StatusBadge,
  Tabs,
} from '../../components/ui/index.js';
import { RecommendationReviewModal } from './RecommendationReviewModal.jsx';
import { CreatePoModal } from './CreatePoModal.jsx';
import { CreateInvoiceModal } from './CreateInvoiceModal.jsx';
import { InvoiceDetailModal } from './InvoiceDetailModal.jsx';
import { PurchaseOrderDetailModal } from './PurchaseOrderDetailModal.jsx';
import { RecordDeliveryModal } from './RecordDeliveryModal.jsx';
import { DeliveryRevisionsModal } from './DeliveryRevisionsPanel.jsx';
import { QuotationDetailModal } from './QuotationDetailModal.jsx';

const EMPTY_PAG = { page: 1, limit: 10, total: 0, totalPages: 1, hasNextPage: false, hasPreviousPage: false };

export function ProcurementPage() {
  useDocumentTitle('Procurement');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const validTabs = ['recommendations', 'purchase-orders', 'quotations', 'invoices', 'deliveries'];
  const requestedTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState(
    validTabs.includes(requestedTab) ? requestedTab : 'recommendations',
  );
  const reqRefs = useRef({ recs: 0, pos: 0, quotations: 0, invoices: 0, deliveries: 0 });

  useEffect(() => {
    if (requestedTab && validTabs.includes(requestedTab)) {
      setActiveTab(requestedTab);
    }
  }, [requestedTab]);

  const [selectedRec, setSelectedRec] = useState(null);
  const [selectedPo, setSelectedPo] = useState(null);
  const [selectedQuotation, setSelectedQuotation] = useState(null);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [selectedHistoryDelivery, setSelectedHistoryDelivery] = useState(null);
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [deliveryModal, setDeliveryModal] = useState({ open: false, initialPoId: '', editingDeliveryId: null });
  const [generating, setGenerating] = useState(false);

  // Catalog dropdown options (kept independent of table pagination)
  const [refs, setRefs] = useState({ suppliers: [], warehouses: [], products: [], openPos: [], allPos: [] });

  // Server-side query states for each tab
  const [recQuery, setRecQuery] = useState({ page: 1, limit: 10, search: '', sortBy: 'createdAt', sortOrder: 'desc' });
  const [poQuery, setPoQuery] = useState({
    page: 1,
    limit: 10,
    search: '',
    status: '',
    includeArchived: false,
    sortBy: 'orderDate',
    sortOrder: 'desc',
  });
  const [qtQuery, setQtQuery] = useState({ page: 1, limit: 10, search: '', status: '', sortBy: 'quotationDate', sortOrder: 'desc' });
  const [invQuery, setInvQuery] = useState({ page: 1, limit: 10, search: '', approvalStatus: '', sortBy: 'invoiceDate', sortOrder: 'desc' });
  const [delQuery, setDelQuery] = useState({ page: 1, limit: 10, search: '', deliveryStatus: '', sortBy: 'actualDeliveryDate', sortOrder: 'desc' });

  const debouncedRecSearch = useDebounce(recQuery.search, 250);
  const debouncedPoSearch = useDebounce(poQuery.search, 250);
  const debouncedQtSearch = useDebounce(qtQuery.search, 250);
  const debouncedInvSearch = useDebounce(invQuery.search, 250);
  const debouncedDelSearch = useDebounce(delQuery.search, 250);

  const [tables, setTables] = useState({
    recs: { items: [], pagination: EMPTY_PAG },
    pos: { items: [], pagination: EMPTY_PAG },
    quotations: { items: [], pagination: EMPTY_PAG },
    invoices: { items: [], pagination: EMPTY_PAG },
    deliveries: { items: [], pagination: EMPTY_PAG },
  });

  const loadRefs = useCallback(async () => {
    try {
      const [supRes, whRes, prodRes, openPoRes, allPoRes] = await Promise.all([
        suppliersApi.list({ limit: 100 }),
        warehousesApi.list(),
        productsApi.list({ limit: 100 }),
        procurementApi.listPurchaseOrders({ status: 'confirmed,partially_received', limit: 100 }),
        procurementApi.listPurchaseOrders({ limit: 100 }),
      ]);
      setRefs({
        suppliers: supRes.items || [],
        warehouses: whRes.items || [],
        products: prodRes.items || [],
        openPos: openPoRes.items || [],
        allPos: allPoRes.items || [],
      });
    } catch (err) {
      toast.error(err.message);
    }
  }, [toast]);

  const loadRecs = useCallback(async () => {
    const reqId = ++reqRefs.current.recs;
    try {
      const res = await procurementApi.listRecommendations({
        page: recQuery.page,
        limit: recQuery.limit,
        sortBy: recQuery.sortBy,
        sortOrder: recQuery.sortOrder,
        ...(debouncedRecSearch ? { search: debouncedRecSearch } : {}),
      });
      if (reqId !== reqRefs.current.recs) return;
      setTables((prev) => ({ ...prev, recs: { items: res.items || [], pagination: res.pagination || EMPTY_PAG } }));
    } catch (err) {
      if (reqId !== reqRefs.current.recs) return;
      toast.error(err.message);
    }
  }, [recQuery.page, recQuery.limit, recQuery.sortBy, recQuery.sortOrder, debouncedRecSearch, toast]);

  const loadPos = useCallback(async () => {
    const reqId = ++reqRefs.current.pos;
    try {
      const res = await procurementApi.listPurchaseOrders({
        page: poQuery.page,
        limit: poQuery.limit,
        sortBy: poQuery.sortBy,
        sortOrder: poQuery.sortOrder,
        ...(debouncedPoSearch ? { search: debouncedPoSearch } : {}),
        ...(poQuery.status ? { status: poQuery.status } : {}),
        ...(poQuery.includeArchived ? { includeArchived: 'true' } : {}),
      });
      if (reqId !== reqRefs.current.pos) return;
      setTables((prev) => ({ ...prev, pos: { items: res.items || [], pagination: res.pagination || EMPTY_PAG } }));
    } catch (err) {
      if (reqId !== reqRefs.current.pos) return;
      toast.error(err.message);
    }
  }, [poQuery.page, poQuery.limit, poQuery.sortBy, poQuery.sortOrder, poQuery.status, poQuery.includeArchived, debouncedPoSearch, toast]);

  const loadQuotations = useCallback(async () => {
    const reqId = ++reqRefs.current.quotations;
    try {
      const res = await procurementApi.listQuotations({
        page: qtQuery.page,
        limit: qtQuery.limit,
        sortBy: qtQuery.sortBy,
        sortOrder: qtQuery.sortOrder,
        ...(debouncedQtSearch ? { search: debouncedQtSearch } : {}),
        ...(qtQuery.status ? { status: qtQuery.status } : {}),
      });
      if (reqId !== reqRefs.current.quotations) return;
      setTables((prev) => ({ ...prev, quotations: { items: res.items || [], pagination: res.pagination || EMPTY_PAG } }));
    } catch (err) {
      if (reqId !== reqRefs.current.quotations) return;
      toast.error(err.message);
    }
  }, [qtQuery.page, qtQuery.limit, qtQuery.sortBy, qtQuery.sortOrder, qtQuery.status, debouncedQtSearch, toast]);

  const loadInvoices = useCallback(async () => {
    const reqId = ++reqRefs.current.invoices;
    try {
      const res = await procurementApi.listInvoices({
        page: invQuery.page,
        limit: invQuery.limit,
        sortBy: invQuery.sortBy,
        sortOrder: invQuery.sortOrder,
        ...(debouncedInvSearch ? { search: debouncedInvSearch } : {}),
        ...(invQuery.approvalStatus ? { approvalStatus: invQuery.approvalStatus } : {}),
      });
      if (reqId !== reqRefs.current.invoices) return;
      setTables((prev) => ({ ...prev, invoices: { items: res.items || [], pagination: res.pagination || EMPTY_PAG } }));
    } catch (err) {
      if (reqId !== reqRefs.current.invoices) return;
      toast.error(err.message);
    }
  }, [invQuery.page, invQuery.limit, invQuery.sortBy, invQuery.sortOrder, invQuery.approvalStatus, debouncedInvSearch, toast]);

  const loadDeliveries = useCallback(async () => {
    const reqId = ++reqRefs.current.deliveries;
    try {
      const res = await procurementApi.listDeliveries({
        page: delQuery.page,
        limit: delQuery.limit,
        sortBy: delQuery.sortBy,
        sortOrder: delQuery.sortOrder,
        ...(debouncedDelSearch ? { search: debouncedDelSearch } : {}),
        ...(delQuery.deliveryStatus ? { deliveryStatus: delQuery.deliveryStatus } : {}),
      });
      if (reqId !== reqRefs.current.deliveries) return;
      setTables((prev) => ({ ...prev, deliveries: { items: res.items || [], pagination: res.pagination || EMPTY_PAG } }));
    } catch (err) {
      if (reqId !== reqRefs.current.deliveries) return;
      toast.error(err.message);
    }
  }, [delQuery.page, delQuery.limit, delQuery.sortBy, delQuery.sortOrder, delQuery.deliveryStatus, debouncedDelSearch, toast]);

  useEffect(() => { loadRefs(); }, [loadRefs]);
  useEffect(() => { loadRecs(); }, [loadRecs]);
  useEffect(() => { loadPos(); }, [loadPos]);
  useEffect(() => { loadQuotations(); }, [loadQuotations]);
  useEffect(() => { loadInvoices(); }, [loadInvoices]);
  useEffect(() => { loadDeliveries(); }, [loadDeliveries]);

  const loadAll = useCallback(async () => {
    await Promise.all([loadRefs(), loadRecs(), loadPos(), loadQuotations(), loadInvoices(), loadDeliveries()]);
  }, [loadRefs, loadRecs, loadPos, loadQuotations, loadInvoices, loadDeliveries]);

  async function handleGenerateRecs() {
    setGenerating(true);
    try {
      const res = await procurementApi.generateRecommendations({});
      toast.success(`Generated ${res.generatedCount} rule-based recommendation(s)`);
      loadRecs();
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

  async function openQuotationDetail(id) {
    try {
      const res = await procurementApi.getQuotation(id);
      setSelectedQuotation(res.quotation);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handlePoStatus(id, status) {
    try {
      await procurementApi.updatePoStatus(id, status);
      toast.success(`PO marked ${status.replaceAll('_', ' ')}`);
      await Promise.all([loadPos(), loadRefs()]);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleArchivePo(id) {
    try {
      await procurementApi.archivePurchaseOrder(id);
      toast.success('Purchase order archived');
      await Promise.all([loadPos(), loadRefs()]);
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    }
  }

  async function handleRestorePo(id) {
    try {
      await procurementApi.restorePurchaseOrder(id);
      toast.success('Purchase order restored');
      await Promise.all([loadPos(), loadRefs()]);
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    }
  }

  async function handleInvoiceApproval(id, approvalStatus) {
    try {
      await procurementApi.updateInvoiceApproval(id, approvalStatus);
      toast.success(`Invoice ${approvalStatus}`);
      loadInvoices();
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    }
  }

  function openNewDelivery(initialPoId = '') {
    setDeliveryModal({ open: true, initialPoId, editingDeliveryId: null });
  }

  function openEditDelivery(deliveryId) {
    setDeliveryModal({ open: true, initialPoId: '', editingDeliveryId: deliveryId });
  }

  function renderPoActions(po) {
    if (!can(PERMISSIONS.PROCUREMENT_WRITE)) return '—';
    const actions = [];
    if (po.isArchived) {
      actions.push(
        <Button key="restore" size="sm" variant="secondary" onClick={() => handleRestorePo(po.id)}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Restore
        </Button>,
      );
    } else {
      if (po.status === 'draft') {
        actions.push(<Button key="send" size="sm" variant="secondary" onClick={() => handlePoStatus(po.id, 'sent')}>Mark Sent</Button>);
        actions.push(<Button key="confirm" size="sm" variant="subtle" onClick={() => handlePoStatus(po.id, 'confirmed')}>Confirm</Button>);
      } else if (po.status === 'sent') {
        actions.push(<Button key="confirm" size="sm" variant="subtle" onClick={() => handlePoStatus(po.id, 'confirmed')}>Confirm</Button>);
      }
      if (['draft', 'sent', 'confirmed', 'partially_received'].includes(po.status)) {
        actions.push(<Button key="cancel" size="sm" variant="danger" onClick={() => handlePoStatus(po.id, 'cancelled')}>Cancel</Button>);
      }
      if (po.status === 'received') {
        actions.push(
          <Button key="archive" size="sm" variant="secondary" onClick={() => handleArchivePo(po.id)} aria-label={`Archive ${po.orderNumber}`}>
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            Archive
          </Button>,
        );
      }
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
                <Button variant="secondary" onClick={() => openNewDelivery('')}>Record Delivery</Button>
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
          { id: 'recommendations', label: 'Recommendations', count: tables.recs.pagination.total },
          { id: 'purchase-orders', label: 'Purchase Orders', count: tables.pos.pagination.total },
          { id: 'quotations', label: 'Quotations', count: tables.quotations.pagination.total },
          { id: 'invoices', label: 'Invoices', count: tables.invoices.pagination.total },
          { id: 'deliveries', label: 'Deliveries', count: tables.deliveries.pagination.total },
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
            serverMode
            searchPlaceholder="Search SKU, product, supplier, or rationale..."
            searchValue={recQuery.search}
            onSearchChange={(val) => setRecQuery((p) => ({ ...p, search: val, page: 1 }))}
            sortBy={recQuery.sortBy}
            sortOrder={recQuery.sortOrder}
            onSortChange={(sortBy, sortOrder) => setRecQuery((p) => ({ ...p, sortBy, sortOrder, page: 1 }))}
            pagination={tables.recs.pagination}
            onPageChange={(page) => setRecQuery((p) => ({ ...p, page }))}
            onPageSizeChange={(limit) => setRecQuery((p) => ({ ...p, limit, page: 1 }))}
            columns={[
              {
                key: 'product',
                label: 'Product',
                sortable: false,
                render: (r) => (
                  <button type="button" onClick={() => openRecDetail(r.id)} className="text-left bg-transparent border-0 p-0 cursor-pointer hover:underline" style={{ color: 'var(--brand)' }}>
                    <span className="font-mono-data text-xs block">{r.product?.sku}</span>
                    <span className="text-sm font-medium">{r.product?.canonicalName}</span>
                  </button>
                ),
              },
              { key: 'warehouse', label: 'Warehouse', sortable: false, render: (r) => r.warehouse?.code || '—' },
              { key: 'supplier', label: 'Supplier', sortable: false, render: (r) => r.supplier?.name || '—' },
              { key: 'recommendedQuantity', label: 'Qty', align: 'right', render: (r) => <span className="tabular-nums font-semibold">{r.recommendedQuantity}</span> },
              { key: 'estimatedCostMinor', label: 'Est. Cost', align: 'right', render: (r) => <span className="font-mono-data text-xs">{formatCurrency(r.estimatedCostMinor, r.currency)}</span> },
              { key: 'source', label: 'Engine', render: (r) => <Badge tone="pending" showIcon={false}>{r.source === 'rule_based_mern' ? 'Rule-Based' : r.source}</Badge> },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'action', label: 'Review', align: 'right', sortable: false, render: (r) => <Button size="sm" variant="secondary" onClick={() => openRecDetail(r.id)}>Review</Button> },
            ]}
            rows={tables.recs.items}
            emptyMessage="No procurement recommendations yet. Click Generate Recommendations to analyze stock vs reorder points."
          />
        </div>
      )}

      {activeTab === 'purchase-orders' && (
        <div className="space-y-3">
          <search>
            <Card className="p-3.5 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
              <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
                <div className="relative flex-1 max-w-md">
                  <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                  <Input
                    aria-label="Search purchase orders"
                    placeholder="Search PO #, supplier, warehouse, or notes..."
                    value={poQuery.search}
                    onChange={(e) => setPoQuery((p) => ({ ...p, search: e.target.value, page: 1 }))}
                    className="pl-9"
                  />
                </div>
                <Select
                  aria-label="Filter purchase orders by status"
                  value={poQuery.status}
                  onChange={(e) => setPoQuery((p) => ({ ...p, status: e.target.value, page: 1 }))}
                  className="sm:w-48"
                >
                  <option value="">All statuses</option>
                  {PO_STATUSES.map((st) => <option key={st} value={st}>{humanizeLabel(st)}</option>)}
                </Select>
              </div>
              <label className="inline-flex items-center gap-2 text-xs cursor-pointer whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={poQuery.includeArchived}
                  onChange={(e) => setPoQuery((p) => ({ ...p, includeArchived: e.target.checked, page: 1 }))}
                />
                Show archived POs
              </label>
            </Card>
          </search>

          <DataTable
            caption="Purchase orders"
            serverMode
            searchable={false}
            sortBy={poQuery.sortBy}
            sortOrder={poQuery.sortOrder}
            onSortChange={(sortBy, sortOrder) => setPoQuery((p) => ({ ...p, sortBy, sortOrder, page: 1 }))}
            pagination={tables.pos.pagination}
            onPageChange={(page) => setPoQuery((p) => ({ ...p, page }))}
            onPageSizeChange={(limit) => setPoQuery((p) => ({ ...p, limit, page: 1 }))}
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
              { key: 'supplier', label: 'Supplier', sortable: false, render: (r) => r.supplier?.name || '—' },
              { key: 'warehouse', label: 'Warehouse', sortable: false, render: (r) => r.warehouse?.code || '—' },
              { key: 'promisedDeliveryDate', label: 'Promised Date', render: (r) => formatDate(r.promisedDeliveryDate, organization?.timezone) },
              {
                key: 'delivered',
                label: 'Delivered',
                align: 'right',
                sortable: false,
                render: (r) => (
                  <span className="font-mono-data text-xs tabular-nums whitespace-nowrap">
                    {r.deliverySummary?.receivedQuantity ?? 0} / {r.deliverySummary?.orderedQuantity ?? 0}
                  </span>
                ),
              },
              { key: 'totalAmountMinor', label: 'Total', align: 'right', render: (r) => <span className="font-mono-data text-xs">{formatCurrency(r.totalAmountMinor, r.currency)}</span> },
              {
                key: 'status',
                label: 'Status',
                render: (r) => (
                  <div className="inline-flex items-center gap-1.5 flex-wrap">
                    <StatusBadge status={r.status} />
                    {r.isArchived && <Badge tone="pending">Archived</Badge>}
                  </div>
                ),
              },
              { key: 'actions', label: 'Status Actions', align: 'right', sortable: false, render: renderPoActions },
            ]}
            rows={tables.pos.items}
            emptyMessage="No purchase orders found."
          />
        </div>
      )}

      {activeTab === 'quotations' && (
        <DataTable
          caption="Supplier quotations"
          serverMode
          searchPlaceholder="Search quote #, supplier, or notes..."
          searchValue={qtQuery.search}
          onSearchChange={(val) => setQtQuery((p) => ({ ...p, search: val, page: 1 }))}
          sortBy={qtQuery.sortBy}
          sortOrder={qtQuery.sortOrder}
          onSortChange={(sortBy, sortOrder) => setQtQuery((p) => ({ ...p, sortBy, sortOrder, page: 1 }))}
          pagination={tables.quotations.pagination}
          onPageChange={(page) => setQtQuery((p) => ({ ...p, page }))}
          onPageSizeChange={(limit) => setQtQuery((p) => ({ ...p, limit, page: 1 }))}
          toolbarExtra={
            <Select
              aria-label="Filter quotations by status"
              value={qtQuery.status}
              onChange={(e) => setQtQuery((p) => ({ ...p, status: e.target.value, page: 1 }))}
              className="min-h-[34px] py-1 text-xs sm:w-40"
            >
              <option value="">All statuses</option>
              {QUOTATION_STATUSES.map((st) => <option key={st} value={st}>{humanizeLabel(st)}</option>)}
            </Select>
          }
          columns={[
            {
              key: 'quotationNumber',
              label: 'Quote #',
              render: (r) => (
                <button
                  type="button"
                  onClick={() => openQuotationDetail(r.id)}
                  className="font-mono-data text-xs font-medium bg-transparent border-0 p-0 cursor-pointer hover:underline"
                  style={{ color: 'var(--brand)' }}
                >
                  {r.quotationNumber}
                </button>
              ),
            },
            { key: 'supplier', label: 'Supplier', sortable: false, render: (r) => r.supplier?.name || '—' },
            { key: 'quotationDate', label: 'Quote Date', render: (r) => formatDate(r.quotationDate, organization?.timezone) },
            { key: 'validUntil', label: 'Valid Until', render: (r) => (r.validUntil ? formatDate(r.validUntil, organization?.timezone) : 'Open') },
            { key: 'totalAmountMinor', label: 'Total', align: 'right', render: (r) => <span className="font-mono-data text-xs">{formatCurrency(r.totalAmountMinor, r.currency)}</span> },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            {
              key: 'actions',
              label: 'Action',
              align: 'right',
              sortable: false,
              render: (r) => (
                <Button size="sm" variant="secondary" onClick={() => openQuotationDetail(r.id)}>
                  View
                </Button>
              ),
            },
          ]}
          rows={tables.quotations.items}
          emptyMessage="No quotations recorded yet. Upload and approve a quotation under Documents."
        />
      )}

      {activeTab === 'invoices' && (
        <DataTable
          caption="Supplier invoices"
          serverMode
          searchPlaceholder="Search invoice #, supplier, PO #, or tax ID..."
          searchValue={invQuery.search}
          onSearchChange={(val) => setInvQuery((p) => ({ ...p, search: val, page: 1 }))}
          sortBy={invQuery.sortBy}
          sortOrder={invQuery.sortOrder}
          onSortChange={(sortBy, sortOrder) => setInvQuery((p) => ({ ...p, sortBy, sortOrder, page: 1 }))}
          pagination={tables.invoices.pagination}
          onPageChange={(page) => setInvQuery((p) => ({ ...p, page }))}
          onPageSizeChange={(limit) => setInvQuery((p) => ({ ...p, limit, page: 1 }))}
          toolbarExtra={
            <Select
              aria-label="Filter invoices by approval status"
              value={invQuery.approvalStatus}
              onChange={(e) => setInvQuery((p) => ({ ...p, approvalStatus: e.target.value, page: 1 }))}
              className="min-h-[34px] py-1 text-xs sm:w-44"
            >
              <option value="">All approvals</option>
              {INVOICE_APPROVAL_STATUSES.map((st) => <option key={st} value={st}>{humanizeLabel(st)}</option>)}
            </Select>
          }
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
            { key: 'supplier', label: 'Supplier', sortable: false, render: (r) => r.supplier?.name || '—' },
            {
              key: 'po',
              label: 'PO #',
              sortable: false,
              render: (r) =>
                r.purchaseOrder?.id ? (
                  <button
                    type="button"
                    onClick={() => openPoDetail(r.purchaseOrder.id)}
                    className="font-mono-data text-xs bg-transparent border-0 p-0 cursor-pointer hover:underline"
                    style={{ color: 'var(--brand)' }}
                  >
                    {r.purchaseOrder.orderNumber}
                  </button>
                ) : '—',
            },
            { key: 'invoiceDate', label: 'Date', render: (r) => formatDate(r.invoiceDate, organization?.timezone) },
            { key: 'totalAmountMinor', label: 'Total', align: 'right', render: (r) => <span className="font-mono-data text-xs">{formatCurrency(r.totalAmountMinor, r.currency)}</span> },
            {
              key: 'poVariance',
              label: 'PO Check',
              sortable: false,
              render: (r) => {
                const v = r.poVarianceSummary;
                if (!v) return <span className="text-xs" style={{ color: 'var(--text-muted)' }}>No PO</span>;
                if (v.overallStatus === 'matched') return <Badge tone="success" showIcon={false}>Matched</Badge>;
                if (v.currencyMismatch) return <Badge tone="danger" showIcon={false}>Currency Diff</Badge>;
                return <Badge tone="warning" showIcon={false}>{v.varianceCount || 1} Diff(s)</Badge>;
              },
            },
            { key: 'approvalStatus', label: 'Approval', render: (r) => <StatusBadge status={r.approvalStatus} /> },
            {
              key: 'actions',
              label: 'Action',
              align: 'right',
              sortable: false,
              render: (r) =>
                can(PERMISSIONS.INVOICES_APPROVE) && ['pending_review', 'duplicate_flagged'].includes(r.approvalStatus) ? (
                  <div className="inline-flex gap-1.5">
                    <Button size="sm" variant="subtle" onClick={() => handleInvoiceApproval(r.id, 'approved')}>Approve</Button>
                    <Button size="sm" variant="danger" onClick={() => handleInvoiceApproval(r.id, 'rejected')}>Reject</Button>
                  </div>
                ) : '—',
            },
          ]}
          rows={tables.invoices.items}
          emptyMessage="No invoices recorded yet."
        />
      )}

      {activeTab === 'deliveries' && (
        <DataTable
          caption="Recorded deliveries and timeliness"
          serverMode
          searchPlaceholder="Search PO #, supplier, status, or notes..."
          searchValue={delQuery.search}
          onSearchChange={(val) => setDelQuery((p) => ({ ...p, search: val, page: 1 }))}
          sortBy={delQuery.sortBy}
          sortOrder={delQuery.sortOrder}
          onSortChange={(sortBy, sortOrder) => setDelQuery((p) => ({ ...p, sortBy, sortOrder, page: 1 }))}
          pagination={tables.deliveries.pagination}
          onPageChange={(page) => setDelQuery((p) => ({ ...p, page }))}
          onPageSizeChange={(limit) => setDelQuery((p) => ({ ...p, limit, page: 1 }))}
          toolbarExtra={
            <Select
              aria-label="Filter deliveries by status"
              value={delQuery.deliveryStatus}
              onChange={(e) => setDelQuery((p) => ({ ...p, deliveryStatus: e.target.value, page: 1 }))}
              className="min-h-[34px] py-1 text-xs sm:w-40"
            >
              <option value="">All statuses</option>
              <option value="on_time">On Time</option>
              <option value="late">Late</option>
              <option value="partial">Partial</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          }
          columns={[
            {
              key: 'po',
              label: 'PO #',
              sortable: false,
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
            { key: 'supplier', label: 'Supplier', sortable: false, render: (r) => r.supplier?.name || '—' },
            {
              key: 'qtyProgress',
              label: 'Delivered',
              align: 'right',
              sortable: false,
              render: (r) => (
                <span className="font-mono-data text-xs tabular-nums whitespace-nowrap">
                  {r.deliveredTotal ?? 0} / {r.orderedTotal ?? 0}
                </span>
              ),
            },
            { key: 'promisedDeliveryDate', label: 'Promised', render: (r) => formatDate(r.promisedDeliveryDate, organization?.timezone) },
            { key: 'actualDeliveryDate', label: 'Actual', render: (r) => formatDate(r.actualDeliveryDate, organization?.timezone) },
            { key: 'delayDays', label: 'Delay', align: 'right', render: (r) => `${r.delayDays || 0}d` },
            {
              key: 'revision',
              label: 'Revisions',
              align: 'center',
              sortable: false,
              render: (r) => (
                <Badge tone={r.revisionHistory?.length > 1 ? 'info' : 'pending'} showIcon={false}>
                  Rev {r.revision || 1}
                </Badge>
              ),
            },
            { key: 'deliveryStatus', label: 'Status', render: (r) => <StatusBadge status={r.deliveryStatus} /> },
            {
              key: 'actions',
              label: 'Actions',
              align: 'right',
              sortable: false,
              render: (r) => (
                <div className="inline-flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedHistoryDelivery(r)}
                    aria-label={`View delivery revisions for ${r.purchaseOrder?.orderNumber || 'delivery'}`}
                  >
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    History
                  </Button>
                  {can(PERMISSIONS.PROCUREMENT_WRITE) && r.deliveryStatus === 'partial' && !r.purchaseOrder?.isArchived && (
                    <Button size="sm" variant="secondary" onClick={() => openEditDelivery(r.id)}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
          rows={tables.deliveries.items}
          emptyMessage="No deliveries recorded yet."
        />
      )}

      <RecommendationReviewModal selected={selectedRec} suppliers={refs.suppliers} onClose={() => setSelectedRec(null)} onUpdated={loadAll} />
      <PurchaseOrderDetailModal
        po={selectedPo}
        organization={organization}
        timezone={organization?.timezone}
        canWrite={can(PERMISSIONS.PROCUREMENT_WRITE)}
        onReceiveDelivery={(po) => {
          if (po.status === 'partially_received' && po.delivery?.id) {
            openEditDelivery(po.delivery.id);
          } else {
            openNewDelivery(po.id);
          }
        }}
        onArchive={handleArchivePo}
        onRestore={handleRestorePo}
        onClose={() => setSelectedPo(null)}
      />
      <QuotationDetailModal
        quotation={selectedQuotation}
        warehouses={refs.warehouses}
        timezone={organization?.timezone}
        canWrite={can(PERMISSIONS.PROCUREMENT_WRITE)}
        onConverted={loadAll}
        onClose={() => setSelectedQuotation(null)}
      />
      <DeliveryRevisionsModal
        delivery={selectedHistoryDelivery}
        timezone={organization?.timezone}
        onClose={() => setSelectedHistoryDelivery(null)}
      />
      <InvoiceDetailModal
        invoice={selectedInvoice}
        timezone={organization?.timezone}
        canApprove={can(PERMISSIONS.INVOICES_APPROVE)}
        onApprove={handleInvoiceApproval}
        onClose={() => setSelectedInvoice(null)}
      />
      <CreatePoModal open={poModalOpen} onClose={() => setPoModalOpen(false)} suppliers={refs.suppliers} warehouses={refs.warehouses} products={refs.products} onSuccess={loadAll} />
      <CreateInvoiceModal open={invoiceModalOpen} onClose={() => setInvoiceModalOpen(false)} suppliers={refs.suppliers} products={refs.products} purchaseOrders={refs.allPos} onSuccess={loadAll} />
      <RecordDeliveryModal
        open={deliveryModal.open}
        onClose={() => setDeliveryModal({ open: false, initialPoId: '', editingDeliveryId: null })}
        openPos={refs.openPos}
        initialPoId={deliveryModal.initialPoId}
        editingDeliveryId={deliveryModal.editingDeliveryId}
        onSuccess={loadAll}
      />
    </div>
  );
}
