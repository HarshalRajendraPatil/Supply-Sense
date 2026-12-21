import { formatCurrency, formatDate } from '../../utils/format.js';
import { Button, Card, DataTable, Modal, StatusBadge } from '../../components/ui/index.js';
import { InvoicePoComparisonCard } from './InvoicePoComparisonCard.jsx';

export function InvoiceDetailModal({
  invoice,
  timezone = 'Asia/Kolkata',
  canApprove = false,
  onApprove,
  onClose,
}) {
  return (
    <Modal
      open={Boolean(invoice)}
      onClose={onClose}
      title={invoice ? `Invoice: ${invoice.invoiceNumber}` : 'Invoice Details'}
      size="lg"
    >
      {invoice && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Supplier</p>
              <p className="text-sm font-semibold m-0">{invoice.supplier?.name || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Invoice Date</p>
              <p className="text-sm font-semibold m-0">{formatDate(invoice.invoiceDate, timezone)}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Payment Terms</p>
              <p className="text-sm font-semibold m-0">{invoice.paymentTerms || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Approval</p>
              <StatusBadge status={invoice.approvalStatus} />
            </Card>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <Card className="p-3">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Linked PO</p>
              <p className="m-0 mt-0.5 font-mono-data font-medium">{invoice.purchaseOrder?.orderNumber || 'Not linked'}</p>
            </Card>
            <Card className="p-3">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Supplier Tax ID</p>
              <p className="m-0 mt-0.5 font-mono-data font-medium">{invoice.supplierTaxId || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>Source Document</p>
              <p className="m-0 mt-0.5 font-medium truncate">{invoice.document?.originalFileName || 'Manual entry'}</p>
            </Card>
          </div>

          {invoice.poComparison && (
            <InvoicePoComparisonCard comparison={invoice.poComparison} />
          )}

          <DataTable
            caption="Invoice line items"
            compact
            defaultPageSize={10}
            searchPlaceholder="Search invoice items..."
            rowKey={(r, idx) => r._id || `${r.description}-${idx}`}
            columns={[
              {
                key: 'description',
                label: 'Item',
                sortValue: (r) => `${r.productId?.sku || ''} ${r.description || ''}`,
                render: (r) => (
                  <div>
                    {r.productId?.sku && (
                      <span className="font-mono-data text-xs block" style={{ color: 'var(--brand)' }}>
                        {r.productId.sku}
                      </span>
                    )}
                    <span>{r.description}</span>
                  </div>
                ),
              },
              { key: 'quantity', label: 'Qty', align: 'right', render: (r) => `${r.quantity} ${r.unit || 'unit'}` },
              { key: 'unitPriceMinor', label: 'Unit Price', align: 'right', render: (r) => formatCurrency(r.unitPriceMinor, invoice.currency) },
              { key: 'discountPercent', label: 'Disc %', align: 'right', render: (r) => `${r.discountPercent || 0}%` },
              { key: 'taxPercent', label: 'Tax %', align: 'right', render: (r) => `${r.taxPercent || 0}%` },
              { key: 'lineTotalMinor', label: 'Line Total', align: 'right', render: (r) => formatCurrency(r.lineTotalMinor, invoice.currency) },
            ]}
            rows={invoice.lineItems || []}
          />

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="text-xs space-y-1 max-w-md" style={{ color: 'var(--text-muted)' }}>
              {invoice.approvedBy && (
                <p className="m-0">
                  Approved by <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{invoice.approvedBy.name || invoice.approvedBy.email}</span>
                  {invoice.approvedAt ? ` on ${formatDate(invoice.approvedAt, timezone)}` : ''}
                </p>
              )}
              {invoice.notes && (
                <p className="m-0 whitespace-pre-line">
                  <span className="font-medium" style={{ color: 'var(--text-primary)' }}>Notes:</span> {invoice.notes}
                </p>
              )}
            </div>

            <Card className="p-3.5 min-w-[220px] space-y-1 text-sm">
              <div className="flex justify-between gap-4">
                <span style={{ color: 'var(--text-muted)' }}>Subtotal</span>
                <span className="font-mono-data tabular-nums">{formatCurrency(invoice.subtotalMinor, invoice.currency)}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span style={{ color: 'var(--text-muted)' }}>Tax</span>
                <span className="font-mono-data tabular-nums">{formatCurrency(invoice.taxMinor, invoice.currency)}</span>
              </div>
              <div className="flex justify-between gap-4 font-semibold border-t pt-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <span>Total</span>
                <span className="font-mono-data tabular-nums">{formatCurrency(invoice.totalAmountMinor, invoice.currency)}</span>
              </div>
            </Card>
          </div>

          {canApprove && ['pending_review', 'duplicate_flagged'].includes(invoice.approvalStatus) && (
            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <Button
                variant="danger"
                onClick={async () => {
                  const ok = await onApprove?.(invoice.id, 'rejected');
                  if (ok !== false) onClose();
                }}
              >
                Reject Invoice
              </Button>
              <Button
                onClick={async () => {
                  const ok = await onApprove?.(invoice.id, 'approved');
                  if (ok !== false) onClose();
                }}
              >
                Approve Invoice
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
