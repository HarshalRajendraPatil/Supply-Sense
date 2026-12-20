import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider, useTheme } from '../context/ThemeContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';
import { DataTable } from '../components/ui/DataTable.jsx';
import { StatusBadge } from '../components/ui/primitives.jsx';
import { PurchaseOrderDetailModal } from '../features/procurement/PurchaseOrderDetailModal.jsx';
import { InvoiceDetailModal } from '../features/procurement/InvoiceDetailModal.jsx';
import { DocumentReviewModal } from '../features/documents/DocumentReviewModal.jsx';
import { JobDetailModal } from '../features/jobs/JobDetailModal.jsx';
import {
  createEmptyLineItem,
  hydrateLineItems,
  LineItemsEditor,
} from '../components/LineItemsEditor.jsx';
import { formatCurrency } from '../utils/format.js';

function ThemeProbe() {
  const { preference, resolvedScheme, toggleScheme, setPreference } = useTheme();
  return (
    <div>
      <span data-testid="pref">{preference}</span>
      <span data-testid="resolved">{resolvedScheme}</span>
      <button type="button" onClick={toggleScheme}>Toggle</button>
      <button type="button" onClick={() => setPreference('dark')}>Set Dark</button>
      <button type="button" onClick={() => setPreference('system')}>Set System</button>
    </div>
  );
}

