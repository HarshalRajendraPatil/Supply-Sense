import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { procurementApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Badge, Button, Card, Field, Input, Modal, Select, StatusBadge } from '../../components/ui/index.js';
import { DeliveryRevisionsPanel } from './DeliveryRevisionsPanel.jsx';

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Aggregates ordered/received PO lines by productId so only products
 * actually ordered on the selected PO can be received or edited.
 */
function buildPoDeliveryRows(po, existingDelivery = null, isEditMode = false) {
  const existingItemMap = new Map(
    (existingDelivery?.deliveredItems || []).map((i) => [
      String(i.productId?._id || i.productId),
      i,
    ]),
  );

  const byProduct = new Map();
  const unlinkedLines = [];

  for (const line of po?.lineItems || []) {
    const prodObj = line.productId && typeof line.productId === 'object' ? line.productId : null;
    const pid = prodObj ? String(prodObj._id) : line.productId ? String(line.productId) : '';
    if (!pid) {
      unlinkedLines.push({
        key: line._id || line.description,
        description: line.description,
        orderedQty: Number(line.quantity || 0),
        unit: line.unit || 'unit',
      });
      continue;
    }

    const existing = byProduct.get(pid);
    const ordered = Number(line.quantity || 0);
    const received = Number(line.receivedQuantity || 0);

    if (existing) {
      const savedItem = existingItemMap.get(pid);
      existing.orderedQty = Number((existing.orderedQty + ordered).toFixed(4));
      if (!savedItem) {
        existing.receivedQty = Number((existing.receivedQty + received).toFixed(4));
      }
      existing.remainingQty = Math.max(0, Number((existing.orderedQty - existing.receivedQty).toFixed(4)));
      existing.quantityDelivered = isEditMode ? String(existing.receivedQty) : String(existing.remainingQty);
    } else {
      const savedItem = existingItemMap.get(pid);
      const effectiveReceived = savedItem ? Number(savedItem.quantityDelivered || 0) : received;
      const remaining = Math.max(0, Number((ordered - effectiveReceived).toFixed(4)));
      byProduct.set(pid, {
        productId: pid,
        sku: prodObj?.sku || '',
        name: prodObj?.canonicalName || line.description || 'Ordered Item',
        description: line.description || '',
        unit: prodObj?.baseUnit || line.unit || 'unit',
        orderedQty: ordered,
        receivedQty: effectiveReceived,
        remainingQty: remaining,
        quantityDelivered: isEditMode ? String(effectiveReceived) : String(remaining),
        qualityIssue: isEditMode ? Boolean(savedItem?.qualityIssue) : false,
        notes: isEditMode ? savedItem?.notes || '' : '',
      });
    }
  }

  return { rows: [...byProduct.values()], unlinkedLines };
}

