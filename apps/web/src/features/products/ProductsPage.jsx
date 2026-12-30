import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Check, GitMerge, Pencil, Plus, RefreshCw, RotateCcw, Search, Sparkles, X } from 'lucide-react';
import { PERMISSIONS } from '@supplysense/contracts';
import { productsApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatCurrency } from '../../utils/format.js';
import { Badge, Button, Card, DataTable, Input, PageHeader, Select, StatusBadge, Tabs } from '../../components/ui/index.js';
import { ProductFormModal } from './ProductFormModal.jsx';
import { ProductDetailModal } from './ProductDetailModal.jsx';
import { MergeProductsModal } from './MergeProductsModal.jsx';
import { MatchDescriptionModal } from './MatchDescriptionModal.jsx';

const EMPTY_PAG = { page: 1, limit: 10, total: 0, totalPages: 1, hasNextPage: false, hasPreviousPage: false };

function summarizeEvidenceChips(ev) {
  if (!ev || typeof ev !== 'object') return [];
  const chips = [];
  if (ev.skuMatch) chips.push({ label: 'SKU match', tone: 'success' });
  if (ev.modelMatch) chips.push({ label: 'Model match', tone: 'success' });
  if (ev.modelConflict) chips.push({ label: 'Model conflict', tone: 'danger' });
  if (ev.unitConflict) chips.push({ label: 'Unit conflict', tone: 'danger' });
  if (ev.brandConflict) chips.push({ label: 'Brand conflict', tone: 'warning' });
  if (Array.isArray(ev.numericSpecConflicts) && ev.numericSpecConflicts.length > 0) {
    chips.push({ label: ev.numericSpecConflicts[0], tone: 'danger' });
  }
  if (ev.packQuantityDetected) {
    chips.push({ label: `Pack ×${ev.packQuantityDetected}`, tone: 'info' });
  }
  return chips;
}

function ClassificationBadge({ value }) {
  if (value === 'high_confidence') return <Badge tone="success">High</Badge>;
  if (value === 'possible_match') return <Badge tone="info">Possible</Badge>;
  if (value === 'uncertain') return <Badge tone="warning">Uncertain</Badge>;
  return <Badge tone="pending">No match</Badge>;
}

