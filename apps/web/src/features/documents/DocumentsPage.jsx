import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileEdit, Upload } from 'lucide-react';
import { DOCUMENT_TYPES, PERMISSIONS } from '@supplysense/contracts';
import { documentsApi, jobsApi, procurementApi, productsApi, suppliersApi, warehousesApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatDateTime, formatFileSize, humanizeLabel } from '../../utils/format.js';
import {
  Badge,
  Button,
  DataTable,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
} from '../../components/ui/index.js';
import { DocumentReviewModal } from './DocumentReviewModal.jsx';

const EMPTY_PAG = { page: 1, limit: 10, total: 0, totalPages: 1, hasNextPage: false, hasPreviousPage: false };

const EXT_TO_MIME = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function resolveUploadMimeType(file) {
  if (file?.type) return file.type;
  const ext = String(file?.name || '').split('.').pop()?.toLowerCase() || '';
  return EXT_TO_MIME[ext] || '';
}

export function DocumentsPage() {
  useDocumentTitle('Documents');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [docs, setDocs] = useState([]);
  const [pagination, setPagination] = useState(EMPTY_PAG);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [suppliers, setSuppliers] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [reviewDoc, setReviewDoc] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const docsReqRef = useRef(0);

  const [uploadForm, setUploadForm] = useState({
    documentType: 'invoice',
    supplierId: '',
    file: null,
  });

  const loadRefs = useCallback(async () => {
    try {
      const [sRes, wRes, pRes, poRes] = await Promise.all([
        suppliersApi.list({ limit: 100 }),
        warehousesApi.list(),
        productsApi.list({ limit: 100 }),
        procurementApi.listPurchaseOrders({ limit: 100 }),
      ]);
      setSuppliers(sRes.items || []);
      setWarehouses(wRes.items || []);
      setProducts(pRes.items || []);
      setPurchaseOrders(poRes.items || []);
    } catch (err) {
      toast.error(err.message);
    }
  }, [toast]);

  const loadDocs = useCallback(async () => {
    const reqId = ++docsReqRef.current;
    try {
      const dRes = await documentsApi.list({
        page,
        limit,
        sortBy,
        sortOrder,
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
      });
      if (reqId !== docsReqRef.current) return;
      const items = dRes.items || [];
      setDocs(items);
      // Keep an open DocumentReviewModal in sync when a queued/processing doc finishes OCR/NLP via SSE.
      setReviewDoc((prev) => {
        if (!prev) return prev;
        const fresh = items.find((item) => item.id === prev.id);
        if (!fresh) return prev;
        const wasInFlight = ['pending', 'queued', 'processing'].includes(prev.processingStatus);
        if (wasInFlight && fresh.processingStatus !== prev.processingStatus) {
          return fresh;
        }
        return prev;
      });
      if (dRes.pagination) setPagination(dRes.pagination);
    } catch (err) {
      if (reqId !== docsReqRef.current) return;
      toast.error(err.message);
    }
  }, [page, limit, sortBy, sortOrder, debouncedSearch, toast]);

  useEffect(() => {
    loadRefs();
  }, [loadRefs]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  // Live SSE refresh whenever a background document OCR job updates status
  useEffect(() => {
    const controller = new AbortController();
    const stop = jobsApi.stream({
      signal: controller.signal,
      onEvent: (eventName, payload) => {
        if (eventName === 'job' && payload?.entityType === 'document') {
          loadDocs();
        }
      },
    });
    return () => {
      stop?.();
      controller.abort();
    };
  }, [loadDocs]);

  async function handleUpload(e) {
    e.preventDefault();
    const file = uploadForm.file;
    if (!file) return;
    setSubmitting(true);
    try {
      const mimeType = resolveUploadMimeType(file);
      if (!mimeType) {
        throw new Error('Unsupported or unrecognized file type. Please upload PDF, PNG, JPEG, CSV, or XLSX.');
      }
      // Step 1: Initiate signed upload record
      const init = await documentsApi.initiateUpload({
        documentType: uploadForm.documentType,
        originalFileName: file.name,
        mimeType,
        fileSize: file.size,
        supplierId: uploadForm.supplierId || null,
      });

      // Step 2: Upload raw binary to signed target (local HMAC API URL or direct S3/R2/MinIO presigned PUT)
      const isExternalPresign = init.upload.mode === 'presigned_s3';
      const putRes = await fetch(init.upload.url, {
        method: init.upload.method || 'PUT',
        credentials: isExternalPresign ? 'omit' : 'same-origin',
        headers: { 'Content-Type': init.upload.contentType },
        body: file,
      });
      if (!putRes.ok) {
        const errPayload = await putRes.json().catch(() => null);
        const xmlText = !errPayload ? await putRes.text().catch(() => '') : '';
        const xmlMsg = xmlText.match(/<Message>([^<]+)<\/Message>/i)?.[1];
        throw new Error(
          errPayload?.error?.message ||
            xmlMsg ||
            `Binary upload failed (${putRes.status})`,
        );
      }

      // Step 3: Complete & run SHA-256 duplicate hash check
      const completed = await documentsApi.completeUpload(init.document.id);
      toast.success(
        completed.document.isDuplicate
          ? 'Uploaded — flagged as duplicate SHA-256 hash!'
          : completed.document.processingStatus === 'queued'
            ? 'Uploaded and queued for Document OCR & layout extraction'
            : 'Document uploaded and ready for review',
      );
      setUploadOpen(false);
      setUploadForm({ documentType: 'invoice', supplierId: '', file: null });
      loadDocs();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Document Management"
        subtitle="Signed object storage (Local / S3-compatible R2 / MinIO), SHA-256 duplicate checks, live BullMQ OCR + NLP auto-fill, and human approval."
        actions={
          can(PERMISSIONS.DOCUMENTS_WRITE) && (
            <Button onClick={() => setUploadOpen(true)}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              Upload Document
            </Button>
          )
        }
      />

      <DataTable
        caption="Uploaded procurement documents"
        serverMode
        searchPlaceholder="Search file name, type, supplier, or invoice #..."
        searchValue={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={(nextKey, nextOrder) => {
          setSortBy(nextKey || 'createdAt');
          setSortOrder(nextOrder || 'desc');
          setPage(1);
        }}
        pagination={pagination}
        onPageChange={setPage}
        onPageSizeChange={(nextLimit) => {
          setLimit(nextLimit);
          setPage(1);
        }}
        columns={[
          {
            key: 'originalFileName',
            label: 'File Name',
            render: (r) => (
              <div className="flex flex-col gap-1 max-w-full sm:max-w-[260px] whitespace-normal min-w-0">
                <span className="font-medium leading-snug" style={{ overflowWrap: 'anywhere' }} title={r.originalFileName}>
                  {r.originalFileName}
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                {r.storageDriver === 's3' && <Badge tone="info" showIcon={false}>S3</Badge>}
                {r.isDuplicate && <Badge tone="warning">Duplicate Hash</Badge>}
                {r.ocr?.securityFlags?.length > 0 && (
                  <Badge tone="warning">Security Flag ({r.ocr.securityFlags.length})</Badge>
                )}
                {r.ocr?.status === 'completed' && !r.ocr?.securityFlags?.length && (
                  <Badge tone="success" showIcon={false}>
                    OCR {Math.round((r.ocr.avgConfidence || 0) * 100)}%
                  </Badge>
                )}
                {r.ocr?.status === 'needs_review' && !r.ocr?.securityFlags?.length && (
                  <Badge tone="warning" showIcon={false}>
                    OCR Review
                  </Badge>
                )}
                {r.ocr?.status === 'unavailable' && (
                  <Badge tone="pending" showIcon={false}>OCR Unavailable</Badge>
                )}
                {r.extraction?.source === 'ocr_nlp' && (
                  <Badge tone="info" showIcon={false}>Auto-filled</Badge>
                )}
                </div>
              </div>
            ),
          },
          { key: 'documentType', label: 'Type', render: (r) => humanizeLabel(r.documentType) },
          { key: 'supplier', label: 'Supplier', sortable: false, render: (r) => r.supplier?.name || '—' },
          { key: 'fileSize', label: 'Size', align: 'right', render: (r) => <span className="whitespace-nowrap">{formatFileSize(r.fileSize)}</span> },
          { key: 'processingStatus', label: 'Status', render: (r) => <StatusBadge status={r.processingStatus} /> },
          { key: 'createdAt', label: 'Uploaded', render: (r) => <span className="whitespace-nowrap">{formatDateTime(r.createdAt, organization?.timezone)}</span> },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            sortable: false,
            render: (r) => (
              <div className="inline-flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => documentsApi.download(r.id, r.originalFileName).catch((e) => toast.error(e.message))}
                  aria-label={`Download ${r.originalFileName}`}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                {['awaiting_review', 'queued', 'processing'].includes(r.processingStatus) && can(PERMISSIONS.DOCUMENTS_WRITE) ? (
                  <Button size="sm" variant="secondary" onClick={() => setReviewDoc(r)}>
                    <FileEdit className="h-3.5 w-3.5" aria-hidden="true" />
                    Review
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setReviewDoc(r)}>
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    View
                  </Button>
                )}
              </div>
            ),
          },
        ]}
        rows={docs}
        emptyMessage="No documents uploaded yet. Upload a PDF, PNG, JPEG, CSV, or XLSX."
      />

      {/* Upload Modal */}
      <Modal open={uploadOpen} onClose={() => setUploadOpen(false)} title="Upload Procurement Document">
        <form onSubmit={handleUpload} className="space-y-4">
          <Field
            label="Document Type"
            htmlFor="doc-type"
            required
            hint={
              uploadForm.documentType === 'invoice'
                ? 'Routes to Procurement → Invoices after review & approval.'
                : uploadForm.documentType === 'purchase_order'
                  ? 'Routes to Procurement → Purchase Orders (Draft PO) after approval.'
                  : uploadForm.documentType === 'quotation'
                    ? 'Routes to Procurement → Quotations after approval (can convert to Draft PO later).'
                    : 'Routes to Procurement → Deliveries (matched to a confirmed/partial PO) after approval.'
            }
          >
            <Select id="doc-type" value={uploadForm.documentType} onChange={(e) => setUploadForm((p) => ({ ...p, documentType: e.target.value }))}>
              {DOCUMENT_TYPES.map((t) => <option key={t} value={t}>{humanizeLabel(t)}</option>)}
            </Select>
          </Field>
          <Field label="Supplier (optional)" htmlFor="doc-sup">
            <Select id="doc-sup" value={uploadForm.supplierId} onChange={(e) => setUploadForm((p) => ({ ...p, supplierId: e.target.value }))}>
              <option value="">Assign later during review...</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="File (PDF, PNG, JPEG, CSV, XLSX — max 15MB)" htmlFor="doc-file" required>
            <Input
              id="doc-file"
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx"
              onChange={(e) => setUploadForm((p) => ({ ...p, file: e.target.files?.[0] || null }))}
              required
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setUploadOpen(false)}>Cancel</Button>
            <Button type="submit" loading={submitting}>Upload Securely</Button>
          </div>
        </form>
      </Modal>

      <DocumentReviewModal
        doc={reviewDoc}
        suppliers={suppliers}
        warehouses={warehouses}
        products={products}
        purchaseOrders={purchaseOrders}
        defaultCurrency={organization?.defaultCurrency || 'INR'}
        canApprove={can(PERMISSIONS.DOCUMENTS_APPROVE)}
        canCreateSupplier={can(PERMISSIONS.SUPPLIERS_WRITE)}
        canCreateProduct={can(PERMISSIONS.PRODUCTS_WRITE)}
        readOnly={!can(PERMISSIONS.DOCUMENTS_WRITE)}
        onSupplierCreated={(created) =>
          setSuppliers((prev) =>
            prev.some((s) => s.id === created.id) ? prev : [...prev, created],
          )
        }
        onProductCreated={(created) =>
          setProducts((prev) =>
            prev.some((p) => p.id === created.id) ? prev : [...prev, created],
          )
        }
        onClose={() => setReviewDoc(null)}
        onUpdated={loadDocs}
      />
    </div>
  );
}
