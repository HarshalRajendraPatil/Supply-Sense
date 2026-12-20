import { useCallback, useEffect, useState } from 'react';
import { Download, Eye, FileEdit, Upload } from 'lucide-react';
import { DOCUMENT_TYPES, PERMISSIONS } from '@supplysense/contracts';
import { documentsApi, productsApi, suppliersApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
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

export function DocumentsPage() {
  useDocumentTitle('Documents');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [docs, setDocs] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [reviewDoc, setReviewDoc] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const [uploadForm, setUploadForm] = useState({
    documentType: 'invoice',
    supplierId: '',
    file: null,
  });

  const loadDocs = useCallback(async () => {
    try {
      const [dRes, sRes, pRes] = await Promise.all([
        documentsApi.list(50),
        suppliersApi.list({ limit: 100 }),
        productsApi.list({ limit: 100 }),
      ]);
      setDocs(dRes.items || []);
      setSuppliers(sRes.items || []);
      setProducts(pRes.items || []);
    } catch (err) {
      toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  async function handleUpload(e) {
    e.preventDefault();
    const file = uploadForm.file;
    if (!file) return;
    setSubmitting(true);
    try {
      // Step 1: Initiate signed upload record
      const init = await documentsApi.initiateUpload({
        documentType: uploadForm.documentType,
        originalFileName: file.name,
        mimeType: file.type || 'application/pdf',
        fileSize: file.size,
        supplierId: uploadForm.supplierId || null,
      });

      // Step 2: Upload raw binary to signed local storage URL
      const putRes = await fetch(init.upload.url, {
        method: 'PUT',
        headers: { 'Content-Type': init.upload.contentType },
        body: file,
      });
      if (!putRes.ok) {
        const errPayload = await putRes.json().catch(() => null);
        throw new Error(errPayload?.error?.message || 'Binary upload failed');
      }

      // Step 3: Complete & run SHA-256 duplicate hash check
      const completed = await documentsApi.completeUpload(init.document.id);
      toast.success(
        completed.document.isDuplicate
          ? 'Uploaded — flagged as duplicate SHA-256 hash!'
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
        subtitle="Local signed storage adapter with SHA-256 duplicate checks and manual review/approval. Automated OCR/NLP unlocks in the Python AI phase."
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
        columns={[
          {
            key: 'originalFileName',
            label: 'File Name',
            render: (r) => (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium">{r.originalFileName}</span>
                {r.isDuplicate && <Badge tone="warning">Duplicate Hash</Badge>}
              </div>
            ),
          },
          { key: 'documentType', label: 'Type', render: (r) => humanizeLabel(r.documentType) },
          { key: 'supplier', label: 'Supplier', render: (r) => r.supplier?.name || '—' },
          { key: 'fileSize', label: 'Size', align: 'right', render: (r) => <span className="whitespace-nowrap">{formatFileSize(r.fileSize)}</span> },
          { key: 'processingStatus', label: 'Status', render: (r) => <StatusBadge status={r.processingStatus} /> },
          { key: 'createdAt', label: 'Uploaded', render: (r) => formatDateTime(r.createdAt, organization?.timezone) },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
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
                {!['completed', 'rejected'].includes(r.processingStatus) && can(PERMISSIONS.DOCUMENTS_WRITE) ? (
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
          <Field label="Document Type" htmlFor="doc-type" required>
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
        products={products}
        defaultCurrency={organization?.defaultCurrency || 'INR'}
        canApprove={can(PERMISSIONS.DOCUMENTS_APPROVE)}
        readOnly={!can(PERMISSIONS.DOCUMENTS_WRITE)}
        onClose={() => setReviewDoc(null)}
        onUpdated={loadDocs}
      />
    </div>
  );
}
