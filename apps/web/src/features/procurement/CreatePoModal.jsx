import { useEffect, useState } from 'react';
import { CURRENCIES } from '@supplysense/contracts';
import { procurementApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Modal, Select } from '../../components/ui/index.js';
import {
  buildLineItemsPayload,
  createEmptyLineItem,
  LineItemsEditor,
} from '../../components/LineItemsEditor.jsx';

function initialForm(currency) {
  return {
    orderNumber: '',
    supplierId: '',
    warehouseId: '',
    promisedDeliveryDate: '',
    currency,
    notes: '',
  };
}

export function CreatePoModal({ open, onClose, suppliers, warehouses, products, onSuccess }) {
  const { organization } = useAuth();
  const toast = useToast();
  const defaultCurrency = organization?.defaultCurrency || 'INR';
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(() => initialForm(defaultCurrency));
  const [lineItems, setLineItems] = useState(() => [createEmptyLineItem(18)]);

  useEffect(() => {
    if (!open) {
      setForm(initialForm(defaultCurrency));
      setLineItems([createEmptyLineItem(18)]);
    }
  }, [open, defaultCurrency]);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await procurementApi.createPurchaseOrder({
        orderNumber: form.orderNumber,
        supplierId: form.supplierId,
        warehouseId: form.warehouseId,
        promisedDeliveryDate: form.promisedDeliveryDate,
        currency: form.currency,
        notes: form.notes,
        lineItems: buildLineItemsPayload(lineItems, products, form.currency),
      });
      toast.success(`Purchase order created with ${lineItems.length} line item(s)`);
      setForm(initialForm(defaultCurrency));
      setLineItems([createEmptyLineItem(18)]);
      onClose();
      onSuccess?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Create Purchase Order" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="PO Number" htmlFor="po-num" required>
            <Input
              id="po-num"
              value={form.orderNumber}
              onChange={(e) => setForm((p) => ({ ...p, orderNumber: e.target.value }))}
              placeholder="PO-2026-101"
              required
            />
          </Field>
          <Field label="Promised Delivery Date" htmlFor="po-date" required>
            <Input
              id="po-date"
              type="date"
              value={form.promisedDeliveryDate}
              onChange={(e) => setForm((p) => ({ ...p, promisedDeliveryDate: e.target.value }))}
              required
            />
          </Field>
          <Field label="Currency" htmlFor="po-cur">
            <Select
              id="po-cur"
              value={form.currency}
              onChange={(e) => setForm((p) => ({ ...p, currency: e.target.value }))}
            >
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Supplier" htmlFor="po-sup" required>
            <Select
              id="po-sup"
              value={form.supplierId}
              onChange={(e) => setForm((p) => ({ ...p, supplierId: e.target.value }))}
              required
            >
              <option value="">Select supplier...</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Warehouse" htmlFor="po-wh" required>
            <Select
              id="po-wh"
              value={form.warehouseId}
              onChange={(e) => setForm((p) => ({ ...p, warehouseId: e.target.value }))}
              required
            >
              <option value="">Select warehouse...</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Field>
        </div>

        <LineItemsEditor
          rows={lineItems}
          onChange={setLineItems}
          products={products}
          currency={form.currency}
          idPrefix="po-line"
          requireProduct
          showDescription
          quantityMin="0.01"
          quantityStep="any"
        />

        <Field label="Notes (optional)" htmlFor="po-notes">
          <Input
            id="po-notes"
            value={form.notes}
            onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
            placeholder="Delivery instructions or reference notes"
          />
        </Field>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>Create Draft PO</Button>
        </div>
      </form>
    </Modal>
  );
}
