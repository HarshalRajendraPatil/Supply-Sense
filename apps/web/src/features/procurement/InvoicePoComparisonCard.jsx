import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { formatCurrency } from '../../utils/format.js';
import { Badge, Card } from '../../components/ui/index.js';

const LINE_STATUS_META = {
  matched: { label: 'Matched', tone: 'success' },
  price_variance: { label: 'Price / Tax Diff', tone: 'warning' },
  qty_variance: { label: 'Qty Diff', tone: 'warning' },
  both_variance: { label: 'Qty & Price Diff', tone: 'danger' },
  not_on_po: { label: 'Extra (Not on PO)', tone: 'danger' },
  missing_from_invoice: { label: 'Missing on Invoice', tone: 'danger' },
};

function signedCurrency(diffMinor, currency) {
  if (diffMinor === null || diffMinor === undefined) return '—';
  if (diffMinor === 0) return formatCurrency(0, currency);
  return `${diffMinor > 0 ? '+' : '−'}${formatCurrency(Math.abs(diffMinor), currency)}`;
}

function signedQty(diff) {
  const n = Number(diff || 0);
  if (Math.abs(n) <= 1e-6) return '0';
  return `${n > 0 ? '+' : ''}${n}`;
}

export function InvoicePoComparisonCard({ comparison, title = 'PO vs. Invoice Variance Check' }) {
  if (!comparison) return null;

  const isMatched = comparison.overallStatus === 'matched';
  const cur = comparison.invoiceCurrency || comparison.poCurrency || 'INR';

  return (
    <Card
      className="p-3.5 space-y-3"
      style={{
        background: isMatched ? 'var(--success-bg)' : 'var(--warning-bg)',
        borderColor: isMatched ? 'var(--success-border)' : 'var(--warning-border)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isMatched ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--success-text)' }} aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: 'var(--warning-text)' }} aria-hidden="true" />
          )}
          <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: isMatched ? 'var(--success-text)' : 'var(--warning-text)' }}>
            {title} — {comparison.orderNumber || 'Linked PO'}
          </span>
        </div>
        <Badge tone={isMatched ? 'success' : comparison.currencyMismatch ? 'danger' : 'warning'} showIcon={false}>
          {isMatched
            ? 'Exact Match'
            : comparison.currencyMismatch
              ? 'Currency Mismatch'
              : `${comparison.varianceCount || 1} Difference(s)`}
        </Badge>
      </div>

      {/* Header Totals Comparison */}
      <div className="grid grid-cols-3 gap-2 text-xs rounded-lg p-2.5 border" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
        <div>
          <span className="block" style={{ color: 'var(--text-muted)' }}>PO Total</span>
          <strong className="font-mono-data tabular-nums">
            {formatCurrency(comparison.poTotalMinor, comparison.poCurrency)}
          </strong>
        </div>
        <div>
          <span className="block" style={{ color: 'var(--text-muted)' }}>Invoice Total</span>
          <strong className="font-mono-data tabular-nums">
            {formatCurrency(comparison.invoiceTotalMinor, comparison.invoiceCurrency)}
          </strong>
        </div>
        <div>
          <span className="block" style={{ color: 'var(--text-muted)' }}>Difference (Inv − PO)</span>
          <strong
            className="font-mono-data tabular-nums"
            style={{
              color:
                comparison.currencyMismatch || (comparison.totalDiffMinor || 0) !== 0
                  ? 'var(--danger-text)'
                  : 'var(--success-text)',
            }}
          >
            {comparison.currencyMismatch
              ? `${comparison.poCurrency} vs ${comparison.invoiceCurrency}`
              : signedCurrency(comparison.totalDiffMinor, cur)}
          </strong>
        </div>
      </div>

      {comparison.summary?.length > 0 && (
        <ul className="m-0 pl-4 text-xs space-y-0.5" style={{ color: 'var(--text-primary)' }}>
          {comparison.summary.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}

      {!isMatched && comparison.lines?.length > 0 && (
        <div className="ss-table-wrapper">
          <table className="ss-table ss-table-compact">
            <caption className="visually-hidden">Invoice versus purchase order differences</caption>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Status</th>
                <th scope="col" style={{ textAlign: 'end' }}>Qty (PO → Inv)</th>
                <th scope="col" style={{ textAlign: 'end' }}>Unit Price (PO → Inv)</th>
                <th scope="col" style={{ textAlign: 'end' }}>Tax / Disc</th>
                <th scope="col" style={{ textAlign: 'end' }}>Total Δ</th>
              </tr>
            </thead>
            <tbody>
              {comparison.lines.map((line) => {
                const meta = LINE_STATUS_META[line.status] || { label: line.status, tone: 'pending' };
                return (
                  <tr key={line.key}>
                    <th scope="row">
                      {line.sku && (
                        <span className="font-mono-data text-xs block" style={{ color: 'var(--brand)' }}>
                          {line.sku}
                        </span>
                      )}
                      <span className="text-xs font-normal">{line.description}</span>
                    </th>
                    <td>
                      <Badge tone={meta.tone} showIcon={false}>{meta.label}</Badge>
                    </td>
                    <td style={{ textAlign: 'end' }} className="text-xs tabular-nums whitespace-nowrap">
                      <span>{line.poQuantity} → {line.invoiceQuantity}</span>
                      {Math.abs(line.quantityDiff || 0) > 1e-6 && (
                        <span className="block font-mono-data font-semibold" style={{ color: 'var(--danger-text)' }}>
                          ({signedQty(line.quantityDiff)})
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: 'end' }} className="text-xs font-mono-data tabular-nums whitespace-nowrap">
                      <span>
                        {line.poUnitPriceMinor !== null ? formatCurrency(line.poUnitPriceMinor, comparison.poCurrency) : '—'}
                        {' → '}
                        {line.invoiceUnitPriceMinor !== null ? formatCurrency(line.invoiceUnitPriceMinor, comparison.invoiceCurrency) : '—'}
                      </span>
                      {!comparison.currencyMismatch && line.unitPriceDiffMinor !== null && line.unitPriceDiffMinor !== 0 && (
                        <span className="block font-semibold" style={{ color: 'var(--danger-text)' }}>
                          ({signedCurrency(line.unitPriceDiffMinor, cur)})
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: 'end' }} className="text-xs tabular-nums whitespace-nowrap">
                      <div>Tax: {line.poTaxPercent ?? '—'}% → {line.invoiceTaxPercent ?? '—'}%</div>
                      <div style={{ color: 'var(--text-muted)' }}>Disc: {line.poDiscountPercent ?? '—'}% → {line.invoiceDiscountPercent ?? '—'}%</div>
                    </td>
                    <td
                      style={{
                        textAlign: 'end',
                        color:
                          !comparison.currencyMismatch && (line.lineTotalDiffMinor || 0) !== 0
                            ? 'var(--danger-text)'
                            : 'var(--text-muted)',
                      }}
                      className="text-xs font-mono-data font-semibold tabular-nums whitespace-nowrap"
                    >
                      {comparison.currencyMismatch ? 'N/A' : signedCurrency(line.lineTotalDiffMinor, cur)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
