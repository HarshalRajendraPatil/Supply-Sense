import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Check, GitMerge, Pencil, Plus, RotateCcw, Search, X } from 'lucide-react';
import { PERMISSIONS } from '@supplysense/contracts';
import { productsApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatCurrency } from '../../utils/format.js';
import { Badge, Button, Card, DataTable, Input, PageHeader, StatusBadge, Tabs } from '../../components/ui/index.js';
import { ProductFormModal } from './ProductFormModal.jsx';
import { ProductDetailModal } from './ProductDetailModal.jsx';
import { MergeProductsModal } from './MergeProductsModal.jsx';
import { MatchDescriptionModal } from './MatchDescriptionModal.jsx';

const EMPTY_PAG = { page: 1, limit: 10, total: 0, totalPages: 1, hasNextPage: false, hasPreviousPage: false };

export function ProductsPage() {
  useDocumentTitle('Products');
  const { can } = useAuth();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState('catalog');
  const [products, setProducts] = useState([]);
  const [allActiveProducts, setAllActiveProducts] = useState([]);
  const [pagination, setPagination] = useState(EMPTY_PAG);
  const [candidates, setCandidates] = useState([]);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [showArchived, setShowArchived] = useState(false);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [detailProductId, setDetailProductId] = useState(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [matchOpen, setMatchOpen] = useState(false);

  const reqSeqRef = useRef(0);
  const loadProducts = useCallback(async () => {
    const reqId = ++reqSeqRef.current;
    try {
      const [pRes, allRes, cRes] = await Promise.all([
        productsApi.list({
          page,
          limit,
          sortBy,
          sortOrder,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(showArchived ? { includeArchived: 'true' } : {}),
        }),
        productsApi.list({ limit: 100 }),
        productsApi.listMatchCandidates(),
      ]);
      if (reqId !== reqSeqRef.current) return;
      setProducts(pRes.items || []);
      if (pRes.pagination) setPagination(pRes.pagination);
      setAllActiveProducts(allRes.items || []);
      setCandidates(cRes.items || []);
    } catch (err) {
      if (reqId !== reqSeqRef.current) return;
      toast.error(err.message);
    }
  }, [page, limit, sortBy, sortOrder, debouncedSearch, showArchived, toast]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  async function handleConfirmMatch(id, decision) {
    try {
      await productsApi.confirmMatch(id, { decision });
      toast.success(`Match marked as ${decision}`);
      loadProducts();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleToggleArchive(product) {
    try {
      if (product.status === 'archived') {
        await productsApi.update(product.id, { status: 'active' });
        toast.success(`Restored ${product.sku}`);
      } else {
        await productsApi.archive(product.id);
        toast.success(`Archived ${product.sku}`);
      }
      loadProducts();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Product Catalog"
        subtitle="Canonical SKU registry, supplier offers/MOQ, merging, and attribute matching."
        actions={
          <>
            {can(PERMISSIONS.PRODUCTS_ARCHIVE) && (
              <Button variant="secondary" onClick={() => setMergeOpen(true)}>
                <GitMerge className="h-4 w-4" aria-hidden="true" />
                Merge Duplicates
              </Button>
            )}
            {can(PERMISSIONS.PRODUCTS_MATCH) && (
              <Button variant="secondary" onClick={() => setMatchOpen(true)}>
                Match Description
              </Button>
            )}
            {can(PERMISSIONS.PRODUCTS_WRITE) && (
              <Button onClick={() => { setEditingProduct(null); setFormOpen(true); }}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Product
              </Button>
            )}
          </>
        }
      />

      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Product sections"
        tabs={[
          { id: 'catalog', label: 'Canonical SKUs', count: pagination.total },
          { id: 'matching', label: 'Match Candidates', count: candidates.length },
        ]}
      />

      {activeTab === 'catalog' ? (
        <div className="space-y-4">
          <search>
            <Card className="p-3.5 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                <Input
                  aria-label="Search products"
                  placeholder="Search SKU, canonical name, brand..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  className="pl-9"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => {
                    setShowArchived(e.target.checked);
                    setPage(1);
                  }}
                />
                Show archived SKUs
              </label>
            </Card>
          </search>

          <DataTable
            caption="Canonical product catalog"
            serverMode
            searchable={false}
            pagination={pagination}
            onPageChange={setPage}
            onPageSizeChange={(nextLimit) => {
              setLimit(nextLimit);
              setPage(1);
            }}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onSortChange={(nextKey, nextOrder) => {
              setSortBy(nextKey || 'createdAt');
              setSortOrder(nextOrder || 'desc');
              setPage(1);
            }}
            columns={[
              {
                key: 'sku',
                label: 'SKU',
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => setDetailProductId(r.id)}
                    className="font-mono-data text-xs font-medium bg-transparent border-0 p-0 cursor-pointer hover:underline"
                    style={{ color: 'var(--brand)' }}
                  >
                    {r.sku}
                  </button>
                ),
              },
              { key: 'canonicalName', label: 'Product Name' },
              { key: 'category', label: 'Category' },
              { key: 'brand', label: 'Brand / Model', render: (r) => [r.brand, r.modelNumber].filter(Boolean).join(' · ') || '—' },
              { key: 'baseUnit', label: 'Unit' },
              { key: 'standardCostMinor', label: 'Std Cost', align: 'right', render: (r) => <span className="font-mono-data text-xs">{formatCurrency(r.standardCostMinor, r.currency)}</span> },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              {
                key: 'actions',
                label: 'Actions',
                align: 'right',
                sortable: false,
                render: (r) => (
                  <div className="inline-flex items-center gap-1">
                    {can(PERMISSIONS.PRODUCTS_WRITE) && (
                      <Button size="sm" variant="ghost" onClick={() => { setEditingProduct(r); setFormOpen(true); }} aria-label={`Edit ${r.sku}`}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                    {can(PERMISSIONS.PRODUCTS_ARCHIVE) && (
                      <Button size="sm" variant="ghost" onClick={() => handleToggleArchive(r)} aria-label={r.status === 'archived' ? `Restore ${r.sku}` : `Archive ${r.sku}`}>
                        {r.status === 'archived' ? <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> : <Archive className="h-3.5 w-3.5" aria-hidden="true" />}
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
            rows={products}
            emptyMessage="No products found. Add your first canonical SKU."
          />
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
            Currently running deterministic token + structured-attribute matching. Semantic embeddings via Python sentence-transformers plug in during the AI phase.
          </p>
          <DataTable
            caption="Product match candidates and reviewer decisions"
            searchPlaceholder="Search description, SKU, or decision..."
            columns={[
              { key: 'sourceDescription', label: 'Supplier Description' },
              {
                key: 'candidateProduct',
                label: 'Candidate Canonical SKU',
                sortValue: (r) => `${r.candidateProduct?.sku || ''} ${r.candidateProduct?.canonicalName || ''}`,
                render: (r) => (
                  <span>
                    <span className="font-mono-data text-xs font-medium">{r.candidateProduct?.sku}</span> — {r.candidateProduct?.canonicalName}
                  </span>
                ),
              },
              { key: 'tokenSimilarity', label: 'Token Score', align: 'right', render: (r) => <span className="tabular-nums">{Math.round((r.tokenSimilarity || 0) * 100)}%</span> },
              {
                key: 'attributeMatchStatus',
                label: 'Attributes',
                render: (r) => {
                  const tone =
                    r.attributeMatchStatus === 'conflict'
                      ? 'danger'
                      : r.attributeMatchStatus === 'matched'
                        ? 'success'
                        : r.attributeMatchStatus === 'partial'
                          ? 'warning'
                          : 'pending';
                  return <Badge tone={tone}>{r.attributeMatchStatus === 'conflict' ? 'Conflict' : r.attributeMatchStatus === 'matched' ? 'Matched' : r.attributeMatchStatus === 'partial' ? 'Partial' : 'Unknown'}</Badge>;
                },
              },
              {
                key: 'decisionStatus',
                label: 'Decision',
                render: (r) => (
                  <StatusBadge
                    status={
                      r.decisionStatus === 'confirmed'
                        ? 'approved'
                        : r.decisionStatus === 'rejected'
                          ? 'rejected'
                          : r.decisionStatus === 'corrected'
                            ? 'corrected'
                            : 'pending_review'
                    }
                  />
                ),
              },
              {
                key: 'actions',
                label: 'Review',
                align: 'right',
                sortable: false,
                render: (r) =>
                  r.decisionStatus === 'pending' && can(PERMISSIONS.PRODUCTS_MATCH) ? (
                    <div className="inline-flex gap-1.5">
                      <Button size="sm" variant="subtle" onClick={() => handleConfirmMatch(r.id, 'confirmed')}>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" /> Confirm
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => handleConfirmMatch(r.id, 'rejected')}>
                        <X className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                      </Button>
                    </div>
                  ) : '—',
              },
            ]}
            rows={candidates}
            emptyMessage="No match candidates yet. Click Match Description to test supplier SKU normalization."
          />
        </div>
      )}

      <ProductFormModal open={formOpen} onClose={() => setFormOpen(false)} product={editingProduct} onSuccess={loadProducts} />
      <ProductDetailModal productId={detailProductId} onClose={() => setDetailProductId(null)} onChanged={loadProducts} />
      <MergeProductsModal open={mergeOpen} onClose={() => setMergeOpen(false)} products={allActiveProducts} onSuccess={loadProducts} />
      <MatchDescriptionModal open={matchOpen} onClose={() => setMatchOpen(false)} onMatched={() => { setActiveTab('matching'); loadProducts(); }} />
    </div>
  );
}