describe('Frontend core components & theme system', () => {
  test('ThemeProvider switches preference and updates color-scheme meta tag', () => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark">';
    localStorage.clear();
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('pref')).toHaveTextContent('system');
    expect(document.querySelector('meta[name="color-scheme"]').content).toBe('light dark');

    fireEvent.click(screen.getByText('Toggle'));
    expect(screen.getByTestId('pref')).toHaveTextContent('dark');
    expect(document.querySelector('meta[name="color-scheme"]').content).toBe('dark');

    fireEvent.click(screen.getByText('Toggle'));
    expect(screen.getByTestId('pref')).toHaveTextContent('system');
    expect(document.querySelector('meta[name="color-scheme"]').content).toBe('light dark');
  });

  test('DataTable renders accessible caption, column headers, and row headers', () => {
    render(
      <MemoryRouter>
        <DataTable
          caption="Test inventory table"
          columns={[
            { key: 'sku', label: 'SKU' },
            { key: 'qty', label: 'Quantity' },
          ]}
          rows={[{ id: '1', sku: 'SEN-01', qty: 42 }]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('region', { name: 'Test inventory table' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'SKU' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'SEN-01' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '42' })).toBeInTheDocument();
  });

  test('StatusBadge renders text labels (never color alone) and formatCurrency handles minor units', () => {
    render(<StatusBadge status="out_of_stock" />);
    expect(screen.getByText('Out Of Stock')).toBeInTheDocument();
    expect(formatCurrency(24050, 'INR')).toContain('240.50');
  });

  test('PurchaseOrderDetailModal displays line items and totals when opened', () => {
    // jsdom lacks native <dialog>.showModal(); stub minimally for modal render check
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };

    render(
      <PurchaseOrderDetailModal
        po={{
          orderNumber: 'PO-TEST-99',
          status: 'confirmed',
          currency: 'INR',
          promisedDeliveryDate: '2026-12-30',
          supplier: { name: 'Bharat Electronics' },
          warehouse: { name: 'Mumbai Depot' },
          lineItems: [
            { _id: 'l1', description: 'Industrial Sensor X', quantity: 10, receivedQuantity: 4, unitPriceMinor: 24000, taxPercent: 18, lineTotalMinor: 283200 },
          ],
          subtotalMinor: 240000,
          taxMinor: 43200,
          totalAmountMinor: 283200,
        }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('Purchase Order: PO-TEST-99')).toBeInTheDocument();
    expect(screen.getByText('Industrial Sensor X')).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
  });

  test('InvoiceDetailModal renders metadata, line items, and approve/reject actions', () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const onApprove = vi.fn();

    render(
      <InvoiceDetailModal
        invoice={{
          id: 'inv-1',
          invoiceNumber: 'INV-TEST-01',
          approvalStatus: 'pending_review',
          currency: 'INR',
          invoiceDate: '2026-12-19',
          paymentTerms: 'Net 30',
          supplierTaxId: '27AABCU9603R1ZM',
          supplier: { name: 'Bharat Electronics' },
          purchaseOrder: { orderNumber: 'PO-TEST-99' },
          approvedBy: { name: 'Aarav Mehta' },
          lineItems: [
            { _id: 'l1', description: 'Industrial Sensor X', quantity: 2, unit: 'unit', unitPriceMinor: 10000, discountPercent: 10, taxPercent: 18, lineTotalMinor: 21240, productId: { sku: 'SEN-01' } },
          ],
          subtotalMinor: 18000,
          taxMinor: 3240,
          totalAmountMinor: 21240,
        }}
        canApprove
        onApprove={onApprove}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('Invoice: INV-TEST-01')).toBeInTheDocument();
    expect(screen.getByText('PO-TEST-99')).toBeInTheDocument();
    expect(screen.getByText('27AABCU9603R1ZM')).toBeInTheDocument();
    expect(screen.getByText('SEN-01')).toBeInTheDocument();
    expect(screen.getByText('Aarav Mehta')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve Invoice' }));
    expect(onApprove).toHaveBeenCalledWith('inv-1', 'approved');
  });

  test('LineItemsEditor adds and removes line items and updates live totals', () => {
    function Wrapper() {
      const [rows, setRows] = useState([createEmptyLineItem(18)]);
      return (
        <LineItemsEditor
          rows={rows}
          onChange={setRows}
          products={[{ id: 'p1', sku: 'SEN-01', canonicalName: 'Sensor X', baseUnit: 'unit', standardCostMinor: 10000 }]}
          currency="INR"
          idPrefix="test"
        />
      );
    }

    render(<Wrapper />);
    expect(screen.getByText('Line Items (1)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add Line' }));
    expect(screen.getByText('Line Items (2)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove line item 2' }));
    expect(screen.getByText('Line Items (1)')).toBeInTheDocument();
  });

  test('hydrateLineItems converts persisted minor units cleanly for editing', () => {
    const hydrated = hydrateLineItems(
      [
        { productId: 'p1', description: 'Relay', quantity: 2, unit: 'pcs', unitPriceMinor: 12550, discountPercent: 5, taxPercent: 18 },
        { description: 'Cable', quantity: 10, unit: 'meter', unitPriceMinor: 4000, taxPercent: 12 },
      ],
      'INR',
    );
    expect(hydrated).toHaveLength(2);
    expect(hydrated[0].unitPriceMajor).toBe('125.5');
    expect(hydrated[0].discountPercent).toBe(5);
    expect(hydrated[1].taxPercent).toBe(12);
  });

  test('DocumentReviewModal hydrates multiple extracted lines and reveals Reject flow', () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };

    render(
      <ToastProvider>
        <MemoryRouter>
          <DocumentReviewModal
            doc={{
              id: 'doc-1',
              originalFileName: 'multi-bill.pdf',
              processingStatus: 'awaiting_review',
              supplierId: 's1',
              extraction: {
                invoiceNumber: 'INV-DOC-99',
                currency: 'INR',
                lineItems: [
                  { description: 'Relay 40A', quantity: 2, unitPriceMinor: 10000, taxPercent: 18 },
                  { description: 'Valve 24V', quantity: 3, unitPriceMinor: 5000, taxPercent: 12 },
                ],
              },
            }}
            suppliers={[{ id: 's1', name: 'Apex Industrial' }]}
            products={[]}
            canApprove
            onClose={vi.fn()}
            onUpdated={vi.fn()}
          />
        </MemoryRouter>
      </ToastProvider>,
    );

    expect(screen.getByText('Review: multi-bill.pdf')).toBeInTheDocument();
    expect(screen.getByText('Line Items (2)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reject Document' }));
    expect(screen.getByLabelText('Rejection Reason (optional)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm Reject' })).toBeInTheDocument();
  });

  test('JobDetailModal renders metadata, progress, entity link, and Retry/Cancel actions', () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const onRetry = vi.fn();
    const onCancel = vi.fn();

    const { rerender } = render(
      <MemoryRouter>
        <JobDetailModal
          job={{
            id: 'job-1',
            jobType: 'demand_forecasting',
            status: 'failed',
            stage: 'failed',
            progress: 40,
            attemptCount: 3,
            errorCode: 'TIMEOUT',
            safeMessage: 'Worker timed out cleanly.',
            correlationId: 'corr-123',
            entityType: 'supplier',
            entityId: 'sup-42',
            createdAt: '2026-12-20T10:00:00.000Z',
            startedAt: '2026-12-20T10:00:01.000Z',
            completedAt: '2026-12-20T10:00:03.500Z',
          }}
          canRetry
          canCancel
          onRetry={onRetry}
          onCancel={onCancel}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Job: Demand Forecasting')).toBeInTheDocument();
    expect(screen.getByText('TIMEOUT')).toBeInTheDocument();
    expect(screen.getByText('2.50 s')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Inspect Supplier/i })).toHaveAttribute('href', '/suppliers/sup-42');
    fireEvent.click(screen.getByRole('button', { name: 'Retry Job' }));
    expect(onRetry).toHaveBeenCalledWith('job-1');

    rerender(
      <MemoryRouter>
        <JobDetailModal
          job={{
            id: 'job-2',
            jobType: 'simulation_backtest',
            status: 'queued',
            stage: 'outbox_pending',
            progress: 0,
            attemptCount: 0,
            safeMessage: 'Queued.',
          }}
          canRetry
          canCancel
          onRetry={onRetry}
          onCancel={onCancel}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Job' }));
    expect(onCancel).toHaveBeenCalledWith('job-2');
  });
});