export function RecordDeliveryModal({
  open,
  onClose,
  openPos = [],
  initialPoId = '',
  editingDeliveryId = null,
  onSuccess,
}) {
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [loadingPo, setLoadingPo] = useState(false);
  const [selectedPoId, setSelectedPoId] = useState('');
  const [poDetail, setPoDetail] = useState(null);
  const [existingDelivery, setExistingDelivery] = useState(null);
  const [rows, setRows] = useState([]);
  const [unlinkedLines, setUnlinkedLines] = useState([]);
  const [actualDeliveryDate, setActualDeliveryDate] = useState(todayIso);
  const [receiveIntoInventory, setReceiveIntoInventory] = useState(true);
  const [isCancelled, setIsCancelled] = useState(false);
  const [notes, setNotes] = useState('');

  const isEditMode = Boolean(existingDelivery && existingDelivery.deliveryStatus === 'partial');
  const inventoryLocked = Boolean(isEditMode && existingDelivery?.receivedIntoInventory);

  const loadPoContext = useCallback(
    async (poId) => {
      if (!poId) {
        setPoDetail(null);
        setExistingDelivery(null);
        setRows([]);
        setUnlinkedLines([]);
        return;
      }
      setLoadingPo(true);
      try {
        const res = await procurementApi.getPurchaseOrder(poId);
        const po = res.purchaseOrder;
        const del = po?.delivery?.deliveryStatus === 'partial' ? po.delivery : null;
        setPoDetail(po);
        setExistingDelivery(del);
        const { rows: nextRows, unlinkedLines: nextUnlinked } = buildPoDeliveryRows(
          po,
          del,
          Boolean(del),
        );
        setRows(nextRows);
        setUnlinkedLines(nextUnlinked);
        if (del) {
          setActualDeliveryDate(
            del.actualDeliveryDate
              ? new Date(del.actualDeliveryDate).toISOString().slice(0, 10)
              : todayIso(),
          );
          setReceiveIntoInventory(Boolean(del.receivedIntoInventory));
          setNotes(del.notes || '');
          setIsCancelled(false);
        } else {
          setActualDeliveryDate(todayIso());
          setReceiveIntoInventory(true);
          setNotes('');
          setIsCancelled(false);
        }
      } catch (err) {
        toast.error(err.message);
      } finally {
        setLoadingPo(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    if (!open) return;
    setIsCancelled(false);
    if (editingDeliveryId) {
      setLoadingPo(true);
      procurementApi
        .getDelivery(editingDeliveryId)
        .then(async (res) => {
          const del = res.delivery;
          const poId = del?.purchaseOrder?.id || del?.purchaseOrderId?._id || del?.purchaseOrderId || '';
          setSelectedPoId(String(poId));
          if (poId) await loadPoContext(String(poId));
        })
        .catch((err) => {
          toast.error(err.message);
          setLoadingPo(false);
        });
      return;
    }

    const startPoId = initialPoId || '';
    setSelectedPoId(startPoId);
    setActualDeliveryDate(todayIso());
    setReceiveIntoInventory(true);
    setNotes('');
    if (startPoId) {
      loadPoContext(startPoId);
    } else {
      setPoDetail(null);
      setExistingDelivery(null);
      setRows([]);
      setUnlinkedLines([]);
    }
  }, [open, editingDeliveryId, initialPoId, loadPoContext, toast]);

  function updateRow(productId, patch) {
    setRows((prev) => prev.map((r) => (r.productId === productId ? { ...r, ...patch } : r)));
  }

  function fillAllRemaining() {
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        quantityDelivered: String(isEditMode ? r.orderedQty : r.remainingQty),
      })),
    );
  }

  const summary = useMemo(() => {
    let orderedTotal = 0;
    let resultingTotal = 0;
    for (const r of rows) {
      const entered = Math.max(0, Number(r.quantityDelivered || 0));
      orderedTotal += r.orderedQty;
      resultingTotal += isEditMode ? entered : r.receivedQty + entered;
    }
    orderedTotal = Number(orderedTotal.toFixed(4));
    resultingTotal = Number(resultingTotal.toFixed(4));
    const remainingTotal = Math.max(0, Number((orderedTotal - resultingTotal).toFixed(4)));
    const allComplete = rows.length > 0 && remainingTotal <= 1e-6 && unlinkedLines.length === 0;
    const previewStatus = isCancelled ? 'cancelled' : allComplete ? 'received' : 'partial';
    return { orderedTotal, resultingTotal, remainingTotal, previewStatus };
  }, [rows, unlinkedLines.length, isEditMode, isCancelled]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!selectedPoId || rows.length === 0) return;

    const deliveredItems = rows.map((r) => ({
      productId: r.productId,
      quantityDelivered: isCancelled ? (isEditMode ? Number(r.receivedQty || 0) : 0) : Number(r.quantityDelivered || 0),
      qualityIssue: Boolean(r.qualityIssue),
      notes: String(r.notes || '').trim(),
    }));

    if (!isCancelled) {
      const invalidRow = rows.find((r, i) => {
        const val = deliveredItems[i].quantityDelivered;
        const maxAllowed = isEditMode ? r.orderedQty : r.remainingQty;
        return !Number.isFinite(val) || val < 0 || val > maxAllowed + 1e-6;
      });
      if (invalidRow) {
        const maxAllowed = isEditMode ? invalidRow.orderedQty : invalidRow.remainingQty;
        toast.error(
          `Quantity for ${invalidRow.sku || invalidRow.name} must be between 0 and ${maxAllowed}.`,
        );
        return;
      }
      if (deliveredItems.every((i) => i.quantityDelivered <= 0)) {
        toast.error('Enter a delivered quantity greater than 0 for at least one ordered product.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (isEditMode && existingDelivery?.id) {
        await procurementApi.updateDelivery(existingDelivery.id, {
          actualDeliveryDate,
          deliveredItems,
          receiveIntoInventory,
          isCancelled,
          notes,
        });
        toast.success('Partial delivery updated and supplier metrics refreshed');
      } else {
        const res = await procurementApi.recordDelivery({
          purchaseOrderId: selectedPoId,
          actualDeliveryDate,
          deliveredItems,
          receiveIntoInventory,
          isCancelled,
          notes,
        });
        toast.success(
          res.updated
            ? 'Existing partial delivery updated (no duplicate created)'
            : 'Delivery recorded and supplier metrics updated',
        );
      }
      onClose();
      onSuccess?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const selectablePos = useMemo(() => {
    if (poDetail && !openPos.some((p) => p.id === poDetail.id)) {
      return [poDetail, ...openPos];
    }
    return openPos;
  }, [openPos, poDetail]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditMode && poDetail ? `Edit Partial Delivery: ${poDetail.orderNumber}` : 'Record Supplier Delivery'}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {!editingDeliveryId && openPos.length === 0 && (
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

        {isEditMode && (
          <p
            className="text-xs rounded-lg border px-3 py-2 m-0"
            style={{
              background: 'var(--info-bg)',
              color: 'var(--info-text)',
              borderColor: 'var(--info-border)',
            }}
          >
            Editing the single partial delivery record for <strong>{poDetail?.orderNumber}</strong> (Rev {existingDelivery?.revision || 1}). Adjust cumulative delivered quantities below — no duplicate record will be created.
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Purchase Order (Confirmed / Partial)" htmlFor="del-po" required>
            <Select
              id="del-po"
              value={selectedPoId}
              disabled={Boolean(editingDeliveryId)}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedPoId(nextId);
                loadPoContext(nextId);
              }}
              required
            >
              <option value="">Select PO...</option>
              {selectablePos.map((po) => (
                <option key={po.id} value={po.id}>
                  {po.orderNumber} — {po.supplier?.name || 'Supplier'} ({po.status === 'partially_received' ? 'Partial' : 'Confirmed'})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Actual Delivery Date" htmlFor="del-date" required>
            <Input
              id="del-date"
              type="date"
              value={actualDeliveryDate}
              onChange={(e) => setActualDeliveryDate(e.target.value)}
              required
            />
          </Field>
        </div>

        {loadingPo && (
          <p className="text-xs m-0 py-4 text-center" style={{ color: 'var(--text-muted)' }}>
            Loading ordered items from Purchase Order...
          </p>
        )}

        {!loadingPo && selectedPoId && rows.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide m-0" style={{ color: 'var(--text-muted)' }}>
                  Ordered Products on {poDetail?.orderNumber} ({rows.length})
                </h2>
                <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  Only products ordered on this Purchase Order can be received.
                </p>
              </div>
              <Button type="button" size="sm" variant="subtle" onClick={fillAllRemaining} disabled={isCancelled}>
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {isEditMode ? 'Set All to Ordered' : 'Fill Remaining'}
              </Button>
            </div>

            <div className="ss-table-wrapper">
              <table className="ss-table ss-table-compact ss-table-responsive">
                <caption className="visually-hidden">Ordered products for delivery</caption>
                <thead>
                  <tr>
                    <th scope="col">Product</th>
                    <th scope="col" style={{ textAlign: 'end' }}>Ordered</th>
                    <th scope="col" style={{ textAlign: 'end' }}>Prev. Recv.</th>
                    <th scope="col" style={{ textAlign: 'end' }}>Remaining</th>
                    <th scope="col" style={{ textAlign: 'end' }}>
                      {isEditMode ? 'Total Delivered' : 'Qty Delivered'}
                    </th>
                    <th scope="col">Quality Issue</th>
                    <th scope="col">Item Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, idx) => {
                    const maxAllowed = isEditMode ? r.orderedQty : r.remainingQty;
                    return (
                      <tr key={r.productId}>
                        <th scope="row" data-label="Product">
                          <div>
                            {r.sku && (
                              <span className="font-mono-data text-xs block" style={{ color: 'var(--brand)' }}>
                                {r.sku}
                              </span>
                            )}
                            <span className="text-xs">{r.name}</span>
                          </div>
                        </th>
                        <td data-label="Ordered" style={{ textAlign: 'end' }}>
                          <span className="tabular-nums whitespace-nowrap">{r.orderedQty} {r.unit}</span>
                        </td>
                        <td data-label="Prev. Recv." style={{ textAlign: 'end' }}>
                          <span className="tabular-nums">{r.receivedQty}</span>
                        </td>
                        <td data-label="Remaining" style={{ textAlign: 'end' }}>
                          <span className="tabular-nums">{r.remainingQty}</span>
                        </td>
                        <td data-label={isEditMode ? 'Total Delivered' : 'Qty Delivered'} style={{ textAlign: 'end' }}>
                          <Input
                            id={`del-qty-${idx}`}
                            aria-label={`${isEditMode ? 'Total delivered' : 'Quantity delivered'} for ${r.sku || r.name}`}
                            type="number"
                            min="0"
                            max={maxAllowed}
                            step="any"
                            disabled={isCancelled || (!isEditMode && r.remainingQty <= 0)}
                            value={r.quantityDelivered}
                            onChange={(e) => updateRow(r.productId, { quantityDelivered: e.target.value })}
                            className="min-w-[84px] max-w-[100px] min-h-[34px] py-1 text-right tabular-nums ml-auto"
                            required={!isCancelled}
                          />
                        </td>
                        <td data-label="Quality Issue">
                          <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={r.qualityIssue}
                              disabled={isCancelled}
                              aria-label={`Quality issue for ${r.sku || r.name}`}
                              onChange={(e) => updateRow(r.productId, { qualityIssue: e.target.checked })}
                            />
                            <span>Issue</span>
                          </label>
                        </td>
                        <td data-label="Item Notes">
                          <Input
                            aria-label={`Notes for ${r.sku || r.name}`}
                            value={r.notes}
                            disabled={isCancelled}
                            onChange={(e) => updateRow(r.productId, { notes: e.target.value })}
                            placeholder="Optional"
                            className="min-w-[120px] min-h-[34px] py-1 text-xs"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {unlinkedLines.length > 0 && (
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
                Non-catalog line items (not tracked in inventory): {unlinkedLines.map((u) => `${u.description} (${u.orderedQty} ${u.unit})`).join(', ')}.
              </p>
            )}

            <Card className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs" style={{ background: 'var(--bg-subtle)' }}>
              <div className="flex flex-wrap items-center gap-4">
                <span>
                  <span style={{ color: 'var(--text-muted)' }}>Ordered: </span>
                  <strong className="tabular-nums">{summary.orderedTotal}</strong>
                </span>
                <span>
                  <span style={{ color: 'var(--text-muted)' }}>After Save: </span>
                  <strong className="tabular-nums">{summary.resultingTotal}</strong>
                </span>
                <span>
                  <span style={{ color: 'var(--text-muted)' }}>Remaining: </span>
                  <strong className="tabular-nums">{summary.remainingTotal}</strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span style={{ color: 'var(--text-muted)' }}>Resulting Status:</span>
                {summary.previewStatus === 'received' ? (
                  <Badge tone="success">Complete</Badge>
                ) : (
                  <StatusBadge status={summary.previewStatus} />
                )}
              </div>
            </Card>
          </div>
        )}

        {!loadingPo && selectedPoId && rows.length === 0 && (
          <p className="text-xs m-0 rounded-lg border px-3 py-2" style={{ borderColor: 'var(--warning-border)', background: 'var(--warning-bg)', color: 'var(--warning-text)' }}>
            This purchase order has no catalog-linked products to receive.
          </p>
        )}

        <Field label="Delivery Notes (optional)" htmlFor="del-notes">
          <Input
            id="del-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Challan number or inspection remarks"
          />
        </Field>

        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              id="del-receive"
              type="checkbox"
              checked={receiveIntoInventory}
              disabled={inventoryLocked || isCancelled}
              onChange={(e) => setReceiveIntoInventory(e.target.checked)}
            />
            <span>
              {inventoryLocked
                ? 'Inventory posted — quantity edits apply receipt/adjustment deltas automatically'
                : 'Post receipt movement into inventory atomically'}
            </span>
          </label>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              id="del-cancel"
              type="checkbox"
              checked={isCancelled}
              onChange={(e) => setIsCancelled(e.target.checked)}
            />
            <span style={{ color: isCancelled ? 'var(--danger-text)' : 'var(--text-secondary)' }}>
              Mark delivery &amp; PO as cancelled{inventoryLocked ? ' (reverses posted stock)' : ''}
            </span>
          </label>
        </div>

        {isEditMode && existingDelivery && (
          <DeliveryRevisionsPanel delivery={existingDelivery} title="Previous Delivery Revisions" />
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            disabled={!selectedPoId || loadingPo || rows.length === 0}
            loading={submitting}
          >
            {isEditMode ? 'Update Delivery' : 'Save Delivery'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
