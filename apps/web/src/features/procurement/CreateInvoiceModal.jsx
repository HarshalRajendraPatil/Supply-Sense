import { useEffect, useMemo, useState } from 'react';
import { CURRENCIES } from '@supplysense/contracts';
import { calculateLineTotalMinor, computeInvoicePoComparison } from '@supplysense/utils';
import { procurementApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Modal, Select } from '../../components/ui/index.js';
import {
  buildLineItemsPayload,
  createEmptyLineItem,
  hydrateLineItems,
  LineItemsEditor,
} from '../../components/LineItemsEditor.jsx';
import { InvoicePoComparisonCard } from './InvoicePoComparisonCard.jsx';

function initialForm(currency) {
  return {
    supplierId: '',
    purchaseOrderId: '',
    invoiceNumber: '',
    invoiceDate: new Date().toISOString().slice(0, 10),
    paymentTerms: 'Net 30',
    supplierTaxId: '',
    currency,
    notes: '',
  };
}

export function CreateInvoiceModal({ open, onClose, suppliers, products, purchaseOrders, onSuccess }) {
  const { organization } = useAuth();
  const toast = useToast();
  const defaultCurrency = organization?.defaultCurrency || 'INR';
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(() => initialForm(defaultCurrency));
  const [lineItems, setLineItems] = useState(() => [createEmptyLineItem(18)]);
  const [linkedPoDetail, setLinkedPoDetail] = useState(null);

  useEffect(() => {
    if (!open) {
      setForm(initialForm(defaultCurrency));
      setLineItems([createEmptyLineItem(18)]);
      setLinkedPoDetail(null);
    }
  }, [open, defaultCurrency]);

  useEffect(() => {
    if (!open || !form.purchaseOrderId) {
      setLinkedPoDetail(null);
      return;
    }
    let active = true;
    procurementApi
      .getPurchaseOrder(form.purchaseOrderId)
      .then((res) => {
        if (active) setLinkedPoDetail(res.purchaseOrder || null);
      })
      .catch(() => {
        if (active) setLinkedPoDetail(null);
      });
    return () => {
      active = false;
    };
  }, [open, form.purchaseOrderId]);

  const liveComparison = useMemo(() => {
    if (!linkedPoDetail) return null;
    try {
      const payloadLines = buildLineItemsPayload(lineItems, products, form.currency);
      let subtotalMinor = 0;
      let taxMinor = 0;
      let totalAmountMinor = 0;
      const computedLines = payloadLines.map((l) => {
        const calc = calculateLineTotalMinor(l);
        subtotalMinor += calc.taxableMinor;
        taxMinor += calc.taxMinor;
        totalAmountMinor += calc.lineTotalMinor;
        const prod = products.find((p) => p.id === l.productId);
        return { ...l, sku: prod?.sku || '', lineTotalMinor: calc.lineTotalMinor };
      });
      return computeInvoicePoComparison(
        {
          supplierId: form.supplierId,
          currency: form.currency,
          lineItems: computedLines,
          subtotalMinor,
          taxMinor,
          totalAmountMinor,
        },
        linkedPoDetail,
      );
    } catch {
      return null;
    }
  }, [linkedPoDetail, lineItems, products, form.currency, form.supplierId]);

  function handlePrefillFromPo() {
    if (!linkedPoDetail) return;
    setForm((prev) => ({
      ...prev,
      supplierId: linkedPoDetail.supplier?.id || prev.supplierId,
      currency: linkedPoDetail.currency || prev.currency,
    }));
    setLineItems(hydrateLineItems(linkedPoDetail.lineItems, linkedPoDetail.currency || form.currency));
  }

  const eligiblePos = useMemo(() => {
    if (!form.supplierId) return purchaseOrders;
    return purchaseOrders.filter((po) => (po.supplier?.id || po.supplierId) === form.supplierId);
  }, [purchaseOrders, form.supplierId]);

  const set = (key) => (e) => {
    const val = e.target.value;
    setForm((prev) => {
      if (key === 'supplierId') {
        const stillMatches = purchaseOrders.some(
          (po) => po.id === prev.purchaseOrderId && (po.supplier?.id || po.supplierId) === val,
        );
        return { ...prev, supplierId: val, purchaseOrderId: stillMatches ? prev.purchaseOrderId : '' };
      }
      return { ...prev, [key]: val };
    });
  };

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await procurementApi.createInvoice({
        supplierId: form.supplierId,
        purchaseOrderId: form.purchaseOrderId || null,
        invoiceNumber: form.invoiceNumber,
        invoiceDate: form.invoiceDate,
        paymentTerms: form.paymentTerms,
        supplierTaxId: form.supplierTaxId,
        currency: form.currency,
        notes: form.notes,
        lineItems: buildLineItemsPayload(lineItems, products, form.currency),
      });
      toast.success(`Invoice recorded with ${lineItems.length} line item(s) (duplicate check passed)`);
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
    <Modal open={open} onClose={onClose} title="Record Supplier Invoice" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Supplier" htmlFor="ci-sup" required>
            <Select id="ci-sup" value={form.supplierId} onChange={set('supplierId')} required>
              <option value="">Select supplier...</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Invoice Number" htmlFor="ci-num" required>
            <Input
              id="ci-num"
              value={form.invoiceNumber}
              onChange={set('invoiceNumber')}
              placeholder="INV-2026-205"
              required
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Invoice Date" htmlFor="ci-date" required>
            <Input id="ci-date" type="date" value={form.invoiceDate} onChange={set('invoiceDate')} required />
          </Field>
          <Field label="Payment Terms" htmlFor="ci-terms">
            <Input id="ci-terms" value={form.paymentTerms} onChange={set('paymentTerms')} />
          </Field>
          <Field label="Currency" htmlFor="ci-cur">
            <Select id="ci-cur" value={form.currency} onChange={set('currency')}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Linked Purchase Order (optional)" htmlFor="ci-po">
            <Select id="ci-po" value={form.purchaseOrderId} onChange={set('purchaseOrderId')}>
              <option value="">None</option>
              {eligiblePos.map((po) => (
                <option key={po.id} value={po.id}>{po.orderNumber} — {po.supplier?.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Supplier Tax ID / GST (optional)" htmlFor="ci-taxid">
            <Input id="ci-taxid" value={form.supplierTaxId} onChange={set('supplierTaxId')} placeholder="e.g. 27AABCU9603R1ZM" />
          </Field>
        </div>

        {linkedPoDetail && (
          <div className="space-y-2">
            <div className="flex justify-end">
              <Button type="button" size="sm" variant="subtle" onClick={handlePrefillFromPo}>
                Pre-fill Lines from {linkedPoDetail.orderNumber}
              </Button>
            </div>
            {liveComparison && (
              <InvoicePoComparisonCard comparison={liveComparison} title="Live PO vs. Invoice Diff" />
            )}
          </div>
        )}

        <LineItemsEditor
          rows={lineItems}
          onChange={setLineItems}
          products={products}
          currency={form.currency}
          idPrefix="ci-line"
          requireProduct={false}
          showDescription
          quantityMin="0.01"
          quantityStep="any"
        />

        <Field label="Notes (optional)" htmlFor="ci-notes">
          <Input id="ci-notes" value={form.notes} onChange={set('notes')} placeholder="Any discrepancies or billing notes" />
        </Field>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>Record Invoice</Button>
        </div>
      </form>
    </Modal>
  );
}
