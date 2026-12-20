import { useEffect, useState } from 'react';
import { procurementApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Modal, Select } from '../../components/ui/index.js';

function emptyForm() {
  return {
    purchaseOrderId: '',
    actualDeliveryDate: new Date().toISOString().slice(0, 10),
    productId: '',
    quantityDelivered: 1,
    receiveIntoInventory: true,
    notes: '',
  };
}

export function RecordDeliveryModal({ open, onClose, openPos, products, onSuccess }) {
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(() => emptyForm());

  useEffect(() => {
    if (open) setForm(emptyForm());
  }, [open]);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await procurementApi.recordDelivery({
        purchaseOrderId: form.purchaseOrderId,
        actualDeliveryDate: form.actualDeliveryDate,
        deliveredItems: [{ productId: form.productId, quantityDelivered: Number(form.quantityDelivered) }],
        receiveIntoInventory: form.receiveIntoInventory,
        notes: form.notes,
      });
      toast.success('Delivery recorded and supplier metrics updated');
      onClose();
      onSuccess?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Record Supplier Delivery">
      <form onSubmit={handleSubmit} className="space-y-4">
        {openPos.length === 0 && (
          <p
            className="text-xs rounded-lg border px-3 py-2 m-0"
            style={{
              background: 'var(--warning-bg)',
              color: 'var(--warning-text)',
              borderColor: 'var(--warning-border)',
            }}
          >
            No confirmed or partially received Purchase Orders are available yet. Confirm a PO first before recording a delivery.
          </p>
        )}
        <Field label="Purchase Order (Confirmed / Partial)" htmlFor="del-po" required>
          <Select
            id="del-po"
            value={form.purchaseOrderId}
            onChange={(e) => {
              const po = openPos.find((x) => x.id === e.target.value);
              const firstLine = po?.lineItems?.[0];
              const remaining = firstLine
                ? Math.max(1, (firstLine.quantity || 1) - (firstLine.receivedQuantity || 0))
                : 1;
              setForm((p) => ({
                ...p,
                purchaseOrderId: e.target.value,
                productId: firstLine?.productId || '',
                quantityDelivered: remaining,
              }));
            }}
            required
          >
            <option value="">Select PO...</option>
            {openPos.map((po) => (
              <option key={po.id} value={po.id}>{po.orderNumber} — {po.supplier?.name}</option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Actual Delivery Date" htmlFor="del-date" required>
            <Input id="del-date" type="date" value={form.actualDeliveryDate} onChange={(e) => setForm((p) => ({ ...p, actualDeliveryDate: e.target.value }))} required />
          </Field>
          <Field label="Quantity Delivered" htmlFor="del-qty" required>
            <Input id="del-qty" type="number" min="1" value={form.quantityDelivered} onChange={(e) => setForm((p) => ({ ...p, quantityDelivered: e.target.value }))} required />
          </Field>
        </div>
        <Field label="Product" htmlFor="del-prod" required>
          <Select id="del-prod" value={form.productId} onChange={(e) => setForm((p) => ({ ...p, productId: e.target.value }))} required>
            <option value="">Select product...</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.canonicalName}</option>)}
          </Select>
        </Field>
        <Field label="Notes (optional)" htmlFor="del-notes">
          <Input id="del-notes" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Challan number or inspection remarks" />
        </Field>
        <div className="flex items-center gap-2">
          <input id="del-receive" type="checkbox" checked={form.receiveIntoInventory} onChange={(e) => setForm((p) => ({ ...p, receiveIntoInventory: e.target.checked }))} />
          <label htmlFor="del-receive" className="text-sm">Post receipt movement into inventory atomically</label>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={openPos.length === 0} loading={submitting}>Save Delivery</Button>
        </div>
      </form>
    </Modal>
  );
}
