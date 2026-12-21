import { Archive, Printer, RotateCcw, Truck } from 'lucide-react';
import { formatCurrency, formatDate } from '../../utils/format.js';
import { Badge, Button, Card, DataTable, Modal, StatusBadge } from '../../components/ui/index.js';
import { DeliveryRevisionsPanel } from './DeliveryRevisionsPanel.jsx';
import { PrintablePurchaseOrder } from './PrintablePurchaseOrder.jsx';

function getItemDeliveryStatus(line, poStatus) {
  if (line.deliveryStatus) return line.deliveryStatus;
  const ordered = Number(line.quantity || 0);
  const received = Number(line.receivedQuantity || 0);
  if (ordered > 0 && received >= ordered - 1e-6) return 'received';
  if (poStatus === 'cancelled') return 'cancelled';
  if (received > 0) return 'partially_received';
  return 'pending';
}

export function PurchaseOrderDetailModal({
  po,
  organization = null,
  timezone = 'Asia/Kolkata',
  canWrite = false,
  onReceiveDelivery,
  onArchive,
  onRestore,
  onClose,
}) {
  const lineItems = (po?.lineItems || []).map((line) => {
    const ordered = Number(line.quantity || 0);
    const received = Number(line.receivedQuantity || 0);
    const remaining = line.remainingQuantity !== undefined
      ? Number(line.remainingQuantity)
      : Math.max(0, Number((ordered - received).toFixed(4)));
    return {
      ...line,
      receivedQuantity: received,
      remainingQuantity: remaining,
      itemDeliveryStatus: getItemDeliveryStatus(line, po?.status),
    };
  });

  const canReceive = Boolean(
    po && canWrite && !po.isArchived && ['confirmed', 'partially_received'].includes(po.status),
  );
  const canArchive = Boolean(po && canWrite && !po.isArchived && po.status === 'received');
  const canRestore = Boolean(po && canWrite && po.isArchived);

  return (
    <Modal open={Boolean(po)} onClose={onClose} title={po ? `Purchase Order: ${po.orderNumber}` : 'Purchase Order'} size="lg">
      {po && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Supplier</p>
              <p className="text-sm font-semibold m-0">{po.supplier?.name || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Warehouse</p>
              <p className="text-sm font-semibold m-0">{po.warehouse?.name || po.warehouse?.code || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Promised Date</p>
              <p className="text-sm font-semibold m-0">{formatDate(po.promisedDeliveryDate, timezone)}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0 mb-1" style={{ color: 'var(--text-muted)' }}>PO Status</p>
              <div className="flex items-center gap-1.5 flex-wrap">
                <StatusBadge status={po.status} />
                {po.isArchived && <Badge tone="pending">Archived</Badge>}
              </div>
            </Card>
          </div>

          {po.delivery && (
            <Card className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs" style={{ background: 'var(--bg-subtle)' }}>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>Delivery Record:</span>
                <StatusBadge status={po.delivery.deliveryStatus} />
                <span style={{ color: 'var(--text-muted)' }}>
                  Actual: <strong style={{ color: 'var(--text-primary)' }}>{formatDate(po.delivery.actualDeliveryDate, timezone)}</strong>
                </span>
                <span style={{ color: 'var(--text-muted)' }}>
                  Delay: <strong className="tabular-nums" style={{ color: 'var(--text-primary)' }}>{po.delivery.delayDays || 0}d</strong>
                </span>
                <Badge tone={po.delivery.receivedIntoInventory ? 'success' : 'pending'} showIcon={false}>
                  {po.delivery.receivedIntoInventory ? 'Inventory Posted' : 'Inventory Not Posted'}
                </Badge>
              </div>
              <span className="font-mono-data" style={{ color: 'var(--text-muted)' }}>
                Rev {po.delivery.revision || 1}
              </span>
            </Card>
          )}

          {po.isArchived && (
            <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
              Archived{po.archivedAt ? ` on ${formatDate(po.archivedAt, timezone)}` : ''}
              {po.archivedBy?.name ? ` by ${po.archivedBy.name}` : ''}.
            </p>
          )}

          <DataTable
            caption="Purchase order line items"
            compact
            defaultPageSize={10}
            searchPlaceholder="Search PO items..."
            rowKey={(r, idx) => r._id || `${r.description}-${idx}`}
            columns={[
              {
                key: 'description',
                label: 'Item',
                sortValue: (r) => `${r.productId?.sku || ''} ${r.description || ''}`,
                render: (r) => (
                  <div>
                    {r.productId?.sku && <span className="font-mono-data text-xs block" style={{ color: 'var(--brand)' }}>{r.productId.sku}</span>}
                    <span>{r.description}</span>
                  </div>
                ),
              },
              {
                key: 'quantity',
                label: 'Ordered',
                align: 'right',
                render: (r) => <span className="tabular-nums whitespace-nowrap">{r.quantity} {r.unit || ''}</span>,
              },
              {
                key: 'receivedQuantity',
                label: 'Delivered',
                align: 'right',
                render: (r) => {
                  const pct = r.quantity > 0 ? Math.min(100, Math.round((r.receivedQuantity / r.quantity) * 100)) : 0;
                  return (
                    <div className="flex flex-col items-end gap-1">
                      <span className="tabular-nums font-medium">{r.receivedQuantity}</span>
                      <progress
                        value={pct}
                        max={100}
                        aria-label={`${r.description} delivery progress`}
                        className="h-1.5 w-14 accent-[var(--brand)]"
                      />
                    </div>
                  );
                },
              },
              {
                key: 'remainingQuantity',
                label: 'Remaining',
                align: 'right',
                render: (r) => <span className="tabular-nums">{r.remainingQuantity}</span>,
              },
              {
                key: 'itemDeliveryStatus',
                label: 'Delivery Status',
                render: (r) => <StatusBadge status={r.itemDeliveryStatus} />,
              },
              { key: 'unitPriceMinor', label: 'Unit Price', align: 'right', render: (r) => formatCurrency(r.unitPriceMinor, po.currency) },
              { key: 'taxPercent', label: 'Tax %', align: 'right', render: (r) => `${r.taxPercent || 0}%` },
              { key: 'lineTotalMinor', label: 'Line Total', align: 'right', render: (r) => formatCurrency(r.lineTotalMinor, po.currency) },
            ]}
            rows={lineItems}
          />

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-2 text-xs max-w-md" style={{ color: 'var(--text-muted)' }}>
              {po.notes && (
                <p className="m-0 whitespace-pre-line">
                  <span className="font-medium" style={{ color: 'var(--text-primary)' }}>Notes:</span> {po.notes}
                </p>
              )}
              {po.invoices?.length > 0 && (
                <div className="space-y-1">
                  <p className="m-0 font-semibold" style={{ color: 'var(--text-secondary)' }}>Linked Invoices</p>
                  <div className="flex flex-wrap gap-1.5">
                    {po.invoices.map((inv) => (
                      <Badge key={inv.id} tone="info" showIcon={false}>
                        {inv.invoiceNumber} · {formatCurrency(inv.totalAmountMinor, inv.currency)}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <Card className="p-3.5 min-w-[220px] space-y-1 text-sm">
              <div className="flex justify-between gap-4">
                <span style={{ color: 'var(--text-muted)' }}>Subtotal</span>
                <span className="font-mono-data tabular-nums">{formatCurrency(po.subtotalMinor, po.currency)}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span style={{ color: 'var(--text-muted)' }}>Tax</span>
                <span className="font-mono-data tabular-nums">{formatCurrency(po.taxMinor, po.currency)}</span>
              </div>
              <div className="flex justify-between gap-4 font-semibold border-t pt-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <span>Total</span>
                <span className="font-mono-data tabular-nums">{formatCurrency(po.totalAmountMinor, po.currency)}</span>
              </div>
            </Card>
          </div>

          {po.delivery && (
            <DeliveryRevisionsPanel delivery={po.delivery} timezone={timezone} />
          )}

          <div className="flex flex-wrap justify-between items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <Button
              variant="secondary"
              onClick={() => window.print()}
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print PO
            </Button>

            <div className="flex flex-wrap justify-end gap-2">
              {canReceive && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    onClose?.();
                    onReceiveDelivery?.(po);
                  }}
                >
                  <Truck className="h-4 w-4" aria-hidden="true" />
                  {po.status === 'partially_received' ? 'Edit Partial Delivery' : 'Record Delivery'}
                </Button>
              )}
              {canArchive && (
                <Button
                  variant="secondary"
                  onClick={async () => {
                    const ok = await onArchive?.(po.id);
                    if (ok !== false) onClose?.();
                  }}
                >
                  <Archive className="h-4 w-4" aria-hidden="true" />
                  Archive PO
                </Button>
              )}
              {canRestore && (
                <Button
                  variant="secondary"
                  onClick={async () => {
                    const ok = await onRestore?.(po.id);
                    if (ok !== false) onClose?.();
                  }}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Restore PO
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
      {po && <PrintablePurchaseOrder po={po} organization={organization || { timezone }} />}
    </Modal>
  );
}
