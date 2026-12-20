import { useEffect, useState } from 'react';
import { inventoryApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Modal } from '../../components/ui/index.js';

/**
 * Allows editing per-warehouse Reorder Point, Safety Stock, and Max Stock thresholds.
 */
export function EditThresholdsModal({ balance, onClose, onSuccess }) {
  const toast = useToast();
  const [form, setForm] = useState({ reorderPoint: 0, safetyStock: 0, maxStockLevel: '' });
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!balance) return;
    setForm({
      reorderPoint: balance.reorderPoint ?? 0,
      safetyStock: balance.safetyStock ?? 0,
      maxStockLevel: balance.maxStockLevel ?? '',
    });
  }, [balance]);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await inventoryApi.updateThresholds(balance.id, {
        reorderPoint: Number(form.reorderPoint || 0),
        safetyStock: Number(form.safetyStock || 0),
        maxStockLevel: form.maxStockLevel === '' ? null : Number(form.maxStockLevel),
      });
      toast.success(`Thresholds updated for ${balance.product?.sku}`);
      onClose();
      onSuccess?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={Boolean(balance)}
      onClose={onClose}
      title={balance ? `Thresholds: ${balance.product?.sku} (${balance.warehouse?.code})` : 'Edit Thresholds'}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Reorder Point (ROP)" htmlFor="th-rop" hint="Trigger low-stock alert when inventory position hits or falls below this.">
          <Input id="th-rop" type="number" min="0" value={form.reorderPoint} onChange={(e) => setForm((p) => ({ ...p, reorderPoint: e.target.value }))} required />
        </Field>
        <Field label="Safety Stock" htmlFor="th-ss" hint="Emergency cushion; falling below this triggers a critical alert.">
          <Input id="th-ss" type="number" min="0" value={form.safetyStock} onChange={(e) => setForm((p) => ({ ...p, safetyStock: e.target.value }))} required />
        </Field>
        <Field label="Max Stock Level (optional)" htmlFor="th-max" hint="Exceeding this flags overstock.">
          <Input id="th-max" type="number" min="0" value={form.maxStockLevel} onChange={(e) => setForm((p) => ({ ...p, maxStockLevel: e.target.value }))} placeholder="No limit" />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>Save Thresholds</Button>
        </div>
      </form>
    </Modal>
  );
}
