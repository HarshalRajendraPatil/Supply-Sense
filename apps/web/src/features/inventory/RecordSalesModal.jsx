import { useEffect, useState } from 'react';
import { AVAILABILITY_STATUSES } from '@supplysense/contracts';
import { inventoryApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { humanizeLabel } from '../../utils/format.js';
import { Button, Field, Input, Modal, Select } from '../../components/ui/index.js';

const EMPTY_LIST = [];

export function RecordSalesModal({ open, onClose, products, warehouses, balances = EMPTY_LIST, onSuccess }) {
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    productId: '',
    warehouseId: '',
    date: new Date().toISOString().slice(0, 10),
    quantitySold: '',
    availabilityStatus: 'available',
    sourceReference: 'manual',
    deductInventory: true,
  });

  useEffect(() => {
    if (open) {
      setForm((prev) => ({
        ...prev,
        productId: prev.productId || products[0]?.id || '',
        warehouseId: prev.warehouseId || warehouses[0]?.id || '',
      }));
    }
  }, [open, products, warehouses]);

  const matchingBalance = balances.find(
    (b) =>
      String(b.productId || b.product?.id || '') === String(form.productId) &&
      String(b.warehouseId || b.warehouse?.id || '') === String(form.warehouseId),
  );

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await inventoryApi.recordSalesEntry({
        ...form,
        quantitySold: Number(form.quantitySold),
        deductInventory: Boolean(form.deductInventory),
      });
      toast.success(
        res.stockUpdated
          ? 'Sales entry recorded and inventory stock updated automatically'
          : 'Sales history entry recorded',
      );
      setForm((prev) => ({ ...prev, quantitySold: '' }));
      onClose();
      onSuccess?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Record Sales Entry">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Product" htmlFor="se-prod" required>
          <Select id="se-prod" value={form.productId} onChange={(e) => setForm((p) => ({ ...p, productId: e.target.value }))} required>
            <option value="">Select product...</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.canonicalName}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Warehouse" htmlFor="se-wh" required>
            <Select id="se-wh" value={form.warehouseId} onChange={(e) => setForm((p) => ({ ...p, warehouseId: e.target.value }))} required>
              <option value="">Select warehouse...</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Field>
          <Field label="Date" htmlFor="se-date" required>
            <Input id="se-date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} required />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Quantity Sold" htmlFor="se-qty" required>
            <Input id="se-qty" type="number" min="0" step="any" value={form.quantitySold} onChange={(e) => setForm((p) => ({ ...p, quantitySold: e.target.value }))} required />
          </Field>
          <Field label="Shelf Availability" htmlFor="se-avail" hint="Mark stockout if shelf was empty.">
            <Select id="se-avail" value={form.availabilityStatus} onChange={(e) => setForm((p) => ({ ...p, availabilityStatus: e.target.value }))}>
              {AVAILABILITY_STATUSES.map((s) => <option key={s} value={s}>{humanizeLabel(s)}</option>)}
            </Select>
          </Field>
        </div>
        <div className="space-y-1.5">
          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <input
              id="se-deduct"
              type="checkbox"
              className="mt-0.5"
              checked={Boolean(form.deductInventory)}
              onChange={(e) => setForm((p) => ({ ...p, deductInventory: e.target.checked }))}
            />
            <span>
              Deduct sold quantity from warehouse inventory (posts <strong>Issue</strong> movement atomically)
            </span>
          </label>
          <p className="text-xs m-0 pl-6" style={{ color: 'var(--text-muted)' }}>
            {matchingBalance
              ? `Current on-hand stock at selected warehouse: ${matchingBalance.onHandQuantity} units.`
              : 'Uncheck only when backfilling historical sales already accounted for in current stock.'}
          </p>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>Save Entry</Button>
        </div>
      </form>
    </Modal>
  );
}
