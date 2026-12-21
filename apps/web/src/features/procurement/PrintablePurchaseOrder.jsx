import { createPortal } from 'react-dom';
import { formatCurrency, formatDate, humanizeLabel } from '../../utils/format.js';

const STATUS_STYLES = {
  draft: { bg: '#f1f5f9', color: '#334155', border: '#cbd5e1' },
  sent: { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  confirmed: { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  partially_received: { bg: '#fffbeb', color: '#b45309', border: '#fde68a' },
  received: { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' },
  cancelled: { bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' },
};

/**
 * Print-only Purchase Order rendered into document.body via portal.
 * Uses explicit light-mode hex tokens so printing always yields crisp white paper
 * regardless of whether the user has light or dark mode active.
 */
export function PrintablePurchaseOrder({ po, organization }) {
  if (!po || typeof document === 'undefined') return null;

  const timezone = organization?.timezone || 'Asia/Kolkata';
  const statusStyle = STATUS_STYLES[po.status] || STATUS_STYLES.draft;
  const lineItems = po.lineItems || [];
  const totalDiscountMinor = lineItems.reduce((sum, l) => {
    const gross = Number(l.quantity || 0) * Number(l.unitPriceMinor || 0);
    return sum + Math.round(gross * (Number(l.discountPercent || 0) / 100));
  }, 0);
  const revisions = Array.isArray(po.delivery?.revisionHistory) ? po.delivery.revisionHistory : [];

  const content = (
    <div
      className="ss-print-po-root"
      data-testid="printable-purchase-order"
      style={{
        background: '#ffffff',
        color: '#0f172a',
        fontFamily: '"Inter", system-ui, -apple-system, sans-serif',
        fontSize: '12px',
        lineHeight: 1.45,
        padding: '16px 20px',
      }}
    >
      {/* Top Teal Accent Bar */}
      <div style={{ height: '6px', background: '#0f766e', borderRadius: '3px 3px 0 0', marginBottom: '20px' }} />

      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '24px',
          paddingBottom: '18px',
          borderBottom: '2px solid #e2e8f0',
          marginBottom: '20px',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
            <div
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '7px',
                background: '#0f766e',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '14px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                letterSpacing: '-0.02em',
              }}
            >
              SS
            </div>
            <div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#0f172a', lineHeight: 1.1 }}>
                {organization?.name || 'SupplySense'}
              </div>
              <div style={{ fontSize: '10px', color: '#64748b', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                Procurement &amp; Supply Chain
              </div>
            </div>
          </div>
          <div style={{ fontSize: '11px', color: '#475569', marginTop: '6px' }}>
            Currency: <strong>{po.currency}</strong>
            {organization?.timezone ? ` · Timezone: ${organization.timezone}` : ''}
          </div>
        </div>

        <div style={{ textAlign: 'right' }}>
          <div
            style={{
              fontSize: '22px',
              fontWeight: 800,
              letterSpacing: '0.06em',
              color: '#0f766e',
              textTransform: 'uppercase',
            }}
          >
            Purchase Order
          </div>
          <div
            style={{
              fontFamily: '"JetBrains Mono", ui-monospace, monospace',
              fontSize: '14px',
              fontWeight: 700,
              color: '#0f172a',
              marginTop: '4px',
            }}
          >
            {po.orderNumber}
          </div>
          <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end', gap: '6px', alignItems: 'center' }}>
            <span
              style={{
                display: 'inline-block',
                padding: '2px 10px',
                borderRadius: '999px',
                fontSize: '10px',
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                background: statusStyle.bg,
                color: statusStyle.color,
                border: `1px solid ${statusStyle.border}`,
              }}
            >
              {humanizeLabel(po.status)}
            </span>
            {po.isArchived && (
              <span
                style={{
                  display: 'inline-block',
                  padding: '2px 8px',
                  borderRadius: '999px',
                  fontSize: '10px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  background: '#f1f5f9',
                  color: '#475569',
                  border: '1px solid #cbd5e1',
                }}
              >
                Archived
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Metadata strip */}
      <div
        className="ss-print-avoid-break"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: '12px',
          background: '#f8fafc',
          border: '1px solid #e2e8f0',
          borderRadius: '8px',
          padding: '12px 14px',
          marginBottom: '20px',
        }}
      >
        <div>
          <div style={{ fontSize: '9px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Order Date
          </div>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>
            {formatDate(po.orderDate, timezone)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: '9px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Promised Delivery
          </div>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>
            {formatDate(po.promisedDeliveryDate, timezone)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: '9px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Payment Terms
          </div>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>
            {po.supplier?.paymentTerms || 'Net 30'}
          </div>
        </div>
        <div>
          <div style={{ fontSize: '9px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Line Items
          </div>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>
            {lineItems.length} item{lineItems.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* Vendor & Ship-To Blocks */}
      <div
        className="ss-print-avoid-break"
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '16px',
          marginBottom: '22px',
        }}
      >
        <div style={{ border: '1px solid #cbd5e1', borderRadius: '8px', padding: '14px', background: '#ffffff' }}>
          <div
            style={{
              fontSize: '10px',
              fontWeight: 700,
              color: '#0f766e',
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              marginBottom: '6px',
              borderBottom: '1px solid #e2e8f0',
              paddingBottom: '4px',
            }}
          >
            Vendor / Supplier
          </div>
          <div style={{ fontSize: '14px', fontWeight: 700, color: '#0f172a' }}>
            {po.supplier?.name || '—'}
          </div>
          {po.supplier?.code && (
            <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: '11px', color: '#475569' }}>
              Code: {po.supplier.code}
            </div>
          )}
          {po.supplier?.contactName && <div style={{ color: '#334155', marginTop: '4px' }}>Attn: {po.supplier.contactName}</div>}
          {po.supplier?.address && <div style={{ color: '#334155' }}>{po.supplier.address}</div>}
          {po.supplier?.email && <div style={{ color: '#334155' }}>{po.supplier.email}</div>}
          {po.supplier?.phone && <div style={{ color: '#334155' }}>{po.supplier.phone}</div>}
          {po.supplier?.taxId && (
            <div style={{ color: '#475569', fontFamily: 'ui-monospace, monospace', fontSize: '11px', marginTop: '4px' }}>
              Tax ID: {po.supplier.taxId}
            </div>
          )}
        </div>

        <div style={{ border: '1px solid #cbd5e1', borderRadius: '8px', padding: '14px', background: '#ffffff' }}>
          <div
            style={{
              fontSize: '10px',
              fontWeight: 700,
              color: '#0f766e',
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              marginBottom: '6px',
              borderBottom: '1px solid #e2e8f0',
              paddingBottom: '4px',
            }}
          >
            Ship To / Warehouse
          </div>
          <div style={{ fontSize: '14px', fontWeight: 700, color: '#0f172a' }}>
            {po.warehouse?.name || '—'}
          </div>
          {po.warehouse?.code && (
            <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: '11px', color: '#475569' }}>
              Code: {po.warehouse.code}
            </div>
          )}
          {(po.warehouse?.address || po.warehouse?.location) && (
            <div style={{ color: '#334155', marginTop: '4px' }}>
              {po.warehouse.address || po.warehouse.location}
            </div>
          )}
          {po.createdBy?.name && (
            <div style={{ color: '#475569', fontSize: '11px', marginTop: '8px' }}>
              Buyer: <strong>{po.createdBy.name}</strong>
              {po.createdBy.email ? ` (${po.createdBy.email})` : ''}
            </div>
          )}
        </div>
      </div>

      {/* Line Items Table */}
      <table
        style={{
          width: '100%',
          borderCollapse: 'collapse',
          marginBottom: '20px',
          border: '1px solid #cbd5e1',
          fontSize: '11.5px',
        }}
      >
        <thead>
          <tr style={{ background: '#0f172a', color: '#ffffff' }}>
            <th style={{ padding: '9px 10px', textAlign: 'left', fontWeight: 600, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>#</th>
            <th style={{ padding: '9px 10px', textAlign: 'left', fontWeight: 600, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>SKU / Item Description</th>
            <th style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 600, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Qty</th>
            <th style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 600, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Unit Price</th>
            <th style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 600, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Disc</th>
            <th style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 600, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Tax</th>
            <th style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 600, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Line Total</th>
          </tr>
        </thead>
        <tbody>
          {lineItems.map((line, idx) => (
            <tr
              key={line._id || idx}
              className="ss-print-avoid-break"
              style={{
                background: idx % 2 === 1 ? '#f8fafc' : '#ffffff',
                borderBottom: '1px solid #e2e8f0',
              }}
            >
              <td style={{ padding: '8px 10px', color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>
                {idx + 1}
              </td>
              <td style={{ padding: '8px 10px' }}>
                {line.productId?.sku && (
                  <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: '10.5px', fontWeight: 700, color: '#0f766e' }}>
                    {line.productId.sku}
                  </div>
                )}
                <div style={{ color: '#0f172a', fontWeight: 500 }}>{line.description}</div>
              </td>
              <td style={{ padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {line.quantity} {line.unit || 'unit'}
              </td>
              <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'ui-monospace, monospace', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {formatCurrency(line.unitPriceMinor, po.currency)}
              </td>
              <td style={{ padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {line.discountPercent || 0}%
              </td>
              <td style={{ padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {line.taxPercent || 0}%
              </td>
              <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'ui-monospace, monospace', fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {formatCurrency(line.lineTotalMinor, po.currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Notes, Delivery Summary & Totals */}
      <div
        className="ss-print-avoid-break"
        style={{
          display: 'grid',
          gridTemplateColumns: '1.4fr 1fr',
          gap: '20px',
          alignItems: 'start',
          marginBottom: '26px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {po.notes && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px', background: '#f8fafc' }}>
              <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '4px' }}>
                Notes &amp; Instructions
              </div>
              <div style={{ fontSize: '11px', color: '#334155', whiteSpace: 'pre-line' }}>{po.notes}</div>
            </div>
          )}

          {revisions.length > 0 && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px', background: '#ffffff' }}>
              <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '6px' }}>
                Receipt Revisions ({revisions.length})
              </div>
              {revisions.map((r) => (
                <div key={r.revision} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', padding: '2px 0', borderBottom: '1px dashed #e2e8f0' }}>
                  <span>
                    <strong>Rev {r.revision}</strong> · {formatDate(r.actualDeliveryDate, timezone)} ({humanizeLabel(r.deliveryStatus)})
                  </span>
                  <span style={{ fontFamily: 'ui-monospace, monospace' }}>
                    {r.totalDelta >= 0 ? `+${r.totalDelta}` : r.totalDelta} (cum: {r.totalCumulative})
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ border: '1.5px solid #cbd5e1', borderRadius: '8px', overflow: 'hidden', background: '#f8fafc' }}>
          <div style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', color: '#334155' }}>
            <span>Subtotal (after discount)</span>
            <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 500 }}>
              {formatCurrency(po.subtotalMinor, po.currency)}
            </span>
          </div>
          {totalDiscountMinor > 0 && (
            <div style={{ padding: '8px 14px', display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', fontSize: '11px', color: '#64748b' }}>
              <span>Total Discounts Applied</span>
              <span style={{ fontFamily: 'ui-monospace, monospace' }}>
                −{formatCurrency(totalDiscountMinor, po.currency)}
              </span>
            </div>
          )}
          <div style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #cbd5e1', color: '#334155' }}>
            <span>Tax</span>
            <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 500 }}>
              {formatCurrency(po.taxMinor, po.currency)}
            </span>
          </div>
          <div
            style={{
              padding: '12px 14px',
              display: 'flex',
              justifyContent: 'space-between',
              background: '#0f766e',
              color: '#ffffff',
              fontSize: '14px',
              fontWeight: 700,
            }}
          >
            <span>Grand Total ({po.currency})</span>
            <span style={{ fontFamily: 'ui-monospace, monospace' }}>
              {formatCurrency(po.totalAmountMinor, po.currency)}
            </span>
          </div>
        </div>
      </div>

      {/* Signatures */}
      <div
        className="ss-print-avoid-break"
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '40px',
          marginTop: '36px',
          paddingTop: '12px',
        }}
      >
        <div>
          <div style={{ borderBottom: '1px solid #64748b', height: '32px', marginBottom: '6px' }} />
          <div style={{ fontSize: '11px', fontWeight: 600, color: '#0f172a' }}>Authorized Buyer Signature</div>
          <div style={{ fontSize: '10px', color: '#64748b' }}>{organization?.name || 'SupplySense'} · Date: ______________</div>
        </div>
        <div>
          <div style={{ borderBottom: '1px solid #64748b', height: '32px', marginBottom: '6px' }} />
          <div style={{ fontSize: '11px', fontWeight: 600, color: '#0f172a' }}>Supplier Acceptance</div>
          <div style={{ fontSize: '10px', color: '#64748b' }}>{po.supplier?.name || 'Supplier'} · Date: ______________</div>
        </div>
      </div>

      {/* Footer */}
      <div
        style={{
          marginTop: '28px',
          paddingTop: '10px',
          borderTop: '1px solid #e2e8f0',
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '9.5px',
          color: '#64748b',
        }}
      >
        <span>Generated by SupplySense · {po.orderNumber}</span>
        <span>Please quote PO number on all delivery challans and invoices.</span>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
