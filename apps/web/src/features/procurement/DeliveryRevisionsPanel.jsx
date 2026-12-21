import { History } from 'lucide-react';
import { formatDate, formatDateTime } from '../../utils/format.js';
import { Badge, Card, Modal, StatusBadge } from '../../components/ui/index.js';

const EVENT_META = {
  initial_receipt: { label: 'Initial Receipt', tone: 'info' },
  partial_addition: { label: 'Additional Shipment', tone: 'success' },
  edit: { label: 'Revision Edit', tone: 'warning' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};

function formatDelta(val) {
  const n = Number(val || 0);
  if (n > 0) return `+${n}`;
  return String(n);
}

export function DeliveryRevisionsPanel({
  delivery,
  timezone = 'Asia/Kolkata',
  title = 'Delivery Revision History',
}) {
  const revisions = Array.isArray(delivery?.revisionHistory) ? delivery.revisionHistory : [];
  if (!delivery || revisions.length === 0) return null;

  // Chronological newest-first so latest shipment sits right at the top
  const ordered = [...revisions].sort((a, b) => Number(b.revision || 0) - Number(a.revision || 0));

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide m-0 inline-flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          {title} ({ordered.length})
        </h3>
        <span className="text-xs font-mono-data" style={{ color: 'var(--text-muted)' }}>
          Current: Rev {delivery.revision || ordered[0].revision}
        </span>
      </div>

      <div className="space-y-2.5">
        {ordered.map((rev) => {
          const meta = EVENT_META[rev.eventType] || { label: rev.eventType, tone: 'pending' };
          return (
            <Card key={rev.revision} className="p-3 space-y-2" style={{ background: 'var(--surface-sunken)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-data text-xs font-semibold px-2 py-0.5 rounded border" style={{ borderColor: 'var(--border)', background: 'var(--bg-surface)' }}>
                    Rev {rev.revision}
                  </span>
                  <Badge tone={meta.tone} showIcon={false}>{meta.label}</Badge>
                  <StatusBadge status={rev.deliveryStatus} />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span style={{ color: 'var(--text-muted)' }}>
                    Delivery Date:{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {formatDate(rev.actualDeliveryDate, timezone)}
                    </strong>
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    Qty Change:{' '}
                    <strong
                      className="font-mono-data tabular-nums"
                      style={{
                        color:
                          rev.totalDelta > 0
                            ? 'var(--success-text)'
                            : rev.totalDelta < 0
                              ? 'var(--danger-text)'
                              : 'var(--text-primary)',
                      }}
                    >
                      {formatDelta(rev.totalDelta)}
                    </strong>
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    Cumulative:{' '}
                    <strong className="font-mono-data tabular-nums" style={{ color: 'var(--text-primary)' }}>
                      {rev.totalCumulative}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {rev.recordedAt && <span>Recorded: {formatDateTime(rev.recordedAt, timezone)}</span>}
                {rev.recordedBy?.name && <span>By: {rev.recordedBy.name}</span>}
                <span>Inventory: {rev.receivedIntoInventory ? 'Posted' : 'Not posted'}</span>
                {rev.notes && <span className="italic">Note: {rev.notes}</span>}
              </div>

              {rev.items?.length > 0 && (
                <div className="ss-table-wrapper">
                  <table className="ss-table ss-table-compact">
                    <caption className="visually-hidden">Revision {rev.revision} item breakdown</caption>
                    <thead>
                      <tr>
                        <th scope="col">Product</th>
                        <th scope="col" style={{ textAlign: 'end' }}>Prev Qty</th>
                        <th scope="col" style={{ textAlign: 'end' }}>Received / Δ</th>
                        <th scope="col" style={{ textAlign: 'end' }}>Cumulative</th>
                        <th scope="col">Quality</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rev.items.map((item, idx) => (
                        <tr key={`${rev.revision}-${item.productId}-${idx}`}>
                          <th scope="row">
                            {item.product?.sku && (
                              <span className="font-mono-data text-xs mr-1.5" style={{ color: 'var(--brand)' }}>
                                {item.product.sku}
                              </span>
                            )}
                            <span className="text-xs font-normal">
                              {item.product?.canonicalName || item.notes || item.productId}
                            </span>
                          </th>
                          <td style={{ textAlign: 'end' }} className="tabular-nums text-xs">
                            {item.previousQuantity}
                          </td>
                          <td
                            style={{
                              textAlign: 'end',
                              color:
                                item.quantityDelta > 0
                                  ? 'var(--success-text)'
                                  : item.quantityDelta < 0
                                    ? 'var(--danger-text)'
                                    : 'var(--text-muted)',
                            }}
                            className="font-mono-data tabular-nums text-xs font-semibold"
                          >
                            {formatDelta(item.quantityDelta)}
                          </td>
                          <td style={{ textAlign: 'end' }} className="font-mono-data tabular-nums text-xs">
                            {item.cumulativeQuantity} {item.product?.baseUnit || ''}
                          </td>
                          <td className="text-xs">
                            {item.qualityIssue ? (
                              <Badge tone="danger" showIcon={false}>Issue</Badge>
                            ) : (
                              <span style={{ color: 'var(--text-muted)' }}>OK</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

export function DeliveryRevisionsModal({ delivery, timezone = 'Asia/Kolkata', onClose }) {
  const poLabel = delivery?.purchaseOrder?.orderNumber || 'Delivery';
  return (
    <Modal
      open={Boolean(delivery)}
      onClose={onClose}
      title={`Delivery Revisions: ${poLabel}`}
      size="lg"
    >
      {delivery && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <Card className="p-3">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Supplier</p>
              <p className="m-0 mt-0.5 text-sm font-semibold">{delivery.supplier?.name || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Promised Date</p>
              <p className="m-0 mt-0.5 text-sm font-semibold">{formatDate(delivery.promisedDeliveryDate, timezone)}</p>
            </Card>
            <Card className="p-3">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Total Delivered</p>
              <p className="m-0 mt-0.5 text-sm font-semibold font-mono-data tabular-nums">
                {delivery.deliveredTotal ?? 0} / {delivery.orderedTotal ?? 0}
              </p>
            </Card>
            <Card className="p-3">
              <p className="m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Status</p>
              <StatusBadge status={delivery.deliveryStatus} />
            </Card>
          </div>
          <DeliveryRevisionsPanel delivery={delivery} timezone={timezone} />
        </div>
      )}
    </Modal>
  );
}
