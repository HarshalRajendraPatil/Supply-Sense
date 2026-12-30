import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, ShieldAlert, Sparkles, UserPlus, XCircle } from 'lucide-react';
import { CURRENCIES } from '@supplysense/contracts';
import { calculateLineTotalMinor, computeInvoicePoComparison } from '@supplysense/utils';
import { documentsApi, procurementApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { formatCurrency } from '../../utils/format.js';
import {
  buildLineItemsPayload,
  hydrateLineItems,
  LineItemsEditor,
} from '../../components/LineItemsEditor.jsx';
import { Button, Card, DataTable, Field, Input, Modal, Select, StatusBadge, Tabs } from '../../components/ui/index.js';
import { InvoicePoComparisonCard } from '../procurement/InvoicePoComparisonCard.jsx';
import { OcrResultsPanel } from './OcrResultsPanel.jsx';
import { QuickAddSupplierCard } from './QuickCreateCards.jsx';

const TYPE_META = {
  invoice: {
    description:
      'Review and override auto-filled supplier invoice fields, then approve to create a verified Invoice in Procurement → Invoices.',
    numberLabel: 'Invoice Number',
    numberPlaceholder: 'INV-1045',
    dateLabel: 'Invoice Date',
    approveLabel: 'Approve & Create Invoice',
    successMsg: 'converted into an Invoice (Procurement → Invoices)',
  },
  purchase_order: {
    description:
      'Verify extracted purchase order details. Approving creates a Draft Purchase Order in Procurement → Purchase Orders for confirmation.',
    numberLabel: 'PO Number',
    numberPlaceholder: 'PO-2026-301',
    dateLabel: 'Order Date',
    approveLabel: 'Approve & Create Draft PO',
    successMsg: 'created as a Draft PO (Procurement → Purchase Orders)',
  },
  quotation: {
    description:
      'Quotations are non-binding vendor price offers. Approving saves this quote to Procurement → Quotations where you can review terms or convert it to a Draft PO later.',
    numberLabel: 'Quotation Number',
    numberPlaceholder: 'QT-2026-088',
    dateLabel: 'Quotation Date',
    approveLabel: 'Approve & Save Quotation',
    successMsg: 'saved to Quotations (Procurement → Quotations)',
  },
  delivery_receipt: {
    description:
      'Match this delivery receipt against a confirmed or partial Purchase Order. Approving records/updates the single Delivery entry in Procurement → Deliveries with revision history.',
    numberLabel: 'Challan / Reference #',
    numberPlaceholder: 'DC-2026-041',
    dateLabel: 'Actual Delivery Date',
    approveLabel: 'Approve & Record Delivery',
    successMsg: 'recorded under Deliveries (Procurement → Deliveries)',
  },
};

const EMPTY_LIST = [];

export function DocumentReviewModal({
  doc,
  suppliers,
  warehouses = EMPTY_LIST,
  products,
  purchaseOrders = EMPTY_LIST,
  defaultCurrency = 'INR',
  canApprove = false,
  canCreateSupplier = false,
  canCreateProduct = false,
  readOnly = false,
  onSupplierCreated = null,
  onProductCreated = null,
  onClose,
  onUpdated,
}) {
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [linkedPoDetail, setLinkedPoDetail] = useState(null);
  const [receiveIntoInventory, setReceiveIntoInventory] = useState(true);
  const [modalTab, setModalTab] = useState('form');
  const [ocrData, setOcrData] = useState(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [autoFilling, setAutoFilling] = useState(false);
  const [extractionMeta, setExtractionMeta] = useState(null);
  const [showQuickAddSupplier, setShowQuickAddSupplier] = useState(false);
  const [form, setForm] = useState({
    supplierId: '',
    warehouseId: '',
    purchaseOrderId: '',
    invoiceNumber: '',
    invoiceDate: new Date().toISOString().slice(0, 10),
    promisedDeliveryDate: '',
    validUntil: '',
    leadTimeDays: '',
    paymentTerms: 'Net 30',
    supplierTaxId: '',
    currency: defaultCurrency,
    notes: '',
  });
  const [lineItems, setLineItems] = useState(() => hydrateLineItems([], defaultCurrency));
  const userDirtyRef = useRef(false);

  const updateLineItems = (next) => {
    userDirtyRef.current = true;
    setLineItems(next);
  };

  const docType = doc?.documentType || 'invoice';
  const meta = TYPE_META[docType] || TYPE_META.invoice;
  const isReadOnly = Boolean(
    doc && (readOnly || ['completed', 'rejected'].includes(doc.processingStatus)),
  );

  function applyExtractionToForm(sourceDoc, extObj) {
    const currency = extObj?.currency || defaultCurrency;
    setForm({
      supplierId: sourceDoc?.supplier?.id || sourceDoc?.supplierId?._id || sourceDoc?.supplierId || '',
      warehouseId: extObj?.warehouseId?._id || extObj?.warehouseId || warehouses[0]?.id || '',
      purchaseOrderId: extObj?.purchaseOrderId?._id || extObj?.purchaseOrderId || '',
      invoiceNumber: extObj?.invoiceNumber || '',
      invoiceDate: extObj?.invoiceDate || new Date().toISOString().slice(0, 10),
      promisedDeliveryDate: extObj?.promisedDeliveryDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      validUntil: extObj?.validUntil || '',
      leadTimeDays: extObj?.leadTimeDays ?? '',
      paymentTerms: extObj?.paymentTerms || 'Net 30',
      supplierTaxId: extObj?.supplierTaxId || '',
      currency,
      notes: extObj?.notes || '',
    });
    setLineItems(hydrateLineItems(extObj?.lineItems, currency));
    setExtractionMeta(
      extObj
        ? {
            source: extObj.source || 'none',
            avgConfidence: extObj.avgConfidence ?? null,
            needsReview: Boolean(extObj.needsReview),
            fieldMeta: extObj.fieldMeta || {},
            validationIssues: Array.isArray(extObj.validationIssues) ? extObj.validationIssues : [],
            supplierMatch: extObj.supplierMatch || null,
            poMatch: extObj.poMatch || null,
            supplierName: extObj.supplierName || '',
            supplierCode: extObj.supplierCode || '',
          }
        : null,
    );
  }

  useEffect(() => {
    if (!doc) return;
    userDirtyRef.current = false;
    setRejectMode(false);
    setRejectReason('');
    setReceiveIntoInventory(true);
    setLinkedPoDetail(null);
    setShowQuickAddSupplier(false);
    applyExtractionToForm(doc, doc.extraction);
    setOcrData(doc.ocr || null);
    // Always open straight onto the Review & Approve Form when fields are auto-filled or ready
    setModalTab('form');
  }, [doc?.id, defaultCurrency]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!doc?.id) {
      setOcrData(null);
      return undefined;
    }
    let active = true;
    setOcrLoading(true);
    documentsApi
      .getExtraction(doc.id)
      .then((res) => {
        if (!active) return;
        const nextOcr = res?.ocr || null;
        setOcrData(nextOcr);
        if (!userDirtyRef.current && res?.extraction && res.extraction.source === 'ocr_nlp') {
          applyExtractionToForm(res, res.extraction);
        }
      })
      .catch(() => {
        // Non-blocking fallback: review form remains usable
      })
      .finally(() => {
        if (active) setOcrLoading(false);
      });
    return () => {
      active = false;
    };
  }, [doc?.id, doc?.processingStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!doc || isReadOnly || !form.purchaseOrderId || !['invoice', 'delivery_receipt'].includes(docType)) {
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
  }, [doc, isReadOnly, form.purchaseOrderId, docType]);

  const eligiblePos = useMemo(() => {
    if (docType === 'delivery_receipt') {
      return purchaseOrders.filter((po) => !po.isArchived && ['confirmed', 'partially_received'].includes(po.status));
    }
    if (!form.supplierId) return purchaseOrders;
    return purchaseOrders.filter((po) => (po.supplier?.id || po.supplierId) === form.supplierId);
  }, [purchaseOrders, form.supplierId, docType]);

  const liveComparison = useMemo(() => {
    if (docType !== 'invoice' || !linkedPoDetail) return null;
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
  }, [docType, linkedPoDetail, lineItems, products, form.currency, form.supplierId]);

  const set = (key) => (e) => {
    userDirtyRef.current = true;
    const val = e.target.value;
    setForm((prev) => {
      if (key === 'supplierId' && docType !== 'delivery_receipt') {
        const stillMatches = purchaseOrders.some(
          (po) => po.id === prev.purchaseOrderId && (po.supplier?.id || po.supplierId) === val,
        );
        return { ...prev, supplierId: val, purchaseOrderId: stillMatches ? prev.purchaseOrderId : '' };
      }
      if (key === 'purchaseOrderId' && docType === 'delivery_receipt') {
        const po = purchaseOrders.find((p) => p.id === val);
        return {
          ...prev,
          purchaseOrderId: val,
          supplierId: po?.supplier?.id || po?.supplierId || prev.supplierId,
        };
      }
      return { ...prev, [key]: val };
    });
  };

  function prefillFromLinkedPo() {
    if (!linkedPoDetail) return;
    userDirtyRef.current = true;
    setForm((prev) => ({
      ...prev,
      supplierId: linkedPoDetail.supplier?.id || prev.supplierId,
      currency: linkedPoDetail.currency || prev.currency,
    }));
    const sourceLines =
      docType === 'delivery_receipt'
        ? (linkedPoDetail.lineItems || [])
            .filter((l) => l.productId && Number(l.remainingQuantity ?? l.quantity ?? 0) > 0)
            .map((l) => ({
              ...l,
              quantity: Number(l.remainingQuantity ?? l.quantity ?? 0),
            }))
        : linkedPoDetail.lineItems || [];
    setLineItems(hydrateLineItems(sourceLines, linkedPoDetail.currency || form.currency));
  }

  async function saveExtraction({ approve = false }) {
    if (!doc) return;
    setSubmitting(true);
    try {
      const payloadLines = buildLineItemsPayload(lineItems, products, form.currency);
      const extractionPayload = {
        supplierId: form.supplierId || null,
        warehouseId: form.warehouseId || null,
        purchaseOrderId: form.purchaseOrderId || null,
        invoiceNumber: form.invoiceNumber,
        invoiceDate: form.invoiceDate,
        promisedDeliveryDate: form.promisedDeliveryDate || undefined,
        validUntil: form.validUntil || undefined,
        leadTimeDays: form.leadTimeDays === '' ? null : Number(form.leadTimeDays),
        paymentTerms: form.paymentTerms,
        supplierTaxId: form.supplierTaxId,
        currency: form.currency,
        notes: form.notes,
        lineItems: payloadLines,
      };

      if (approve) {
        await documentsApi.approve(doc.id, {
          supplierId: form.supplierId || undefined,
          warehouseId: form.warehouseId || null,
          purchaseOrderId: form.purchaseOrderId || null,
          invoiceNumber: docType === 'invoice' ? form.invoiceNumber || undefined : undefined,
          orderNumber: docType === 'purchase_order' ? form.invoiceNumber || undefined : undefined,
          quotationNumber: docType === 'quotation' ? form.invoiceNumber || undefined : undefined,
          invoiceDate: form.invoiceDate || undefined,
          promisedDeliveryDate: docType === 'purchase_order' ? form.promisedDeliveryDate || undefined : undefined,
          validUntil: docType === 'quotation' ? form.validUntil || null : undefined,
          leadTimeDays: docType === 'quotation' && form.leadTimeDays !== '' ? Number(form.leadTimeDays) : null,
          actualDeliveryDate: docType === 'delivery_receipt' ? form.invoiceDate || undefined : undefined,
          receiveIntoInventory: docType === 'delivery_receipt' ? receiveIntoInventory : undefined,
          currency: form.currency,
          notes: form.notes,
          extraction: extractionPayload,
        });
        toast.success(`Document approved (${payloadLines.length} line item(s)) and ${meta.successMsg}`);
      } else {
        await documentsApi.updateExtraction(doc.id, extractionPayload);
        toast.success(`Extracted fields saved (${payloadLines.length} line item(s))`);
      }
      onClose();
      onUpdated?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReject() {
    if (!doc) return;
    setSubmitting(true);
    try {
      await documentsApi.reject(doc.id, { reason: rejectReason });
      toast.success('Document rejected and removed from active review');
      onClose();
      onUpdated?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAutoFill() {
    if (!doc) return;
    setAutoFilling(true);
    try {
      const res = await documentsApi.autoFillExtraction(doc.id);
      if (res?.document) {
        applyExtractionToForm(res.document, res.document.extraction);
        const st = res.stats || {};
        toast.success(
          `Auto-filled from OCR: ${st.lineItemsMatched ?? 0}/${st.lineItemsTotal ?? 0} product(s) matched` +
            `${st.supplierMatched ? ` • Supplier matched (${st.supplierMatchedBy})` : ''}`,
        );
        onUpdated?.();
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setAutoFilling(false);
    }
  }

  function formatSupplierHint() {
    const sm = extractionMeta?.supplierMatch;
    if (!sm) return undefined;
    if (sm.matched) {
      const pct = sm.confidence ? ` · ${Math.round(sm.confidence * 100)}%` : '';
      return `Auto-matched by ${String(sm.matchedBy || 'catalog').replace(/_/g, ' ')}${pct}`;
    }
    const raw = sm.extractedName || sm.extractedCode || extractionMeta?.supplierName;
    return raw ? `Document says "${raw}" — not in suppliers yet; select manually.` : undefined;
  }

  function formatFieldHint(key) {
    const metaEntry = extractionMeta?.fieldMeta?.[key];
    if (!metaEntry || extractionMeta?.source !== 'ocr_nlp') return undefined;
    const pct = metaEntry.confidence != null ? `${Math.round(metaEntry.confidence * 100)}%` : '';
    const prefix = metaEntry.validationStatus === 'needs_review' ? 'Verify' : 'Auto-filled';
    return `${prefix}${pct ? ` (${pct})` : ''}${metaEntry.page ? ` · p.${metaEntry.page}` : ''}`;
  }

  const securityFlags = Array.isArray(ocrData?.securityFlags) ? ocrData.securityFlags : [];
  const validationIssues = Array.isArray(extractionMeta?.validationIssues) ? extractionMeta.validationIssues : [];
  const canAutoFill = Boolean(
    !isReadOnly && ocrData && ['completed', 'needs_review'].includes(ocrData.status),
  );

  const destinationLink = doc?.approvedInvoiceId
    ? { to: '/procurement?tab=invoices', label: 'Open Procurement → Invoices' }
    : doc?.approvedPurchaseOrderId
      ? { to: '/procurement?tab=purchase-orders', label: 'Open Procurement → Purchase Orders' }
      : doc?.approvedQuotationId
        ? { to: '/procurement?tab=quotations', label: 'Open Procurement → Quotations' }
        : doc?.approvedDeliveryId
          ? { to: '/procurement?tab=deliveries', label: 'Open Procurement → Deliveries' }
          : null;

  return (
    <Modal open={Boolean(doc)} onClose={onClose} title={doc ? `${isReadOnly ? 'View' : 'Review'}: ${doc.originalFileName}` : 'Document'} size="lg">
      {doc && (
        <Tabs
          ariaLabel="Document modal views"
          activeTab={modalTab}
          onChange={setModalTab}
          tabs={[
            { id: 'form', label: isReadOnly ? 'Document Summary' : 'Review & Approve Form' },
            {
              id: 'ocr',
              label: 'OCR & Layout',
              count: securityFlags.length > 0 ? securityFlags.length : undefined,
            },
          ]}
        />
      )}
      {doc && modalTab === 'ocr' && (
        <div className="space-y-4">
          <OcrResultsPanel
            docId={doc.id}
            mimeType={doc.mimeType}
            processingStatus={doc.processingStatus}
            ocr={ocrData}
            loading={ocrLoading}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <Button onClick={() => setModalTab('form')}>
              {isReadOnly ? 'Open Document Summary' : 'Continue to Review Form'}
            </Button>
          </div>
        </div>
      )}
      {doc && modalTab === 'form' && isReadOnly && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3">
              <p className="text-xs m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Status</p>
              <StatusBadge status={doc.processingStatus} />
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Supplier</p>
              <p className="text-sm font-semibold m-0">{doc.supplier?.name || doc.extraction?.supplierName || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>{meta.numberLabel}</p>
              <p className="font-mono-data text-sm font-semibold m-0">{doc.extraction?.invoiceNumber || '—'}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>{meta.dateLabel}</p>
              <p className="text-sm font-semibold m-0">{doc.extraction?.invoiceDate || '—'}</p>
            </Card>
          </div>
          {doc.extraction?.notes && (
            <Card className="p-3 text-xs whitespace-pre-line" style={{ background: 'var(--bg-subtle)' }}>
              <strong>Notes:</strong> {doc.extraction.notes}
            </Card>
          )}
          <DataTable
            caption="Extracted line items"
            compact
            defaultPageSize={5}
            searchPlaceholder="Search extracted items..."
            rowKey={(r, idx) => `${r.description}-${idx}`}
            columns={[
              { key: 'description', label: 'Description' },
              { key: 'quantity', label: 'Qty', align: 'right' },
              { key: 'unitPriceMinor', label: 'Unit Price', align: 'right', render: (r) => formatCurrency(r.unitPriceMinor, doc.extraction?.currency || defaultCurrency) },
              { key: 'taxPercent', label: 'Tax %', align: 'right', render: (r) => `${r.taxPercent || 0}%` },
            ]}
            rows={doc.extraction?.lineItems || []}
            emptyMessage="No line items were extracted for this document."
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              {destinationLink && (
                <Link to={destinationLink.to} onClick={onClose} className="text-sm font-medium underline" style={{ color: 'var(--brand)' }}>
                  {destinationLink.label}
                </Link>
              )}
            </div>
            <Button variant="secondary" onClick={onClose}>Close</Button>
          </div>
        </div>
      )}
      {doc && modalTab === 'form' && !isReadOnly && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveExtraction({ approve: false });
          }}
          className="space-y-4"
        >
          <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
            {meta.description}
          </p>

          {/* Auto-fill status banner & one-click re-run from stored OCR */}
          {(extractionMeta?.source === 'ocr_nlp' || canAutoFill) && (
            <div
              className="rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2"
              style={{
                borderColor: extractionMeta?.source === 'ocr_nlp' ? 'var(--info-border)' : 'var(--border-subtle)',
                background: extractionMeta?.source === 'ocr_nlp' ? 'var(--info-bg)' : 'var(--bg-subtle)',
                color: extractionMeta?.source === 'ocr_nlp' ? 'var(--info-text)' : 'var(--text-secondary)',
              }}
              data-testid="autofill-banner"
            >
              <div className="flex items-center gap-2 text-xs min-w-0 flex-wrap">
                <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                {extractionMeta?.source === 'ocr_nlp' ? (
                  <span>
                    <strong>Auto-filled from OCR/NLP</strong>
                    {extractionMeta.avgConfidence != null
                      ? ` (${Math.round(extractionMeta.avgConfidence * 100)}% avg confidence)`
                      : ''}
                    . Override any field below before approving.
                  </span>
                ) : (
                  <span>
                    {extractionMeta?.source === 'manual'
                      ? 'Showing manual edits. Re-run Auto-Fill to reset fields from OCR.'
                      : 'OCR data is ready. Click Auto-Fill to populate this form automatically.'}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {canAutoFill && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={autoFilling}
                    onClick={handleAutoFill}
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {extractionMeta?.source === 'ocr_nlp' ? 'Re-run Auto-Fill' : 'Auto-Fill from OCR'}
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Security Warning Banner directly on Review Form so prompt injections are never missed */}
          {securityFlags.length > 0 && (
            <div
              className="rounded-xl border p-3 space-y-1 text-xs"
              style={{
                borderColor: 'var(--warning-border)',
                background: 'var(--warning-bg)',
                color: 'var(--warning-text)',
              }}
              role="alert"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                {securityFlags.length} Security {securityFlags.length === 1 ? 'Flag' : 'Flags'} Detected in Document Text (Untrusted Data)
              </div>
              <p className="m-0">
                Suspicious instruction-like phrasing was flagged in OCR text. Verify every number and supplier manually.
              </p>
            </div>
          )}

          {/* Cross-check validation notices (total mismatches, unmatched supplier/SKUs) */}
          {validationIssues.length > 0 && extractionMeta?.source === 'ocr_nlp' && (
            <div
              className="rounded-xl border p-3 space-y-1 text-xs"
              style={{
                borderColor: 'var(--border-subtle)',
                background: 'var(--bg-subtle)',
                color: 'var(--text-secondary)',
              }}
              data-testid="validation-issues-box"
            >
              <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--warning-text)' }} aria-hidden="true" />
                Review notes ({validationIssues.length})
              </div>
              <ul className="m-0 pl-4 space-y-0.5">
                {validationIssues.map((issue, idx) => (
                  <li key={`${issue.code}-${idx}`}>{issue.message}</li>
                ))}
              </ul>
            </div>
          )}

          {docType === 'delivery_receipt' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field
                label="Linked Purchase Order (Confirmed / Partial)"
                htmlFor="ext-po"
                required
                hint={
                  formatFieldHint('purchaseOrderId') ||
                  (extractionMeta?.poMatch && extractionMeta.poMatch.status !== 'none' && extractionMeta.poMatch.status !== 'matched'
                    ? extractionMeta.poMatch.message
                    : undefined)
                }
              >
                <Select id="ext-po" value={form.purchaseOrderId} onChange={set('purchaseOrderId')} required>
                  <option value="">Select PO...</option>
                  {eligiblePos.map((po) => (
                    <option key={po.id} value={po.id}>{po.orderNumber} — {po.supplier?.name || ''}</option>
                  ))}
                </Select>
              </Field>
              <Field label={meta.numberLabel} htmlFor="ext-inv" hint={formatFieldHint('document_number')}>
                <Input id="ext-inv" value={form.invoiceNumber} onChange={set('invoiceNumber')} placeholder={meta.numberPlaceholder} />
              </Field>
              <Field label={meta.dateLabel} htmlFor="ext-date" required hint={formatFieldHint('document_date')}>
                <Input id="ext-date" type="date" value={form.invoiceDate} onChange={set('invoiceDate')} required />
              </Field>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Supplier" htmlFor="ext-sup" required hint={formatSupplierHint()}>
                  <Select id="ext-sup" value={form.supplierId} onChange={set('supplierId')} required>
                    <option value="">Select supplier...</option>
                    {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.code ? ` (${s.code})` : ''}</option>)}
                  </Select>
                </Field>
                <Field label={meta.numberLabel} htmlFor="ext-inv" required hint={formatFieldHint('document_number')}>
                  <Input id="ext-inv" value={form.invoiceNumber} onChange={set('invoiceNumber')} placeholder={meta.numberPlaceholder} required />
                </Field>
              </div>

              {/* "Did you mean?" supplier candidate pills + inline Quick-Add Supplier */}
              {((Array.isArray(extractionMeta?.supplierMatch?.candidates) &&
                extractionMeta.supplierMatch.candidates.length > 0) ||
                (!form.supplierId && canCreateSupplier)) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Array.isArray(extractionMeta?.supplierMatch?.candidates) &&
                      extractionMeta.supplierMatch.candidates.length > 0 && (
                        <>
                          <span style={{ color: 'var(--text-muted)' }}>Did you mean:</span>
                          {extractionMeta.supplierMatch.candidates.map((cand) => (
                            <button
                              key={cand.id}
                              type="button"
                              onClick={() => {
                                userDirtyRef.current = true;
                                setForm((p) => ({ ...p, supplierId: cand.id }));
                                setExtractionMeta((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        supplierMatch: {
                                          ...prev.supplierMatch,
                                          matched: true,
                                          matchedBy: 'manual_suggestion',
                                          confidence: cand.score,
                                          candidates: [],
                                        },
                                      }
                                    : prev,
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 cursor-pointer hover:opacity-85 transition-opacity"
                              style={{
                                borderColor: 'var(--brand)',
                                background: 'var(--brand-soft)',
                                color: 'var(--brand-soft-text)',
                              }}
                            >
                              <span className="font-medium">{cand.name}</span>
                              {cand.code && <span className="font-mono-data">({cand.code})</span>}
                              <span>· {Math.round((cand.score || 0) * 100)}%</span>
                            </button>
                          ))}
                        </>
                      )}
                  </div>
                  {!form.supplierId && canCreateSupplier && !showQuickAddSupplier && (
                    <button
                      type="button"
                      onClick={() => setShowQuickAddSupplier(true)}
                      className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer hover:underline"
                      style={{ color: 'var(--brand)' }}
                    >
                      <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      Quick-Add Supplier
                    </button>
                  )}
                </div>
              )}

              {showQuickAddSupplier && (
                <QuickAddSupplierCard
                  initialName={extractionMeta?.supplierName || extractionMeta?.supplierMatch?.extractedName || ''}
                  initialCode={extractionMeta?.supplierCode || extractionMeta?.supplierMatch?.extractedCode || ''}
                  initialTaxId={form.supplierTaxId}
                  initialPaymentTerms={form.paymentTerms || 'Net 30'}
                  initialCurrency={form.currency || defaultCurrency}
                  onCancel={() => setShowQuickAddSupplier(false)}
                  onCreated={(created) => {
                    userDirtyRef.current = true;
                    onSupplierCreated?.(created);
                    setForm((p) => ({
                      ...p,
                      supplierId: created.id,
                      paymentTerms: created.paymentTerms || p.paymentTerms,
                      supplierTaxId: created.taxId || p.supplierTaxId,
                      currency: created.defaultCurrency || p.currency,
                    }));
                    setExtractionMeta((prev) =>
                      prev
                        ? {
                            ...prev,
                            supplierMatch: {
                              matched: true,
                              matchedBy: 'newly_created',
                              confidence: 1,
                              candidates: [],
                            },
                            validationIssues: (prev.validationIssues || []).filter(
                              (i) => i.code !== 'supplier_unmatched',
                            ),
                          }
                        : prev,
                    );
                    setShowQuickAddSupplier(false);
                  }}
                />
              )}
            </div>
          )}

          {docType === 'invoice' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field label={meta.dateLabel} htmlFor="ext-date" required>
                  <Input id="ext-date" type="date" value={form.invoiceDate} onChange={set('invoiceDate')} />
                </Field>
                <Field label="Payment Terms" htmlFor="ext-terms">
                  <Input id="ext-terms" value={form.paymentTerms} onChange={set('paymentTerms')} placeholder="Net 30" />
                </Field>
                <Field label="Currency" htmlFor="ext-cur">
                  <Select id="ext-cur" value={form.currency} onChange={set('currency')}>
                    {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Select>
                </Field>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field label="Linked Purchase Order (optional)" htmlFor="ext-po">
                  <Select id="ext-po" value={form.purchaseOrderId} onChange={set('purchaseOrderId')}>
                    <option value="">None</option>
                    {eligiblePos.map((po) => (
                      <option key={po.id} value={po.id}>{po.orderNumber} — {po.supplier?.name || ''}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Supplier Tax ID / GST (optional)" htmlFor="ext-taxid">
                  <Input id="ext-taxid" value={form.supplierTaxId} onChange={set('supplierTaxId')} placeholder="e.g. 27AABCU9603R1ZM" />
                </Field>
                <Field label="Notes (optional)" htmlFor="ext-notes">
                  <Input id="ext-notes" value={form.notes} onChange={set('notes')} placeholder="Review or discrepancy notes" />
                </Field>
              </div>
            </>
          )}

          {docType === 'purchase_order' && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <Field label="Warehouse" htmlFor="ext-wh" required>
                <Select id="ext-wh" value={form.warehouseId} onChange={set('warehouseId')} required>
                  <option value="">Select warehouse...</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </Select>
              </Field>
              <Field label={meta.dateLabel} htmlFor="ext-date" required>
                <Input id="ext-date" type="date" value={form.invoiceDate} onChange={set('invoiceDate')} required />
              </Field>
              <Field label="Promised Delivery" htmlFor="ext-promised" required>
                <Input id="ext-promised" type="date" value={form.promisedDeliveryDate} onChange={set('promisedDeliveryDate')} required />
              </Field>
              <Field label="Currency" htmlFor="ext-cur">
                <Select id="ext-cur" value={form.currency} onChange={set('currency')}>
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </Select>
              </Field>
            </div>
          )}

          {docType === 'quotation' && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <Field label={meta.dateLabel} htmlFor="ext-date" required>
                <Input id="ext-date" type="date" value={form.invoiceDate} onChange={set('invoiceDate')} required />
              </Field>
              <Field label="Valid Until" htmlFor="ext-valid">
                <Input id="ext-valid" type="date" value={form.validUntil} onChange={set('validUntil')} />
              </Field>
              <Field label="Lead Time (days)" htmlFor="ext-lead">
                <Input id="ext-lead" type="number" min="0" max="365" value={form.leadTimeDays} onChange={set('leadTimeDays')} placeholder="e.g. 7" />
              </Field>
              <Field label="Currency" htmlFor="ext-cur">
                <Select id="ext-cur" value={form.currency} onChange={set('currency')}>
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </Select>
              </Field>
            </div>
          )}

          {docType === 'delivery_receipt' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  id="ext-rec-inv"
                  type="checkbox"
                  checked={receiveIntoInventory}
                  onChange={(e) => setReceiveIntoInventory(e.target.checked)}
                />
                <span>Post receipt movement into inventory atomically</span>
              </label>
              <Field label="Challan / Notes (optional)" htmlFor="ext-notes" className="flex-1 max-w-sm">
                <Input id="ext-notes" value={form.notes} onChange={set('notes')} placeholder="Delivery receipt remarks" />
              </Field>
            </div>
          )}

          {['purchase_order', 'quotation'].includes(docType) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Payment Terms" htmlFor="ext-terms">
                <Input id="ext-terms" value={form.paymentTerms} onChange={set('paymentTerms')} placeholder="Net 30" />
              </Field>
              <Field label="Notes (optional)" htmlFor="ext-notes">
                <Input id="ext-notes" value={form.notes} onChange={set('notes')} placeholder="Review notes" />
              </Field>
            </div>
          )}

          {linkedPoDetail && (
            <div className="space-y-2">
              <div className="flex justify-end">
                <Button type="button" size="sm" variant="subtle" onClick={prefillFromLinkedPo}>
                  Pre-fill Lines from {linkedPoDetail.orderNumber}
                </Button>
              </div>
              {liveComparison && (
                <InvoicePoComparisonCard comparison={liveComparison} title="PO vs. Scanned Invoice Diff" />
              )}
            </div>
          )}

          <LineItemsEditor
            rows={lineItems}
            onChange={updateLineItems}
            products={
              docType === 'delivery_receipt' && linkedPoDetail
                ? products.filter((p) =>
                    (linkedPoDetail.lineItems || []).some(
                      (l) => String(l.productId?._id || l.productId || '') === String(p.id),
                    ),
                  )
                : products
            }
            currency={form.currency}
            idPrefix="ext-line"
            requireProduct={docType === 'delivery_receipt'}
            showDescription
            showMatchBadges={extractionMeta?.source === 'ocr_nlp'}
            canQuickAddProduct={canCreateProduct}
            onProductCreated={onProductCreated}
            quantityMin="0.01"
            quantityStep="any"
          />

          {rejectMode && (
            <div
              className="rounded-lg border p-3 space-y-2.5"
              style={{ borderColor: 'var(--danger-border, var(--border-subtle))', background: 'var(--surface-sunken)' }}
            >
              <Field label="Rejection Reason (optional)" htmlFor="ext-reject-reason">
                <Input
                  id="ext-reject-reason"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. Duplicate scan, unreadable PDF, wrong supplier"
                />
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" size="sm" onClick={() => setRejectMode(false)}>
                  Cancel Rejection
                </Button>
                <Button variant="danger" size="sm" loading={submitting} onClick={handleReject}>
                  Confirm Reject
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              {canApprove && !rejectMode && (
                <Button variant="danger" disabled={submitting} onClick={() => setRejectMode(true)}>
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  Reject Document
                </Button>
              )}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="submit" variant="secondary" loading={submitting}>
                Save Draft
              </Button>
              {canApprove && (
                <Button
                  type="button"
                  loading={submitting}
                  onClick={(e) => {
                    const formEl = e.currentTarget.closest('form');
                    if (formEl && !formEl.reportValidity()) return;
                    saveExtraction({ approve: true });
                  }}
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  {meta.approveLabel}
                </Button>
              )}
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