export function ProductsPage() {
  useDocumentTitle('Products');
  const { can } = useAuth();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState('catalog');
  const [products, setProducts] = useState([]);
  const [allActiveProducts, setAllActiveProducts] = useState([]);
  const [pagination, setPagination] = useState(EMPTY_PAG);
  const [candidates, setCandidates] = useState([]);
  const [embeddingStats, setEmbeddingStats] = useState(null);
  const [trainingStats, setTrainingStats] = useState(null);
  const [aiMatchingConfigured, setAiMatchingConfigured] = useState(false);
  const [syncingEmbeddings, setSyncingEmbeddings] = useState(false);
  const [retrainingModel, setRetrainingModel] = useState(false);
  const [correctingId, setCorrectingId] = useState(null);
  const [correctedProductId, setCorrectedProductId] = useState('');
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
      setEmbeddingStats(cRes.embeddingStats || null);
      setTrainingStats(cRes.trainingStats || null);
      setAiMatchingConfigured(Boolean(cRes.aiMatchingConfigured));
    } catch (err) {
      if (reqId !== reqSeqRef.current) return;
      toast.error(err.message);
    }
  }, [page, limit, sortBy, sortOrder, debouncedSearch, showArchived, toast]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  async function handleConfirmMatch(id, decision, overrideProductId = null) {
    try {
      const payload = {
        decision,
        ...(overrideProductId ? { candidateProductId: overrideProductId } : {}),
      };
      const res = await productsApi.confirmMatch(id, payload);
      const removed = Number(res?.removedSiblings || 0);
      const parts = [decision === 'corrected' ? 'Match corrected' : `Match marked as ${decision}`];
      if (removed > 0) parts.push(`removed ${removed} sibling row(s)`);
      if (res?.retraining?.trained && res.retraining.model?.version) {
        parts.push(`model retrained (v${res.retraining.model.version})`);
      }
      toast.success(parts.join(' · '));
      setCorrectingId(null);
      setCorrectedProductId('');
      loadProducts();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleRetrainModel() {
    setRetrainingModel(true);
    try {
      const res = await productsApi.retrainMatcher({ includeSyntheticPrior: true });
      if (res?.retraining?.trained) {
        const m = res.retraining.model;
        const cv = m?.metrics?.cv_f1 != null ? ` · CV F1 ${Math.round(m.metrics.cv_f1 * 100)}%` : '';
        toast.success(`Matcher retrained (v${m.version} · ${m.feedbackCount} feedback label(s)${cv})`);
      } else {
        toast.warning(
          res?.retraining?.reason === 'no_feedback_yet'
            ? 'Review at least one match candidate first to collect feedback labels.'
            : 'Model retraining unavailable while AI service is offline.',
        );
      }
      loadProducts();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRetrainingModel(false);
    }
  }

  async function handleSyncEmbeddings() {
    setSyncingEmbeddings(true);
    try {
      const res = await productsApi.backfillEmbeddings({ sync: true, force: false });
      const st = res?.stats || {};
      if (st.engine === 'ai_matching_disabled') {
        toast.warning('AI product matching service is disabled; deterministic fallback stays active.');
      } else {
        toast.success(`Synced ${st.embedded ?? 0} SKU embedding(s) (${st.skipped ?? 0} already cached)`);
      }
      loadProducts();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSyncingEmbeddings(false);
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
          <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={aiMatchingConfigured ? 'info' : 'warning'}>
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  {aiMatchingConfigured ? 'all-MiniLM-L6-v2 Hybrid' : 'Deterministic Fallback'}
                </span>
              </Badge>
              {embeddingStats && (
                <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }} data-testid="embedding-coverage">
                  Embeddings: <strong>{embeddingStats.embeddedCount}/{embeddingStats.totalActive}</strong> SKUs ({embeddingStats.coveragePercent}%)
                </span>
              )}
              {trainingStats && (
                <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }} data-testid="training-stats">
                  · Feedback: <strong>{trainingStats.feedbackCount}</strong> (+{trainingStats.positiveCount}/-{trainingStats.negativeCount})
                  {trainingStats.model ? (
                    <>
                      {' · '}
                      <Badge tone="success">
                        Model v{trainingStats.model.version}
                        {trainingStats.model.metrics?.cv_f1 != null
                          ? ` · CV F1 ${Math.round(trainingStats.model.metrics.cv_f1 * 100)}%`
                          : ''}
                      </Badge>
                    </>
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}> · Base prior active</span>
                  )}
                </span>
              )}
            </div>
            {can(PERMISSIONS.PRODUCTS_MATCH) && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={retrainingModel}
                  onClick={handleRetrainModel}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Retrain Model
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={syncingEmbeddings}
                  onClick={handleSyncEmbeddings}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Sync Embeddings
                </Button>
              </div>
            )}
          </Card>

          <DataTable
            caption="Product match candidates and reviewer decisions"
            searchPlaceholder="Search description, SKU, or decision..."
            columns={[
              {
                key: 'sourceDescription',
                label: 'Supplier Description',
                render: (r) => (
                  <div className="whitespace-normal break-words min-w-[200px] max-w-[280px]">
                    <div className="font-medium text-xs leading-snug flex flex-wrap items-center gap-1.5">
                      <span>{r.sourceDescription}</span>
                      {r.sourceDocumentId && (
                        <span
                          className="text-[10px] font-medium px-1.5 py-0.5 rounded border"
                          style={{
                            borderColor: 'var(--info-border)',
                            background: 'var(--info-bg)',
                            color: 'var(--info-text)',
                          }}
                        >
                          From Doc
                        </span>
                      )}
                    </div>
                    {r.reasoning && (
                      <div className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--text-muted)' }}>
                        {r.reasoning}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: 'candidateProduct',
                label: 'Candidate SKU',
                sortValue: (r) => `${r.candidateProduct?.sku || ''} ${r.candidateProduct?.canonicalName || ''}`,
                render: (r) => (
                  <div className="whitespace-normal break-words min-w-[160px] max-w-[240px] text-xs leading-snug">
                    <span className="font-mono-data font-semibold" style={{ color: 'var(--brand)' }}>
                      {r.candidateProduct?.sku}
                    </span>
                    <div style={{ color: 'var(--text-secondary)' }}>{r.candidateProduct?.canonicalName}</div>
                    {r.decisionStatus === 'corrected' && r.correctedProduct && (
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--info-text)' }}>
                        Corrected → <span className="font-mono-data font-medium">{r.correctedProduct.sku}</span>
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: 'semanticSimilarity',
                label: 'Sem / Tok',
                align: 'right',
                render: (r) => (
                  <div className="tabular-nums font-mono-data text-xs leading-tight whitespace-nowrap">
                    <div className="font-medium">
                      {r.semanticSimilarity != null ? `${Math.round(r.semanticSimilarity * 100)}%` : '—'}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      tok {Math.round((r.tokenSimilarity || 0) * 100)}%
                    </div>
                  </div>
                ),
              },
              {
                key: 'compositeScore',
                label: 'Score / Tier',
                align: 'right',
                render: (r) => {
                  const scoreVal = r.compositeScore ?? r.tokenSimilarity ?? 0;
                  return (
                    <div className="flex flex-col items-end gap-1 whitespace-nowrap">
                      <span className="tabular-nums font-mono-data text-xs font-semibold">
                        {Math.round(scoreVal * 100)}%
                      </span>
                      <ClassificationBadge value={r.matchClassification} />
                    </div>
                  );
                },
              },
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
                  const chips = summarizeEvidenceChips(r.attributeEvidence);
                  return (
                    <div className="flex flex-col gap-1 items-start whitespace-normal">
                      <Badge tone={tone}>
                        {r.attributeMatchStatus === 'conflict'
                          ? 'Conflict'
                          : r.attributeMatchStatus === 'matched'
                            ? 'Matched'
                            : r.attributeMatchStatus === 'partial'
                              ? 'Partial'
                              : 'Unknown'}
                      </Badge>
                      {chips.length > 0 && (
                        <div className="flex flex-wrap gap-1 max-w-[160px]">
                          {chips.slice(0, 2).map((chip, idx) => (
                            <span
                              key={`${chip.label}-${idx}`}
                              className="text-[10px] px-1.5 py-0.5 rounded border whitespace-nowrap"
                              style={{
                                borderColor: chip.tone === 'danger' ? 'var(--danger-border)' : chip.tone === 'warning' ? 'var(--warning-border)' : 'var(--border-subtle)',
                                background: chip.tone === 'danger' ? 'var(--danger-bg)' : chip.tone === 'warning' ? 'var(--warning-bg)' : 'var(--bg-subtle)',
                                color: chip.tone === 'danger' ? 'var(--danger-text)' : chip.tone === 'warning' ? 'var(--warning-text)' : 'var(--text-secondary)',
                              }}
                            >
                              {chip.label}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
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
                render: (r) => {
                  if (r.decisionStatus !== 'pending' || !can(PERMISSIONS.PRODUCTS_MATCH)) return '—';
                  if (correctingId === r.id) {
                    return (
                      <div className="flex flex-col items-end gap-1.5 min-w-[175px]">
                        <Select
                          aria-label="Select correct SKU"
                          value={correctedProductId}
                          onChange={(e) => setCorrectedProductId(e.target.value)}
                          className="text-xs"
                        >
                          <option value="">Choose correct SKU...</option>
                          {allActiveProducts.map((p) => (
                            <option key={p.id} value={p.id}>{p.sku} — {p.canonicalName}</option>
                          ))}
                        </Select>
                        <div className="inline-flex gap-1">
                          <Button
                            size="sm"
                            disabled={!correctedProductId}
                            onClick={() => handleConfirmMatch(r.id, 'corrected', correctedProductId)}
                          >
                            Save
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => { setCorrectingId(null); setCorrectedProductId(''); }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div className="flex flex-col items-end gap-1 whitespace-nowrap">
                      <Button size="sm" variant="subtle" onClick={() => handleConfirmMatch(r.id, 'confirmed')}>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" /> Confirm
                      </Button>
                      <div className="inline-flex gap-1">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setCorrectingId(r.id);
                            setCorrectedProductId('');
                          }}
                        >
                          Correct
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => handleConfirmMatch(r.id, 'rejected')}>
                          <X className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                        </Button>
                      </div>
                    </div>
                  );
                },
              },
            ]}
            rows={candidates}
            emptyMessage="No match candidates yet. Click Match Description to test all-MiniLM-L6-v2 SKU normalization."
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
