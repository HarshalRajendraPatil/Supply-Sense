import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { procurementApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { formatCurrency, formatDate } from '../../utils/format.js';
import { Badge, Button, Card, DataTable, Field, Input, Modal, Select, StatusBadge } from '../../components/ui/index.js';

const EMPTY_LIST = [];

export function QuotationDetailModal({
  quotation,
  warehouses = EMPTY_LIST,
  timezone = 'Asia/Kolkata',
  canWrite = false,
  onConverted,
  onClose,
}) {
  const toast = useToast();
  const [convertMode, setConvertMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    warehouseId: '',
    orderNumber: '',
    promisedDeliveryDate: '',
    notes: '',
  });

  useEffect(() => {
    if (!quotation) return;
    setConvertMode(false);
    const defaultDate = new Date(Date.now() + Math.max(1, quotation.leadTimeDays || 7) * 86400000)
      .toISOString()
      .slice(0, 10);
    setForm({
      warehouseId: warehouses[0]?.id || '',
      orderNumber: `PO-${quotation.quotationNumber || 'QT'}`.slice(0, 80),
      promisedDeliveryDate: defaultDate,
      notes: `Converted from quotation ${quotation.quotationNumber}`,
    });
  }, [quotation, warehouses]);

  async function handleConvert(e) {
    e.preventDefault();
    if (!quotation) return;
    setSubmitting(true);
    try {
      const res = await procurementApi.convertQuotationToPo(quotation.id, form);
      toast.success(`Quotation converted to draft PO ${res.purchaseOrder.orderNumber}`);
      onClose?.();
      onConverted?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={Boolean(quotation)}
      onClose={onClose}
      title={quotation ? `Quotation: ${quotation.quotationNumber}` : 'Quotation Details'}
      size="lg"
    >
      {quotation && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Supplier</p>
              <p className="text-sm font-semibold m-0">{quotation.supplier?.name || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Quote Date</p>
              <p className="text-sm font-semibold m-0">{formatDate(quotation.quotationDate, timezone)}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Valid Until</p>
              <p className="text-sm font-semibold m-0">{quotation.validUntil ? formatDate(quotation.validUntil, timezone) : 'Open'}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Status</p>
              <StatusBadge status={quotation.status} />
            </Card>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <Card className="p-3">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Quoted Lead Time</p>
              <p className="m-0 mt-0.5 font-semibold">{quotation.leadTimeDays !== null && quotation.leadTimeDays !== undefined ? `${quotation.leadTimeDays} days` : '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Payment Terms</p>
              <p className="m-0 mt-0.5 font-semibold">{quotation.paymentTerms || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Converted PO</p>
              <p className="m-0 mt-0.5 font-mono-data font-medium">{quotation.convertedPo?.orderNumber || 'Not converted'}</p>
            </Card>
          </div>

          <DataTable
            caption="Quotation line items"
            compact
            defaultPageSize={10}
            searchPlaceholder="Search quoted items..."
            rowKey={(r, idx) => r._id || `${r.description}-${idx}`}
            columns={[
              {
                key: 'description',
                label: 'Item',
                render: (r) => (
                  <div>
                    {r.productId?.sku && <span className="font-mono-data text-xs block" style={{ color: 'var(--brand)' }}>{r.productId.sku}</span>}
                    <span>{r.description}</span>
                  </div>
                ),
              },
              { key: 'quantity', label: 'Qty', align: 'right', render: (r) => `${r.quantity} ${r.unit || 'unit'}` },
              { key: 'unitPriceMinor', label: 'Unit Price', align: 'right', render: (r) => formatCurrency(r.unitPriceMinor, quotation.currency) },
              { key: 'discountPercent', label: 'Disc %', align: 'right', render: (r) => `${r.discountPercent || 0}%` },
              { key: 'taxPercent', label: 'Tax %', align: 'right', render: (r) => `${r.taxPercent || 0}%` },
              { key: 'lineTotalMinor', label: 'Line Total', align: 'right', render: (r) => formatCurrency(r.lineTotalMinor, quotation.currency) },
            ]}
            rows={quotation.lineItems || []}
          />

          <div className="flex flex-wrap justify-between items-end gap-3">
            <div className="text-xs space-y-1 max-w-md" style={{ color: 'var(--text-muted)' }}>
              {quotation.document?.originalFileName && (
                <p className="m-0">
                  Source document: <Badge tone="info" showIcon={false}>{quotation.document.originalFileName}</Badge>
                </p>
              )}
              {quotation.notes && <p className="m-0 whitespace-pre-line">{quotation.notes}</p>}
            </div>
            <Card className="p-3.5 min-w-[220px] space-y-1 text-sm">
              <div className="flex justify-between gap-4">
                <span style={{ color: 'var(--text-muted)' }}>Subtotal</span>
                <span className="font-mono-data tabular-nums">{formatCurrency(quotation.subtotalMinor, quotation.currency)}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span style={{ color: 'var(--text-muted)' }}>Tax</span>
                <span className="font-mono-data tabular-nums">{formatCurrency(quotation.taxMinor, quotation.currency)}</span>
              </div>
              <div className="flex justify-between gap-4 font-semibold border-t pt-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <span>Total</span>
                <span className="font-mono-data tabular-nums">{formatCurrency(quotation.totalAmountMinor, quotation.currency)}</span>
              </div>
            </Card>
          </div>

          {convertMode && (
            <Card className="p-4" style={{ background: 'var(--bg-subtle)' }}>
              <form onSubmit={handleConvert} className="space-y-3">
                <p className="text-xs font-semibold m-0" style={{ color: 'var(--text-secondary)' }}>
                  Convert Quotation to Draft Purchase Order
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Field label="Target Warehouse" htmlFor="qt-wh" required>
                    <Select id="qt-wh" value={form.warehouseId} onChange={(e) => setForm((p) => ({ ...p, warehouseId: e.target.value }))} required>
                      <option value="">Select warehouse...</option>
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="PO Number" htmlFor="qt-ponum" required>
                    <Input id="qt-ponum" value={form.orderNumber} onChange={(e) => setForm((p) => ({ ...p, orderNumber: e.target.value }))} required />
                  </Field>
                  <Field label="Promised Delivery" htmlFor="qt-pdate" required>
                    <Input id="qt-pdate" type="date" value={form.promisedDeliveryDate} onChange={(e) => setForm((p) => ({ ...p, promisedDeliveryDate: e.target.value }))} required />
                  </Field>
                </div>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setConvertMode(false)}>Cancel</Button>
                  <Button size="sm" type="submit" loading={submitting}>Create Draft PO</Button>
                </div>
              </form>
            </Card>
          )}

          {canWrite && quotation.status === 'active' && !convertMode && (
            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <Button onClick={() => setConvertMode(true)}>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
                Convert to Draft PO
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
