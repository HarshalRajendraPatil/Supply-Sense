import { useEffect, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { MOVEMENT_TYPES } from '@supplysense/contracts';
import { inventoryApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { humanizeLabel } from '../../utils/format.js';
import { Button, Field, Input, Modal, Select } from '../../components/ui/index.js';

export function RecordMovementModal({ open, onClose, products, warehouses, onSuccess }) {
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [idemKey, setIdemKey] = useState('');
  const [form, setForm] = useState({
    productId: '',
    warehouseId: '',
    movementType: 'receipt',
    quantity: '',
    notes: '',
  });

  useEffect(() => {
    if (open) {
      setIdemKey(`ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      setForm((prev) => ({
        ...prev,
        productId: prev.productId || products[0]?.id || '',
        warehouseId: prev.warehouseId || warehouses[0]?.id || '',
      }));
    }
  }, [open, products, warehouses]);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await inventoryApi.recordMovement({
        ...form,
        quantity: Number(form.quantity),
        idempotencyKey: idemKey || `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
      toast.success('Stock movement recorded atomically');
      setForm((prev) => ({ ...prev, quantity: '', notes: '' }));
      setIdemKey(`ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      onClose();
      onSuccess?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Record Stock Movement">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Product" htmlFor="mv-product" required>
          <Select id="mv-product" value={form.productId} onChange={(e) => setForm((p) => ({ ...p, productId: e.target.value }))} required>
            <option value="">Select product...</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.canonicalName}</option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Warehouse" htmlFor="mv-warehouse" required>
            <Select id="mv-warehouse" value={form.warehouseId} onChange={(e) => setForm((p) => ({ ...p, warehouseId: e.target.value }))} required>
              <option value="">Select warehouse...</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name} ({w.code})</option>
              ))}
            </Select>
          </Field>
          <Field label="Movement type" htmlFor="mv-type" required>
            <Select id="mv-type" value={form.movementType} onChange={(e) => setForm((p) => ({ ...p, movementType: e.target.value }))}>
              {MOVEMENT_TYPES.map((t) => (
                <option key={t} value={t}>{humanizeLabel(t)}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Quantity" htmlFor="mv-qty" required>
          <Input id="mv-qty" type="number" min="0.01" step="any" value={form.quantity} onChange={(e) => setForm((p) => ({ ...p, quantity: e.target.value }))} required />
        </Field>
        <Field label="Notes" htmlFor="mv-notes">
          <Input id="mv-notes" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional reference or reason" />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>
            <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
            Post Movement
          </Button>
        </div>
      </form>
    </Modal>
  );
}
