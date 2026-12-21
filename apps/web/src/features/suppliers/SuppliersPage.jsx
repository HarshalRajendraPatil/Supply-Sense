import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Pencil, Plus, RefreshCw, Scale, Search, Trash2 } from 'lucide-react';
import { CURRENCIES, PERMISSIONS, PRODUCT_UNITS } from '@supplysense/contracts';
import { fromMinorUnits, toMinorUnits } from '@supplysense/utils';
import { productsApi, suppliersApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatCurrency, formatDate } from '../../utils/format.js';
import { Badge, Button, Card, DataTable, Field, Modal, PageHeader, Select, StatusBadge, Input } from '../../components/ui/index.js';
import { SupplierFormModal } from './SupplierFormModal.jsx';

const EMPTY_PAG = { page: 1, limit: 10, total: 0, totalPages: 1, hasNextPage: false, hasPreviousPage: false };

export function SuppliersPage() {
  useDocumentTitle('Suppliers');
  const { id: routeSupplierId } = useParams();
  const navigate = useNavigate();
  const { organization, can } = useAuth();
  const toast = useToast();
  const [suppliers, setSuppliers] = useState([]);
  const [pagination, setPagination] = useState(EMPTY_PAG);
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [showArchived, setShowArchived] = useState(false);
  const [sortBy, setSortBy] = useState('name');
  const [sortOrder, setSortOrder] = useState('asc');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);

  const [formOpen, setFormOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareProductId, setCompareProductId] = useState('');
  const [comparison, setComparison] = useState([]);
  const [selectedSupplier, setSelectedSupplier] = useState(null);
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [editingOfferId, setEditingOfferId] = useState(null);
  const [offerSubmitting, setOfferSubmitting] = useState(false);
  const defaultCurrency = organization?.defaultCurrency || 'INR';
  const [offerForm, setOfferForm] = useState({
    productId: '',
    supplierProductName: '',
    supplierProductCode: '',
    packQuantity: 1,
    quotedUnit: 'unit',
    priceMajor: '',
    currency: defaultCurrency,
    moq: 1,
    leadTimeDays: 7,
    maxSupplyCapacity: '',
    isPreferred: false,
  });

  const reqSeqRef = useRef(0);
  const loadData = useCallback(async () => {
    const reqId = ++reqSeqRef.current;
    try {
      const [sRes, pRes] = await Promise.all([
        suppliersApi.list({
          page,
          limit,
          sortBy,
          sortOrder,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(showArchived ? { includeArchived: 'true' } : {}),
        }),
        productsApi.list({ limit: 100 }),
      ]);
      if (reqId !== reqSeqRef.current) return;
      setSuppliers(sRes.items || []);
      if (sRes.pagination) setPagination(sRes.pagination);
      setProducts(pRes.items || []);
      setCompareProductId((curr) => curr || pRes.items?.[0]?.id || '');
    } catch (err) {
      if (reqId !== reqSeqRef.current) return;
      toast.error(err.message);
    }
  }, [page, limit, sortBy, sortOrder, debouncedSearch, showArchived, toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openDetail = useCallback(async (supplierId) => {
    try {
      setSelectedSupplier(await suppliersApi.get(supplierId));
    } catch (err) {
      toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => {
    if (routeSupplierId) openDetail(routeSupplierId);
  }, [routeSupplierId, openDetail]);

  async function refreshSupplierMetrics(supplierId) {
    try {
      await suppliersApi.recomputeMetrics(supplierId);
      toast.success('Supplier delivery metrics refreshed');
      await openDetail(supplierId);
      loadData();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function queueSupplierMetricsRefresh(supplierId) {
    try {
      const res = await suppliersApi.refreshMetricsAsync(supplierId);
      toast.info(
        res.dispatchMode === 'outbox_bullmq'
          ? 'Async metrics refresh queued via BullMQ (track live on Jobs page)'
          : 'Async metrics refresh saved in outbox',
      );
    } catch (err) {
      toast.error(err.message);
    }
  }

  function closeDetailModal() {
    setSelectedSupplier(null);
    setShowOfferForm(false);
    setEditingOfferId(null);
    if (routeSupplierId) navigate('/suppliers', { replace: true });
  }

  function openNewSupplierOffer() {
    const firstProd = products[0];
    setOfferForm({
      productId: firstProd?.id || '',
      supplierProductName: firstProd?.canonicalName || '',
      supplierProductCode: '',
      packQuantity: 1,
      quotedUnit: firstProd?.baseUnit || 'unit',
      priceMajor: firstProd ? String(fromMinorUnits(firstProd.standardCostMinor || 0, firstProd.currency || defaultCurrency)) : '',
      currency: selectedSupplier?.supplier?.defaultCurrency || defaultCurrency,
      moq: 1,
      leadTimeDays: selectedSupplier?.supplier?.quotedLeadTimeDays ?? 7,
      maxSupplyCapacity: '',
      isPreferred: false,
    });
    setEditingOfferId(null);
    setShowOfferForm(true);
  }

  function openEditSupplierOffer(offer) {
    const pid = offer.product?.id || offer.productId?._id || offer.productId || '';
    setOfferForm({
      productId: String(pid),
      supplierProductName: offer.supplierProductName || '',
      supplierProductCode: offer.supplierProductCode || '',
      packQuantity: offer.packQuantity || 1,
      quotedUnit: offer.quotedUnit || 'unit',
      priceMajor: String(fromMinorUnits(offer.lastKnownPriceMinor || 0, offer.currency || defaultCurrency)),
      currency: offer.currency || defaultCurrency,
      moq: offer.moq || 1,
      leadTimeDays: offer.leadTimeDays ?? 7,
      maxSupplyCapacity: offer.maxSupplyCapacity ?? '',
      isPreferred: Boolean(offer.isPreferred),
    });
    setEditingOfferId(offer.id);
    setShowOfferForm(true);
  }

  async function handleSaveSupplierOffer(e) {
    e.preventDefault();
    if (!selectedSupplier?.supplier?.id || !offerForm.productId) return;
    setOfferSubmitting(true);
    try {
      await productsApi.upsertSupplierOffer(offerForm.productId, {
        supplierId: selectedSupplier.supplier.id,
        supplierProductName: offerForm.supplierProductName,
        supplierProductCode: offerForm.supplierProductCode,
        packQuantity: Number(offerForm.packQuantity || 1),
        quotedUnit: offerForm.quotedUnit,
        lastKnownPriceMinor: toMinorUnits(offerForm.priceMajor || 0, offerForm.currency),
        currency: offerForm.currency,
        moq: Number(offerForm.moq || 1),
        leadTimeDays: Number(offerForm.leadTimeDays || 0),
        maxSupplyCapacity: offerForm.maxSupplyCapacity === '' ? null : Number(offerForm.maxSupplyCapacity),
        isPreferred: Boolean(offerForm.isPreferred),
      });
      toast.success('Product offer saved for supplier');
      setShowOfferForm(false);
      setEditingOfferId(null);
      await openDetail(selectedSupplier.supplier.id);
      loadData();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setOfferSubmitting(false);
    }
  }

  async function handleRemoveSupplierOffer(offer) {
    const pid = offer.product?.id || offer.productId?._id || offer.productId;
    if (!selectedSupplier?.supplier?.id || !pid) return;
    try {
      await productsApi.removeSupplierOffer(String(pid), offer.id);
      toast.success('Product offer removed');
      await openDetail(selectedSupplier.supplier.id);
      loadData();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function runCompare(prodId) {
    if (!prodId) return;
    try {
      const res = await suppliersApi.compare(prodId);
      setComparison(res.comparison || []);
    } catch (err) {
      toast.error(err.message);
    }
  }

  function deriveRiskBadge(m) {
    if (!m || m.deliveredOrders < 3) return 'insufficient_data';
    const lowMax = organization?.settings?.riskThresholds?.lowMax ?? 0.2;
    const mediumMax = organization?.settings?.riskThresholds?.mediumMax ?? 0.5;
    if ((m.lateDeliveryRate || 0) > mediumMax) return 'high';
    if ((m.lateDeliveryRate || 0) >= lowMax) return 'medium';
    return 'low';
  }

  return (
    <div>
      <PageHeader
        title="Suppliers & Reliability"
        subtitle="Track delivery history, on-time rates, lead times, MOQs, and compare offers per SKU."
        actions={
          <>
            <Button variant="secondary" onClick={() => { setCompareOpen(true); runCompare(compareProductId); }}>
              <Scale className="h-4 w-4" aria-hidden="true" />
              Compare Suppliers
            </Button>
            {can(PERMISSIONS.SUPPLIERS_WRITE) && (
              <Button onClick={() => { setEditingSupplier(null); setFormOpen(true); }}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Supplier
              </Button>
            )}
          </>
        }
      />

      <search className="block mb-4">
        <Card className="p-3.5 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            <Input
              aria-label="Search suppliers"
              placeholder="Search supplier name, code, or contact..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="pl-9"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => {
                setShowArchived(e.target.checked);
                setPage(1);
              }}
            />
            Show archived suppliers
          </label>
        </Card>
      </search>

      <DataTable
        caption="Suppliers and historical delivery performance"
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
          setSortBy(nextKey || 'name');
          setSortOrder(nextOrder || 'asc');
          setPage(1);
        }}
        columns={[
          {
            key: 'name',
            label: 'Supplier',
            render: (r) => (
              <button type="button" onClick={() => openDetail(r.id)} className="text-left font-medium hover:underline cursor-pointer bg-transparent border-0 p-0" style={{ color: 'var(--brand)' }}>
                {r.name}
                {r.code && <span className="ml-2 font-mono-data text-xs" style={{ color: 'var(--text-muted)' }}>{r.code}</span>}
              </button>
            ),
          },
          { key: 'quotedLeadTimeDays', label: 'Lead Time', align: 'right', render: (r) => `${r.quotedLeadTimeDays}d` },
          { key: 'orders', label: 'Deliveries', align: 'right', sortable: false, render: (r) => r.metrics?.deliveredOrders ?? 0 },
          {
            key: 'lateRate',
            label: 'Late %',
            align: 'right',
            sortable: false,
            render: (r) =>
              r.metrics?.lateDeliveryRate !== null && r.metrics?.lateDeliveryRate !== undefined
                ? `${Math.round(r.metrics.lateDeliveryRate * 100)}%`
                : '—',
          },
          { key: 'risk', label: 'Delivery Risk', sortable: false, render: (r) => <StatusBadge status={deriveRiskBadge(r.metrics)} /> },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            sortable: false,
            render: (r) =>
              can(PERMISSIONS.SUPPLIERS_WRITE) ? (
                <Button size="sm" variant="ghost" onClick={() => { setEditingSupplier(r); setFormOpen(true); }} aria-label={`Edit ${r.name}`}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              ) : '—',
          },
        ]}
        rows={suppliers}
        emptyMessage="No suppliers found. Add your first supplier to track deliveries."
      />

      <SupplierFormModal open={formOpen} onClose={() => setFormOpen(false)} supplier={editingSupplier} onSuccess={loadData} />

      <Modal open={Boolean(selectedSupplier)} onClose={closeDetailModal} title={selectedSupplier?.supplier?.name || 'Supplier Details'} size="lg">
        {selectedSupplier && (
          <div className="space-y-5">
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => refreshSupplierMetrics(selectedSupplier.supplier.id)}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Recompute Now
              </Button>
              {can(PERMISSIONS.SUPPLIERS_WRITE) && (
                <Button size="sm" variant="subtle" onClick={() => queueSupplierMetricsRefresh(selectedSupplier.supplier.id)}>
                  Queue Refresh
                </Button>
              )}
              {can(PERMISSIONS.SUPPLIERS_WRITE) && (
                <Button size="sm" onClick={() => { setEditingSupplier(selectedSupplier.supplier); closeDetailModal(); setFormOpen(true); }}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit Supplier
                </Button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card className="p-3">
                <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Total Orders</p>
                <p className="text-lg font-semibold m-0 tabular-nums">{selectedSupplier.metrics?.totalOrders ?? 0}</p>
              </Card>
              <Card className="p-3">
                <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Late Deliveries</p>
                <p className="text-lg font-semibold m-0 tabular-nums">{selectedSupplier.metrics?.lateOrders ?? 0}</p>
              </Card>
              <Card className="p-3">
                <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Avg Delay</p>
                <p className="text-lg font-semibold m-0 tabular-nums">{selectedSupplier.metrics?.averageDelayDays ?? 0}d</p>
              </Card>
              <Card className="p-3">
                <p className="text-xs m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Risk Level</p>
                <StatusBadge status={selectedSupplier.risk?.riskCategory || 'insufficient_data'} />
              </Card>
            </div>
            {selectedSupplier.risk?.note && (
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>{selectedSupplier.risk.note}</p>
            )}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold m-0">Products Supplied</h2>
                {can(PERMISSIONS.SUPPLIERS_WRITE) && !showOfferForm && (
                  <Button size="sm" onClick={openNewSupplierOffer}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Product Offer
                  </Button>
                )}
              </div>

              {showOfferForm && (
                <Card className="p-4" style={{ background: 'var(--bg-subtle)' }}>
                  <form onSubmit={handleSaveSupplierOffer} className="space-y-3">
                    <p className="text-xs font-semibold m-0" style={{ color: 'var(--text-secondary)' }}>
                      {editingOfferId ? 'Edit Product Offer' : 'Add Product Offer for Supplier'}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Field label="Canonical Product" htmlFor="sup-off-prod" required>
                        <Select
                          id="sup-off-prod"
                          value={offerForm.productId}
                          disabled={Boolean(editingOfferId)}
                          onChange={(e) => {
                            const prodId = e.target.value;
                            const prod = products.find((p) => p.id === prodId);
                            setOfferForm((p) => ({
                              ...p,
                              productId: prodId,
                              supplierProductName: prod?.canonicalName || p.supplierProductName,
                              quotedUnit: prod?.baseUnit || p.quotedUnit,
                              priceMajor:
                                prod && (!prod.currency || prod.currency === p.currency)
                                  ? String(fromMinorUnits(prod.standardCostMinor || 0, p.currency))
                                  : p.priceMajor,
                            }));
                          }}
                          required
                        >
                          <option value="">Select product...</option>
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>{p.sku} — {p.canonicalName}</option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Supplier Product Name" htmlFor="sup-off-name" required>
                        <Input
                          id="sup-off-name"
                          value={offerForm.supplierProductName}
                          onChange={(e) => setOfferForm((p) => ({ ...p, supplierProductName: e.target.value }))}
                          required
                        />
                      </Field>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <Field label="Quoted Price" htmlFor="sup-off-price" required>
                        <Input id="sup-off-price" type="number" step="0.01" min="0" value={offerForm.priceMajor} onChange={(e) => setOfferForm((p) => ({ ...p, priceMajor: e.target.value }))} required />
                      </Field>
                      <Field label="Pack Qty" htmlFor="sup-off-pack">
                        <Input id="sup-off-pack" type="number" step="any" min="0.001" value={offerForm.packQuantity} onChange={(e) => setOfferForm((p) => ({ ...p, packQuantity: e.target.value }))} required />
                      </Field>
                      <Field label="MOQ" htmlFor="sup-off-moq">
                        <Input id="sup-off-moq" type="number" min="1" value={offerForm.moq} onChange={(e) => setOfferForm((p) => ({ ...p, moq: e.target.value }))} required />
                      </Field>
                      <Field label="Lead Time (d)" htmlFor="sup-off-lead">
                        <Input id="sup-off-lead" type="number" min="0" value={offerForm.leadTimeDays} onChange={(e) => setOfferForm((p) => ({ ...p, leadTimeDays: e.target.value }))} required />
                      </Field>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <Field label="Quoted Unit" htmlFor="sup-off-unit">
                        <Select id="sup-off-unit" value={offerForm.quotedUnit} onChange={(e) => setOfferForm((p) => ({ ...p, quotedUnit: e.target.value }))}>
                          {PRODUCT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                        </Select>
                      </Field>
                      <Field label="Currency" htmlFor="sup-off-cur">
                        <Select id="sup-off-cur" value={offerForm.currency} onChange={(e) => setOfferForm((p) => ({ ...p, currency: e.target.value }))}>
                          {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                        </Select>
                      </Field>
                      <Field label="Supplier Code" htmlFor="sup-off-code">
                        <Input id="sup-off-code" value={offerForm.supplierProductCode} onChange={(e) => setOfferForm((p) => ({ ...p, supplierProductCode: e.target.value }))} />
                      </Field>
                      <Field label="Max Capacity" htmlFor="sup-off-cap">
                        <Input id="sup-off-cap" type="number" min="1" value={offerForm.maxSupplyCapacity} onChange={(e) => setOfferForm((p) => ({ ...p, maxSupplyCapacity: e.target.value }))} placeholder="Unlimited" />
                      </Field>
                    </div>
                    <div className="flex items-center gap-2">
                      <input id="sup-off-pref" type="checkbox" checked={offerForm.isPreferred} onChange={(e) => setOfferForm((p) => ({ ...p, isPreferred: e.target.checked }))} />
                      <label htmlFor="sup-off-pref" className="text-sm">Mark as Preferred Supplier for this SKU</label>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setShowOfferForm(false)}>Cancel</Button>
                      <Button size="sm" type="submit" loading={offerSubmitting}>Save Offer</Button>
                    </div>
                  </form>
                </Card>
              )}

              <DataTable
                caption="Products offered by supplier"
                compact
                defaultPageSize={5}
                searchPlaceholder="Search offered products..."
                columns={[
                  {
                    key: 'sku',
                    label: 'SKU',
                    sortValue: (r) => r.product?.sku || '',
                    render: (r) => (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono-data text-xs">{r.product?.sku}</span>
                        {r.isPreferred && <Badge tone="success">Preferred</Badge>}
                      </div>
                    ),
                  },
                  { key: 'name', label: 'Product', sortValue: (r) => r.supplierProductName || '', render: (r) => r.supplierProductName },
                  { key: 'price', label: 'Normalized Unit Price', align: 'right', sortValue: (r) => r.normalizedUnitPriceMinor ?? 0, render: (r) => formatCurrency(r.normalizedUnitPriceMinor, r.currency) },
                  { key: 'moq', label: 'MOQ', align: 'right' },
                  { key: 'leadTimeDays', label: 'Lead Time', align: 'right', render: (r) => `${r.leadTimeDays}d` },
                  {
                    key: 'actions',
                    label: 'Actions',
                    align: 'right',
                    sortable: false,
                    render: (r) =>
                      can(PERMISSIONS.SUPPLIERS_WRITE) ? (
                        <div className="inline-flex gap-1">
                          <Button size="sm" variant="ghost" onClick={() => openEditSupplierOffer(r)} aria-label="Edit supplier product offer">
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => handleRemoveSupplierOffer(r)} aria-label="Remove supplier product offer">
                            <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--danger-text)' }} aria-hidden="true" />
                          </Button>
                        </div>
                      ) : '—',
                  },
                ]}
                rows={selectedSupplier.productsSupplied || []}
                emptyMessage="No supplier-product offers linked yet. Click Add Product Offer above or link from Products."
              />
            </div>
            <div>
              <h2 className="text-sm font-semibold mb-2">Recent Purchase Orders</h2>
              <DataTable
                caption="Recent purchase orders for supplier"
                compact
                defaultPageSize={5}
                searchPlaceholder="Search recent POs..."
                columns={[
                  { key: 'orderNumber', label: 'PO #', render: (r) => <span className="font-mono-data text-xs">{r.orderNumber}</span> },
                  { key: 'orderDate', label: 'Ordered', render: (r) => formatDate(r.orderDate, organization?.timezone) },
                  { key: 'promisedDeliveryDate', label: 'Promised', render: (r) => formatDate(r.promisedDeliveryDate, organization?.timezone) },
                  { key: 'totalAmountMinor', label: 'Total', align: 'right', render: (r) => formatCurrency(r.totalAmountMinor, r.currency) },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                ]}
                rows={selectedSupplier.recentOrders || []}
                emptyMessage="No purchase orders recorded for this supplier yet."
              />
            </div>
            <div>
              <h2 className="text-sm font-semibold mb-2">Recent Deliveries</h2>
              <DataTable
                caption="Recent deliveries for supplier"
                compact
                defaultPageSize={5}
                searchPlaceholder="Search recent deliveries..."
                columns={[
                  { key: 'promisedDeliveryDate', label: 'Promised', render: (r) => formatDate(r.promisedDeliveryDate, organization?.timezone) },
                  { key: 'actualDeliveryDate', label: 'Actual', render: (r) => formatDate(r.actualDeliveryDate, organization?.timezone) },
                  { key: 'delayDays', label: 'Delay', align: 'right', render: (r) => `${r.delayDays || 0}d` },
                  { key: 'deliveryStatus', label: 'Status', render: (r) => <StatusBadge status={r.deliveryStatus} /> },
                ]}
                rows={selectedSupplier.recentDeliveries || []}
                emptyMessage="No deliveries recorded for this supplier yet."
              />
            </div>
          </div>
        )}
      </Modal>

      <Modal open={compareOpen} onClose={() => setCompareOpen(false)} title="Compare Suppliers by Product" size="lg">
        <div className="space-y-4">
          <Field label="Select Canonical Product" htmlFor="cmp-prod">
            <Select id="cmp-prod" value={compareProductId} onChange={(e) => { setCompareProductId(e.target.value); runCompare(e.target.value); }}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.canonicalName}</option>)}
            </Select>
          </Field>
          <DataTable
            caption="Supplier comparison for selected SKU"
            compact
            defaultPageSize={5}
            searchPlaceholder="Search suppliers..."
            rowKey={(r) => r.offerId}
            columns={[
              { key: 'supplier', label: 'Supplier', sortValue: (r) => r.supplier?.name || '', render: (r) => r.supplier?.name || '—' },
              { key: 'normalizedUnitPriceMinor', label: 'Unit Price (Norm.)', align: 'right', render: (r) => formatCurrency(r.normalizedUnitPriceMinor, r.currency) },
              { key: 'leadTimeDays', label: 'Lead Time', align: 'right', render: (r) => `${r.leadTimeDays}d` },
              { key: 'moq', label: 'MOQ', align: 'right' },
              { key: 'risk', label: 'Delivery Risk', sortValue: (r) => r.risk?.riskCategory || 'insufficient_data', render: (r) => <StatusBadge status={r.risk?.riskCategory || 'insufficient_data'} /> },
            ]}
            rows={comparison}
            emptyMessage="No supplier offers exist for this product yet."
          />
        </div>
      </Modal>
    </div>
  );
}
