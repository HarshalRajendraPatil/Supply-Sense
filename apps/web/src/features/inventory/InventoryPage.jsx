import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Search, SlidersHorizontal, Sparkles, Upload } from 'lucide-react';
import { PERMISSIONS } from '@supplysense/contracts';
import { inventoryApi, procurementApi, productsApi, warehousesApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatCurrency, formatDate, formatDateTime, humanizeLabel } from '../../utils/format.js';
import { Badge, Button, Card, DataTable, Input, PageHeader, Select, StatusBadge, Tabs } from '../../components/ui/index.js';
import { RecordMovementModal } from './RecordMovementModal.jsx';
import { ImportDataModal } from './ImportDataModal.jsx';
import { EditThresholdsModal } from './EditThresholdsModal.jsx';
import { RecordSalesModal } from './RecordSalesModal.jsx';

const EMPTY_PAG = { page: 1, limit: 10, total: 0, totalPages: 1, hasNextPage: false, hasPreviousPage: false };

export function InventoryPage() {
  useDocumentTitle('Inventory');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const skuFromUrl = searchParams.get('sku') || '';
  const [activeTab, setActiveTab] = useState('balances');
  const [search, setSearch] = useState(skuFromUrl);
  const debouncedSearch = useDebounce(search, 250);
  useEffect(() => {
    if (skuFromUrl) {
      setSearch(skuFromUrl);
      setActiveTab('balances');
    }
  }, [skuFromUrl]);
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [movementModalOpen, setMovementModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [salesModalOpen, setSalesModalOpen] = useState(false);
  const [editingBalance, setEditingBalance] = useState(null);
  const [loading, setLoading] = useState(true);

  const [mvQuery, setMvQuery] = useState({ page: 1, limit: 10, search: '', sortBy: 'occurredAt', sortOrder: 'desc' });
  const [salesQuery, setSalesQuery] = useState({ page: 1, limit: 10, search: '', sortBy: 'date', sortOrder: 'desc' });
  const debouncedMvSearch = useDebounce(mvQuery.search, 250);
  const debouncedSalesSearch = useDebounce(salesQuery.search, 250);

  const [state, setState] = useState({
    balances: [],
    alerts: [],
    movements: [],
    movementsPagination: EMPTY_PAG,
    sales: [],
    salesPagination: EMPTY_PAG,
    products: [],
    warehouses: [],
  });

  const reqRefs = useRef({ bal: 0, mv: 0, sales: 0 });
  const loadStatic = useCallback(async () => {
    const reqId = ++reqRefs.current.bal;
    setLoading(true);
    try {
      const params = {};
      if (warehouseFilter) params.warehouseId = warehouseFilter;
      if (debouncedSearch) params.search = debouncedSearch;
      const [balRes, alertRes, prodRes, whRes] = await Promise.all([
        inventoryApi.listBalances(params),
        inventoryApi.listAlerts(),
        productsApi.list({ limit: 100 }),
        warehousesApi.list(),
      ]);
      if (reqId !== reqRefs.current.bal) return;
      setState((prev) => ({
        ...prev,
        balances: balRes.items || [],
        alerts: alertRes.items || [],
        products: prodRes.items || [],
        warehouses: whRes.items || [],
      }));
    } catch (err) {
      if (reqId !== reqRefs.current.bal) return;
      toast.error(err.message);
    } finally {
      if (reqId === reqRefs.current.bal) setLoading(false);
    }
  }, [debouncedSearch, warehouseFilter, toast]);

  const loadMovements = useCallback(async () => {
    const reqId = ++reqRefs.current.mv;
    try {
      const res = await inventoryApi.listMovements({
        page: mvQuery.page,
        limit: mvQuery.limit,
        sortBy: mvQuery.sortBy,
        sortOrder: mvQuery.sortOrder,
        ...(debouncedMvSearch ? { search: debouncedMvSearch } : {}),
      });
      if (reqId !== reqRefs.current.mv) return;
      setState((prev) => ({
        ...prev,
        movements: res.items || [],
        movementsPagination: res.pagination || EMPTY_PAG,
      }));
    } catch (err) {
      if (reqId !== reqRefs.current.mv) return;
      toast.error(err.message);
    }
  }, [mvQuery.page, mvQuery.limit, mvQuery.sortBy, mvQuery.sortOrder, debouncedMvSearch, toast]);

  const loadSales = useCallback(async () => {
    const reqId = ++reqRefs.current.sales;
    try {
      const res = await inventoryApi.listSales({
        page: salesQuery.page,
        limit: salesQuery.limit,
        sortBy: salesQuery.sortBy,
        sortOrder: salesQuery.sortOrder,
        ...(debouncedSalesSearch ? { search: debouncedSalesSearch } : {}),
      });
      if (reqId !== reqRefs.current.sales) return;
      setState((prev) => ({
        ...prev,
        sales: res.items || [],
        salesPagination: res.pagination || EMPTY_PAG,
      }));
    } catch (err) {
      if (reqId !== reqRefs.current.sales) return;
      toast.error(err.message);
    }
  }, [salesQuery.page, salesQuery.limit, salesQuery.sortBy, salesQuery.sortOrder, debouncedSalesSearch, toast]);

  useEffect(() => { loadStatic(); }, [loadStatic]);
  useEffect(() => { loadMovements(); }, [loadMovements]);
  useEffect(() => { loadSales(); }, [loadSales]);

  const loadAll = useCallback(async () => {
    await Promise.all([loadStatic(), loadMovements(), loadSales()]);
  }, [loadStatic, loadMovements, loadSales]);

  async function handleGenerateRecs() {
    try {
      const res = await procurementApi.generateRecommendations({});
      toast.success(`Generated ${res.generatedCount} rule-based reorder recommendation(s)`);
    } catch (err) {
      toast.error(err.message);
    }
  }

  const currency = organization?.defaultCurrency || 'INR';
  const balanceColumns = [
    {
      key: 'sku',
      label: 'SKU / Product',
      sortValue: (r) => `${r.product?.sku || ''} ${r.product?.canonicalName || ''}`,
      render: (r) => (
        <div>
          <span className="font-mono-data text-xs font-medium block" style={{ color: 'var(--brand)' }}>{r.product?.sku}</span>
          <span className="text-sm">{r.product?.canonicalName}</span>
        </div>
      ),
    },
    { key: 'warehouse', label: 'Warehouse', sortValue: (r) => r.warehouse?.name || '', render: (r) => r.warehouse?.name || '—' },
    { key: 'onHandQuantity', label: 'On-Hand', align: 'right', render: (r) => <span className="tabular-nums">{r.onHandQuantity}</span> },
    { key: 'reservedQuantity', label: 'Reserved', align: 'right', render: (r) => <span className="tabular-nums">{r.reservedQuantity}</span> },
    { key: 'incomingQuantity', label: 'Incoming', align: 'right', render: (r) => <span className="tabular-nums">{r.incomingQuantity}</span> },
    { key: 'inventoryPosition', label: 'Position', align: 'right', render: (r) => <span className="tabular-nums font-semibold">{r.inventoryPosition}</span> },
    { key: 'reorderPoint', label: 'ROP', align: 'right', render: (r) => <span className="tabular-nums">{r.reorderPoint}</span> },
    { key: 'value', label: 'Est. Value', align: 'right', sortValue: (r) => r.estimatedValueMinor ?? 0, render: (r) => <span className="font-mono-data text-xs">{formatCurrency(r.estimatedValueMinor, r.currency || currency)}</span> },
    { key: 'stockStatus', label: 'Status', render: (r) => <StatusBadge status={r.stockStatus} /> },
    {
      key: 'actions',
      label: 'Thresholds',
      align: 'right',
      sortable: false,
      render: (r) =>
        can(PERMISSIONS.INVENTORY_WRITE) ? (
          <Button size="sm" variant="ghost" onClick={() => setEditingBalance(r)} aria-label={`Edit thresholds for ${r.product?.sku}`}>
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        ) : '—',
    },
  ];

  return (
    <div>
      <PageHeader
        title="Inventory Management"
        subtitle="Inventory Position = On-Hand + Confirmed Incoming − Reserved stock."
        actions={
          <>
            {can(PERMISSIONS.RECOMMENDATIONS_GENERATE) && (
              <Button variant="secondary" onClick={handleGenerateRecs}>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Generate Reorder Drafts
              </Button>
            )}
            {can(PERMISSIONS.INVENTORY_IMPORT) && (
              <Button variant="secondary" onClick={() => setImportModalOpen(true)}>
                <Upload className="h-4 w-4" aria-hidden="true" />
                Import CSV / XLSX
              </Button>
            )}
            {can(PERMISSIONS.SALES_IMPORT) && activeTab === 'sales' && (
              <Button variant="secondary" onClick={() => setSalesModalOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Record Sale
              </Button>
            )}
            {can(PERMISSIONS.INVENTORY_WRITE) && (
              <Button onClick={() => setMovementModalOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Record Movement
              </Button>
            )}
          </>
        }
      />

      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Inventory sections"
        tabs={[
          { id: 'balances', label: 'Stock Balances', count: state.balances.length },
          { id: 'alerts', label: 'Alerts', count: state.alerts.length },
          { id: 'movements', label: 'Movement Ledger', count: state.movementsPagination.total },
          { id: 'sales', label: 'Sales History', count: state.salesPagination.total },
        ]}
      />

      {activeTab === 'balances' && (
        <div className="space-y-4">
          <search>
            <Card className="p-3.5 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                <Input aria-label="Search SKU or product" placeholder="Search SKU, product name, or warehouse..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
              </div>
              <Select aria-label="Filter by warehouse" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)} className="sm:w-56">
                <option value="">All warehouses</option>
                {state.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Card>
          </search>
          <DataTable
            caption="Warehouse inventory balances"
            searchable={false}
            columns={balanceColumns}
            rows={state.balances}
            emptyMessage={loading ? 'Loading inventory...' : 'No inventory balances yet. Record a receipt or import CSV.'}
          />
        </div>
      )}

      {activeTab === 'alerts' && (
        <DataTable
          caption="Active inventory alerts"
          searchPlaceholder="Search alerted SKU, warehouse, or status..."
          columns={balanceColumns}
          rows={state.alerts}
          emptyMessage="All stocked items are within healthy thresholds."
        />
      )}

      {activeTab === 'movements' && (
        <DataTable
          caption="Append-only inventory movement ledger"
          serverMode
          searchPlaceholder="Search SKU, warehouse, type, or notes..."
          searchValue={mvQuery.search}
          onSearchChange={(val) => setMvQuery((p) => ({ ...p, search: val, page: 1 }))}
          sortBy={mvQuery.sortBy}
          sortOrder={mvQuery.sortOrder}
          onSortChange={(sortBy, sortOrder) => setMvQuery((p) => ({ ...p, sortBy, sortOrder, page: 1 }))}
          pagination={state.movementsPagination}
          onPageChange={(page) => setMvQuery((p) => ({ ...p, page }))}
          onPageSizeChange={(limit) => setMvQuery((p) => ({ ...p, limit, page: 1 }))}
          columns={[
            { key: 'occurredAt', label: 'Occurred', render: (r) => formatDateTime(r.occurredAt, organization?.timezone) },
            { key: 'sku', label: 'SKU', sortable: false, render: (r) => <span className="font-mono-data text-xs">{r.product?.sku}</span> },
            { key: 'warehouse', label: 'Warehouse', sortable: false, render: (r) => r.warehouse?.code || '—' },
            {
              key: 'movementType',
              label: 'Type',
              render: (r) => {
                const isOutbound = ['issue', 'adjustment_out', 'transfer_out'].includes(r.movementType);
                const isInbound = ['receipt', 'adjustment_in', 'transfer_in'].includes(r.movementType);
                const tone = isOutbound ? 'warning' : isInbound ? 'success' : 'info';
                return <Badge tone={tone} showIcon={false}>{humanizeLabel(r.movementType)}</Badge>;
              },
            },
            { key: 'quantity', label: 'Qty', align: 'right', render: (r) => <span className="tabular-nums font-medium">{r.quantity}</span> },
            { key: 'resultingOnHand', label: 'After On-Hand', align: 'right', render: (r) => <span className="tabular-nums">{r.resultingOnHand}</span> },
            { key: 'notes', label: 'Notes', sortable: false, render: (r) => r.notes || humanizeLabel(r.referenceType) },
          ]}
          rows={state.movements}
          emptyMessage="No inventory movements recorded yet."
        />
      )}

      {activeTab === 'sales' && (
        <DataTable
          caption="Historical sales observations"
          serverMode
          searchPlaceholder="Search SKU, product, warehouse, or source..."
          searchValue={salesQuery.search}
          onSearchChange={(val) => setSalesQuery((p) => ({ ...p, search: val, page: 1 }))}
          sortBy={salesQuery.sortBy}
          sortOrder={salesQuery.sortOrder}
          onSortChange={(sortBy, sortOrder) => setSalesQuery((p) => ({ ...p, sortBy, sortOrder, page: 1 }))}
          pagination={state.salesPagination}
          onPageChange={(page) => setSalesQuery((p) => ({ ...p, page }))}
          onPageSizeChange={(limit) => setSalesQuery((p) => ({ ...p, limit, page: 1 }))}
          columns={[
            { key: 'date', label: 'Date', render: (r) => formatDate(r.date, organization?.timezone) },
            { key: 'sku', label: 'SKU', sortable: false, render: (r) => <span className="font-mono-data text-xs">{r.product?.sku}</span> },
            { key: 'name', label: 'Product', sortable: false, render: (r) => r.product?.canonicalName || '—' },
            { key: 'warehouse', label: 'Warehouse', sortable: false, render: (r) => r.warehouse?.code || '—' },
            { key: 'quantitySold', label: 'Qty Sold', align: 'right', render: (r) => <span className="tabular-nums font-medium">{r.quantitySold}</span> },
            {
              key: 'availabilityStatus',
              label: 'Availability',
              render: (r) => {
                const tone =
                  r.availabilityStatus === 'stockout'
                    ? 'danger'
                    : r.availabilityStatus === 'available'
                      ? 'success'
                      : 'pending';
                return <Badge tone={tone}>{humanizeLabel(r.availabilityStatus || 'unknown')}</Badge>;
              },
            },
            {
              key: 'inventoryDeducted',
              label: 'Inventory Sync',
              sortable: false,
              render: (r) => (
                <Badge tone={r.inventoryDeducted ? 'success' : 'pending'} showIcon={false}>
                  {r.inventoryDeducted ? 'Deducted' : 'History Only'}
                </Badge>
              ),
            },
            { key: 'sourceReference', label: 'Source' },
          ]}
          rows={state.sales}
          emptyMessage="No sales history recorded yet. Record a sale or import CSV/XLSX."
        />
      )}

      <RecordMovementModal open={movementModalOpen} onClose={() => setMovementModalOpen(false)} products={state.products} warehouses={state.warehouses} onSuccess={loadAll} />
      <ImportDataModal open={importModalOpen} onClose={() => setImportModalOpen(false)} onSuccess={loadAll} />
      <EditThresholdsModal balance={editingBalance} onClose={() => setEditingBalance(null)} onSuccess={loadAll} />
      <RecordSalesModal open={salesModalOpen} onClose={() => setSalesModalOpen(false)} products={state.products} warehouses={state.warehouses} balances={state.balances} onSuccess={loadAll} />
    </div>
  );
}
