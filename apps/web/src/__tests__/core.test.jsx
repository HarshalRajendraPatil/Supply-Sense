import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { computeAuditChanges, formatAuditValue } from '@supplysense/utils';
import { ThemeProvider, useTheme } from '../context/ThemeContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';
import { AuthProvider } from '../context/AuthContext.jsx';
import { DataTable } from '../components/ui/DataTable.jsx';
import { StatusBadge } from '../components/ui/primitives.jsx';
import { PurchaseOrderDetailModal } from '../features/procurement/PurchaseOrderDetailModal.jsx';
import { InvoiceDetailModal } from '../features/procurement/InvoiceDetailModal.jsx';
import { RecordDeliveryModal } from '../features/procurement/RecordDeliveryModal.jsx';
import { ProductFormModal } from '../features/products/ProductFormModal.jsx';
import { AuditLogsTab } from '../features/settings/AuditLogsTab.jsx';
import { DocumentReviewModal } from '../features/documents/DocumentReviewModal.jsx';
import { JobDetailModal } from '../features/jobs/JobDetailModal.jsx';
import { DeliveryRevisionsPanel } from '../features/procurement/DeliveryRevisionsPanel.jsx';
import { RecordSalesModal } from '../features/inventory/RecordSalesModal.jsx';
import { auditApi, procurementApi, productsApi } from '../api/endpoints.js';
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

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Purchase Order: PO-TEST-99')).toBeInTheDocument();
    expect(within(dialog).getByText('Industrial Sensor X')).toBeInTheDocument();
    expect(within(dialog).getByText('Confirmed')).toBeInTheDocument();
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

  test('DataTable supports client-side search, column-wise sorting, and pagination', () => {
    const sampleRows = [
      { id: '1', sku: 'SKU-C', qty: 30 },
      { id: '2', sku: 'SKU-A', qty: 10 },
      { id: '3', sku: 'SKU-B', qty: 20 },
      { id: '4', sku: 'SKU-D', qty: 50 },
      { id: '5', sku: 'SKU-E', qty: 40 },
      { id: '6', sku: 'SKU-F', qty: 60 },
    ];

    render(
      <DataTable
        caption="Paginated items"
        defaultPageSize={5}
        columns={[
          { key: 'sku', label: 'SKU' },
          { key: 'qty', label: 'Qty', align: 'right' },
        ]}
        rows={sampleRows}
      />,
    );

    expect(screen.getByText('Showing 1–5 of 6')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next page of Paginated items' }));
    expect(screen.getByText('Showing 6–6 of 6')).toBeInTheDocument();
    expect(screen.getByText('SKU-F')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'SKU' }));
    expect(screen.getByRole('columnheader', { name: 'SKU' })).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getAllByRole('rowheader')[0]).toHaveTextContent('SKU-A');

    fireEvent.click(screen.getByRole('button', { name: 'SKU' }));
    expect(screen.getByRole('columnheader', { name: 'SKU' })).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getAllByRole('rowheader')[0]).toHaveTextContent('SKU-F');

    fireEvent.change(screen.getByLabelText('Paginated items search'), { target: { value: 'SKU-B' } });
    expect(screen.getByText('Showing 1–1 of 1')).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'SKU-B' })).toBeInTheDocument();
  });

  test('PurchaseOrderDetailModal shows item delivery status, remaining qty, and archive/delivery actions', () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const onArchive = vi.fn();

    render(
      <PurchaseOrderDetailModal
        po={{
          id: 'po-1',
          orderNumber: 'PO-STAT-1',
          status: 'received',
          isArchived: false,
          currency: 'INR',
          promisedDeliveryDate: '2026-12-30',
          supplier: { name: 'Bharat Electronics' },
          warehouse: { name: 'Mumbai Depot' },
          lineItems: [
            { _id: 'l1', description: 'Sensor X', quantity: 10, receivedQuantity: 10, remainingQuantity: 0, deliveryStatus: 'received', unitPriceMinor: 1000, taxPercent: 18, lineTotalMinor: 11800 },
            { _id: 'l2', description: 'Cable Y', quantity: 5, receivedQuantity: 2, remainingQuantity: 3, deliveryStatus: 'partially_received', unitPriceMinor: 500, taxPercent: 12, lineTotalMinor: 2800 },
          ],
          subtotalMinor: 12500,
          taxMinor: 2100,
          totalAmountMinor: 14600,
        }}
        canWrite
        onArchive={onArchive}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('Partially Received')).toBeInTheDocument();
    expect(screen.getAllByText('Received').length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole('button', { name: 'Archive PO' }));
    expect(onArchive).toHaveBeenCalledWith('po-1');
  });

  test('ProductFormModal allows adding typed optional specifications', async () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const createSpy = vi.spyOn(productsApi, 'create').mockResolvedValue({ product: { id: 'p1' } });
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) });

    render(
      <ToastProvider>
        <AuthProvider>
          <ProductFormModal open onClose={vi.fn()} onSuccess={vi.fn()} />
        </AuthProvider>
      </ToastProvider>,
    );

    fireEvent.change(screen.getByLabelText(/SKU/i), { target: { value: 'SPEC-UI-1' } });
    fireEvent.change(screen.getByLabelText(/Canonical Name/i), { target: { value: 'Test Valve' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Specification' }));
    fireEvent.change(screen.getByLabelText('Specification key 1'), { target: { value: 'pressureBar' } });
    fireEvent.change(screen.getByLabelText('Specification type 1'), { target: { value: 'number' } });
    fireEvent.change(screen.getByLabelText('Specification value 1'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Product' }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          sku: 'SPEC-UI-1',
          specifications: { pressureBar: 12 },
        }),
      );
    });
    createSpy.mockRestore();
  });

  test('RecordDeliveryModal displays only PO ordered products and updates existing partial delivery', async () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const getPoSpy = vi.spyOn(procurementApi, 'getPurchaseOrder').mockResolvedValue({
      purchaseOrder: {
        id: 'po-p1',
        orderNumber: 'PO-PART-1',
        status: 'partially_received',
        supplier: { name: 'Apex' },
        lineItems: [
          { _id: 'l1', productId: { _id: 'prod-1', sku: 'SEN-01', canonicalName: 'Sensor X', baseUnit: 'unit' }, description: 'Sensor X', quantity: 10, receivedQuantity: 4 },
          { _id: 'l2', productId: { _id: 'prod-2', sku: 'CBL-02', canonicalName: 'Cable Y', baseUnit: 'meter' }, description: 'Cable Y', quantity: 5, receivedQuantity: 0 },
        ],
        delivery: {
          id: 'del-1',
          deliveryStatus: 'partial',
          revision: 1,
          actualDeliveryDate: '2026-12-20T00:00:00.000Z',
          receivedIntoInventory: true,
          notes: 'First batch',
          deliveredItems: [
            { productId: 'prod-1', quantityDelivered: 4, qualityIssue: false, notes: '' },
            { productId: 'prod-2', quantityDelivered: 0, qualityIssue: false, notes: '' },
          ],
        },
      },
    });
    const getDelSpy = vi.spyOn(procurementApi, 'getDelivery').mockResolvedValue({
      delivery: { id: 'del-1', purchaseOrder: { id: 'po-p1' } },
    });
    const updateSpy = vi.spyOn(procurementApi, 'updateDelivery').mockResolvedValue({ delivery: { id: 'del-1' } });

    render(
      <ToastProvider>
        <RecordDeliveryModal
          open
          editingDeliveryId="del-1"
          openPos={[]}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Edit Partial Delivery: PO-PART-1')).toBeInTheDocument();
    });
    expect(screen.getByText('SEN-01')).toBeInTheDocument();
    expect(screen.getByText('CBL-02')).toBeInTheDocument();
    expect(screen.queryByLabelText('Product')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Set All to Ordered' }));
    fireEvent.click(screen.getByRole('button', { name: 'Update Delivery' }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        'del-1',
        expect.objectContaining({
          deliveredItems: [
            expect.objectContaining({ productId: 'prod-1', quantityDelivered: 10 }),
            expect.objectContaining({ productId: 'prod-2', quantityDelivered: 5 }),
          ],
        }),
      );
    });

    getPoSpy.mockRestore();
    getDelSpy.mockRestore();
    updateSpy.mockRestore();
  });

  test('AuditLogsTab supports search/filters and displays field-level diffs in detail modal', async () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) });
    const auditSpy = vi.spyOn(auditApi, 'list').mockResolvedValue({
      items: [
        {
          id: 'a1',
          createdAt: '2026-12-20T10:00:00.000Z',
          action: 'product_updated',
          entityType: 'product',
          entityId: 'prod-1234567890',
          correlationId: 'corr-1',
          user: { name: 'Aarav Mehta', email: 'admin@supplysense.demo' },
          beforeState: { standardCostMinor: 1000 },
          afterState: { standardCostMinor: 2000 },
          changes: computeAuditChanges({ standardCostMinor: 1000 }, { standardCostMinor: 2000 }),
        },
      ],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
      availableFilters: {
        entityTypes: ['product'],
        actions: ['product_updated'],
        users: [{ id: 'u1', name: 'Aarav Mehta', email: 'admin@supplysense.demo' }],
      },
    });

    expect(formatAuditValue(true)).toBe('true');

    render(
      <ToastProvider>
        <AuthProvider>
          <AuditLogsTab />
        </AuthProvider>
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('standardCostMinor')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Filter audit logs by entity type'), { target: { value: 'product' } });
    await waitFor(() => {
      expect(auditSpy).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Diff' }));
    expect(await screen.findByText('Audit Entry: Product Updated')).toBeInTheDocument();
    expect(screen.getByText('Changed')).toBeInTheDocument();

    auditSpy.mockRestore();
  });

  test('DeliveryRevisionsPanel displays dates, deltas, and cumulative quantities for each revision', () => {
    render(
      <DeliveryRevisionsPanel
        delivery={{
          revision: 2,
          revisionHistory: [
            {
              revision: 1,
              eventType: 'initial_receipt',
              actualDeliveryDate: '2026-12-10T00:00:00.000Z',
              deliveryStatus: 'partial',
              receivedIntoInventory: true,
              totalDelta: 4,
              totalCumulative: 4,
              items: [
                { productId: 'p1', product: { sku: 'SEN-01', canonicalName: 'Sensor X', baseUnit: 'pcs' }, previousQuantity: 0, quantityDelta: 4, cumulativeQuantity: 4, qualityIssue: false },
              ],
            },
            {
              revision: 2,
              eventType: 'partial_addition',
              actualDeliveryDate: '2026-12-14T00:00:00.000Z',
              deliveryStatus: 'on_time',
              receivedIntoInventory: true,
              totalDelta: 6,
              totalCumulative: 10,
              items: [
                { productId: 'p1', product: { sku: 'SEN-01', canonicalName: 'Sensor X', baseUnit: 'pcs' }, previousQuantity: 4, quantityDelta: 6, cumulativeQuantity: 10, qualityIssue: false },
              ],
            },
          ],
        }}
      />,
    );

    expect(screen.getByText('Delivery Revision History (2)')).toBeInTheDocument();
    expect(screen.getByText('Rev 1')).toBeInTheDocument();
    expect(screen.getByText('Rev 2')).toBeInTheDocument();
    expect(screen.getAllByText('+4').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('+6').length).toBeGreaterThanOrEqual(1);
  });

  test('PurchaseOrderDetailModal renders Print PO button and PrintablePurchaseOrder portal', () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(
      <PurchaseOrderDetailModal
        po={{
          id: 'po-print-1',
          orderNumber: 'PO-PRINT-77',
          status: 'confirmed',
          currency: 'INR',
          orderDate: '2026-12-01',
          promisedDeliveryDate: '2026-12-30',
          supplier: { name: 'Prime Vendor', code: 'PV-01' },
          warehouse: { name: 'Mumbai Depot', code: 'MUM-01' },
          lineItems: [
            { _id: 'l1', description: 'Industrial Sensor X', quantity: 5, unitPriceMinor: 10000, taxPercent: 18, lineTotalMinor: 59000 },
          ],
          subtotalMinor: 50000,
          taxMinor: 9000,
          totalAmountMinor: 59000,
        }}
        organization={{ name: 'Meridian Industrial', timezone: 'Asia/Kolkata' }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('printable-purchase-order')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Print PO' }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  test('InvoiceDetailModal shows PO vs Invoice variance card when poComparison has diffs', () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };

    render(
      <InvoiceDetailModal
        invoice={{
          id: 'inv-var-1',
          invoiceNumber: 'INV-DIFF-1',
          approvalStatus: 'pending_review',
          currency: 'INR',
          invoiceDate: '2026-12-19',
          supplier: { name: 'Bharat Electronics' },
          purchaseOrder: { orderNumber: 'PO-100' },
          lineItems: [],
          subtotalMinor: 12000,
          taxMinor: 2160,
          totalAmountMinor: 14160,
          poComparison: {
            orderNumber: 'PO-100',
            poCurrency: 'INR',
            invoiceCurrency: 'INR',
            currencyMismatch: false,
            poTotalMinor: 11800,
            invoiceTotalMinor: 14160,
            totalDiffMinor: 2360,
            overallStatus: 'has_variance',
            varianceCount: 1,
            summary: ['1 item(s) have unit price, discount, or tax differences.'],
            lines: [
              {
                key: 'prod:1',
                sku: 'SEN-01',
                description: 'Sensor X',
                status: 'price_variance',
                poQuantity: 1,
                invoiceQuantity: 1,
                quantityDiff: 0,
                poUnitPriceMinor: 10000,
                invoiceUnitPriceMinor: 12000,
                unitPriceDiffMinor: 2000,
                poTaxPercent: 18,
                invoiceTaxPercent: 18,
                poDiscountPercent: 0,
                invoiceDiscountPercent: 0,
                lineTotalDiffMinor: 2360,
              },
            ],
          },
        }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/1 Difference\(s\)/i)).toBeInTheDocument();
    expect(screen.getByText('Price / Tax Diff')).toBeInTheDocument();
    expect(screen.getByText('1 item(s) have unit price, discount, or tax differences.')).toBeInTheDocument();
  });

  test('RecordSalesModal defaults deductInventory checkbox to checked', () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };

    render(
      <ToastProvider>
        <RecordSalesModal
          open
          products={[{ id: 'p1', sku: 'SEN-01', canonicalName: 'Sensor X' }]}
          warehouses={[{ id: 'w1', name: 'Mumbai Depot' }]}
          balances={[{ productId: 'p1', warehouseId: 'w1', onHandQuantity: 25 }]}
          onClose={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(screen.getByLabelText(/Deduct sold quantity from warehouse inventory/i)).toBeChecked();
    expect(screen.getByText(/Current on-hand stock at selected warehouse: 25 units/i)).toBeInTheDocument();
  });

  test('DocumentReviewModal adapts labels & submit actions for quotation and purchase_order types', () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };

    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <DocumentReviewModal
            doc={{ id: 'dq', documentType: 'quotation', originalFileName: 'quote.pdf', processingStatus: 'awaiting_review' }}
            suppliers={[{ id: 's1', name: 'Prime Vendor' }]}
            warehouses={[{ id: 'w1', name: 'Main Depot' }]}
            products={[]}
            canApprove
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </ToastProvider>,
    );
    expect(screen.getByRole('button', { name: 'Approve & Save Quotation' })).toBeInTheDocument();

    rerender(
      <ToastProvider>
        <MemoryRouter>
          <DocumentReviewModal
            doc={{ id: 'dpo', documentType: 'purchase_order', originalFileName: 'po.pdf', processingStatus: 'awaiting_review' }}
            suppliers={[{ id: 's1', name: 'Prime Vendor' }]}
            warehouses={[{ id: 'w1', name: 'Main Depot' }]}
            products={[]}
            canApprove
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </ToastProvider>,
    );
    expect(screen.getByRole('button', { name: 'Approve & Create Draft PO' })).toBeInTheDocument();
  });
});
