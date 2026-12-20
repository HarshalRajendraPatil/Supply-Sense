import { formatCurrency, formatDate } from '../../utils/format.js';
import { Card, DataTable, Modal, StatusBadge } from '../../components/ui/index.js';

export function PurchaseOrderDetailModal({ po, timezone = 'Asia/Kolkata', onClose }) {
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
              <p className="text-xs m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Status</p>
              <StatusBadge status={po.status} />
            </Card>
          </div>

          <DataTable
            caption="Purchase order line items"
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
              { key: 'quantity', label: 'Ordered', align: 'right' },
              { key: 'receivedQuantity', label: 'Received', align: 'right', render: (r) => r.receivedQuantity || 0 },
              { key: 'unitPriceMinor', label: 'Unit Price', align: 'right', render: (r) => formatCurrency(r.unitPriceMinor, po.currency) },
              { key: 'taxPercent', label: 'Tax %', align: 'right', render: (r) => `${r.taxPercent || 0}%` },
              { key: 'lineTotalMinor', label: 'Line Total', align: 'right', render: (r) => formatCurrency(r.lineTotalMinor, po.currency) },
            ]}
            rows={po.lineItems || []}
          />

          <div className="flex justify-end">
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
        </div>
      )}
    </Modal>
  );
}
