import { useCallback, useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { CURRENCIES, PERMISSIONS, PRODUCT_UNITS } from '@supplysense/contracts';
import { fromMinorUnits, toMinorUnits } from '@supplysense/utils';
import { productsApi, suppliersApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { formatCurrency } from '../../utils/format.js';
import { Badge, Button, Card, DataTable, Field, Input, Modal, Select, StatusBadge } from '../../components/ui/index.js';

/**
 * Product detail modal displaying warehouse stock and full Supplier Offer / MOQ management.
 */
export function ProductDetailModal({ productId, onClose, onChanged }) {
  const { organization, can } = useAuth();
  const toast = useToast();
  const [detail, setDetail] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [editingOfferId, setEditingOfferId] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const defaultCurrency = organization?.defaultCurrency || 'INR';
  const [offerForm, setOfferForm] = useState({
    supplierId: '',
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

  const detailReqRef = useRef(0);
  const loadDetail = useCallback(async () => {
    if (!productId) return;
    const reqId = ++detailReqRef.current;
    try {
      const [prodRes, supRes] = await Promise.all([
        productsApi.get(productId),
        suppliersApi.list({ limit: 100 }),
      ]);
      if (reqId !== detailReqRef.current) return;
      setDetail(prodRes);
      setSuppliers(supRes.items || []);
    } catch (err) {
      if (reqId !== detailReqRef.current) return;
      toast.error(err.message);
    }
  }, [productId, toast]);

  useEffect(() => {
    if (productId) {
      setShowOfferForm(false);
      loadDetail();
    } else {
      setDetail(null);
    }
  }, [productId, loadDetail]);

  function openNewOffer() {
    const p = detail?.product;
    setOfferForm({
      supplierId: suppliers[0]?.id || '',
      supplierProductName: p?.canonicalName || '',
      supplierProductCode: '',
      packQuantity: 1,
      quotedUnit: p?.baseUnit || 'unit',
      priceMajor: p ? String(fromMinorUnits(p.standardCostMinor || 0, p.currency || defaultCurrency)) : '',
      currency: p?.currency || defaultCurrency,
      moq: 10,
      leadTimeDays: 7,
      maxSupplyCapacity: '',
      isPreferred: (detail?.supplierOffers?.length || 0) === 0,
    });
    setEditingOfferId(null);
    setShowOfferForm(true);
  }

  function openEditOffer(offer) {
    setOfferForm({
      supplierId: offer.supplier?.id || offer.supplierId?._id || offer.supplierId || '',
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

  async function handleSaveOffer(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await productsApi.upsertSupplierOffer(productId, {
        supplierId: offerForm.supplierId,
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
      toast.success('Supplier offer & MOQ saved');
      setShowOfferForm(false);
      await loadDetail();
      onChanged?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemoveOffer(offerId) {
    try {
      await productsApi.removeSupplierOffer(productId, offerId);
      toast.success('Supplier offer removed');
      await loadDetail();
      onChanged?.();
    } catch (err) {
      toast.error(err.message);
    }
  }

  const product = detail?.product;
  const canEditOffers = can(PERMISSIONS.SUPPLIERS_WRITE);

  return (
    <Modal
      open={Boolean(productId)}
      onClose={onClose}
      title={product ? `${product.sku} — ${product.canonicalName}` : 'Product Details'}
      size="lg"
    >
      {product && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Category</p>
              <p className="text-sm font-semibold m-0">{product.category || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Base Unit</p>
              <p className="text-sm font-semibold m-0">{product.baseUnit}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Default ROP / Safety</p>
              <p className="text-sm font-semibold m-0 tabular-nums">{product.defaultReorderPoint} / {product.defaultSafetyStock}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Status</p>
              <StatusBadge status={product.status} />
            </Card>
          </div>

          {(product.brand || product.modelNumber || product.description || (product.specifications && Object.keys(product.specifications).length > 0)) && (
            <Card className="p-3.5 space-y-2.5" style={{ background: 'var(--bg-subtle)' }}>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Brand: </span>
                  <span className="font-medium">{product.brand || '—'}</span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Model: </span>
                  <span className="font-mono-data font-medium">{product.modelNumber || '—'}</span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Standard Cost: </span>
                  <span className="font-mono-data font-medium">{formatCurrency(product.standardCostMinor, product.currency)}</span>
                </div>
              </div>
              {product.description && (
                <p className="text-xs m-0" style={{ color: 'var(--text-secondary)' }}>{product.description}</p>
              )}
              {product.specifications && Object.keys(product.specifications).length > 0 && (
                <div className="space-y-1.5 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  <p className="text-xs font-semibold uppercase tracking-wide m-0" style={{ color: 'var(--text-muted)' }}>
                    Specifications
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(product.specifications).map(([k, v]) => (
                      <span
                        key={k}
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs"
                        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                      >
                        <span style={{ color: 'var(--text-muted)' }}>{k}:</span>
                        <span className="font-mono-data font-medium">{typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* Supplier Offers & MOQ Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold m-0">Supplier Offers, Pricing &amp; MOQ</h2>
              {canEditOffers && !showOfferForm && (
                <Button size="sm" onClick={openNewOffer}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add / Edit Supplier Offer
                </Button>
              )}
            </div>

            {showOfferForm && (
              <Card className="p-4" style={{ background: 'var(--bg-subtle)' }}>
                <form onSubmit={handleSaveOffer} className="space-y-3">
                  <p className="text-xs font-semibold m-0" style={{ color: 'var(--text-secondary)' }}>
                    {editingOfferId ? 'Edit Supplier Offer' : 'Add Supplier Offer'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Field label="Supplier" htmlFor="off-sup" required>
                      <Select id="off-sup" value={offerForm.supplierId} onChange={(e) => setOfferForm((p) => ({ ...p, supplierId: e.target.value }))} disabled={Boolean(editingOfferId)} required>
                        <option value="">Select supplier...</option>
                        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </Select>
                    </Field>
                    <Field label="Supplier Product Name" htmlFor="off-name" required>
                      <Input id="off-name" value={offerForm.supplierProductName} onChange={(e) => setOfferForm((p) => ({ ...p, supplierProductName: e.target.value }))} required />
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <Field label="Quoted Price" htmlFor="off-price" required>
                      <Input id="off-price" type="number" step="0.01" min="0" value={offerForm.priceMajor} onChange={(e) => setOfferForm((p) => ({ ...p, priceMajor: e.target.value }))} required />
                    </Field>
                    <Field label="Pack Qty" htmlFor="off-pack" hint="Units per pack">
                      <Input id="off-pack" type="number" step="any" min="0.001" value={offerForm.packQuantity} onChange={(e) => setOfferForm((p) => ({ ...p, packQuantity: e.target.value }))} required />
                    </Field>
                    <Field label="MOQ" htmlFor="off-moq" hint="Min order qty">
                      <Input id="off-moq" type="number" min="1" value={offerForm.moq} onChange={(e) => setOfferForm((p) => ({ ...p, moq: e.target.value }))} required />
                    </Field>
                    <Field label="Lead Time (d)" htmlFor="off-lead">
                      <Input id="off-lead" type="number" min="0" value={offerForm.leadTimeDays} onChange={(e) => setOfferForm((p) => ({ ...p, leadTimeDays: e.target.value }))} required />
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <Field label="Quoted Unit" htmlFor="off-unit">
                      <Select id="off-unit" value={offerForm.quotedUnit} onChange={(e) => setOfferForm((p) => ({ ...p, quotedUnit: e.target.value }))}>
                        {PRODUCT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                      </Select>
                    </Field>
                    <Field label="Currency" htmlFor="off-cur">
                      <Select id="off-cur" value={offerForm.currency} onChange={(e) => setOfferForm((p) => ({ ...p, currency: e.target.value }))}>
                        {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </Select>
                    </Field>
                    <Field label="Supplier Code" htmlFor="off-code">
                      <Input id="off-code" value={offerForm.supplierProductCode} onChange={(e) => setOfferForm((p) => ({ ...p, supplierProductCode: e.target.value }))} />
                    </Field>
                    <Field label="Max Capacity" htmlFor="off-cap">
                      <Input id="off-cap" type="number" min="1" value={offerForm.maxSupplyCapacity} onChange={(e) => setOfferForm((p) => ({ ...p, maxSupplyCapacity: e.target.value }))} placeholder="Unlimited" />
                    </Field>
                  </div>
                  <div className="flex items-center gap-2">
                    <input id="off-pref" type="checkbox" checked={offerForm.isPreferred} onChange={(e) => setOfferForm((p) => ({ ...p, isPreferred: e.target.checked }))} />
                    <label htmlFor="off-pref" className="text-sm">Mark as Preferred Supplier for this SKU</label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setShowOfferForm(false)}>Cancel</Button>
                    <Button size="sm" type="submit" loading={submitting}>Save Offer</Button>
                  </div>
                </form>
              </Card>
            )}

            <DataTable
              caption="Supplier offers for this canonical SKU"
              compact
              defaultPageSize={5}
              searchPlaceholder="Search supplier offers..."
              columns={[
                {
                  key: 'supplier',
                  label: 'Supplier',
                  sortValue: (r) => r.supplier?.name || '',
                  render: (r) => (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{r.supplier?.name || '—'}</span>
                      {r.isPreferred && <Badge tone="success">Preferred</Badge>}
                    </div>
                  ),
                },
                { key: 'packQuantity', label: 'Pack', align: 'right' },
                { key: 'normalized', label: 'Unit Price (Norm.)', align: 'right', sortValue: (r) => r.normalizedUnitPriceMinor ?? 0, render: (r) => formatCurrency(r.normalizedUnitPriceMinor, r.currency) },
                { key: 'moq', label: 'MOQ', align: 'right' },
                { key: 'leadTimeDays', label: 'Lead Time', align: 'right', render: (r) => `${r.leadTimeDays}d` },
                {
                  key: 'actions',
                  label: 'Actions',
                  align: 'right',
                  sortable: false,
                  render: (r) =>
                    canEditOffers ? (
                      <div className="inline-flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => openEditOffer(r)} aria-label="Edit supplier offer">
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => handleRemoveOffer(r.id)} aria-label="Remove supplier offer">
                          <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--danger-text)' }} aria-hidden="true" />
                        </Button>
                      </div>
                    ) : '—',
                },
              ]}
              rows={detail.supplierOffers || []}
              emptyMessage="No supplier offers linked yet."
            />
          </div>

          {/* Warehouse Stock Balances */}
          <div>
            <h2 className="text-sm font-semibold mb-2">Warehouse Stock Balances</h2>
            <DataTable
              caption="Warehouse balances for this product"
              compact
              defaultPageSize={5}
              searchPlaceholder="Search warehouses..."
              columns={[
                { key: 'warehouse', label: 'Warehouse', sortValue: (r) => r.warehouse?.name || '', render: (r) => r.warehouse?.name || '—' },
                { key: 'onHandQuantity', label: 'On-Hand', align: 'right' },
                { key: 'reservedQuantity', label: 'Reserved', align: 'right' },
                { key: 'reorderPoint', label: 'ROP', align: 'right' },
                { key: 'safetyStock', label: 'Safety Stock', align: 'right' },
              ]}
              rows={detail.inventoryBalances || []}
              emptyMessage="No warehouse stock recorded yet."
            />
          </div>
        </div>
      )}
    </Modal>
  );
}
