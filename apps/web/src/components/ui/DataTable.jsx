import { useEffect, useId, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from 'lucide-react';

const NON_SORTABLE_KEYS = new Set(['actions', 'action', 'review', 'changes']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2})?/;

function extractReadableText(val, depth = 0) {
  if (val === null || val === undefined || depth > 2) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) {
    return val.map((item) => extractReadableText(item, depth + 1)).filter(Boolean).join(' ');
  }
  if (typeof val === 'object') {
    const preferredKeys = [
      'sku',
      'canonicalName',
      'orderNumber',
      'invoiceNumber',
      'name',
      'code',
      'email',
      'description',
      'status',
      'sourceDescription',
      'policyName',
      'originalFileName',
      'movementType',
      'availabilityStatus',
      'deliveryStatus',
      'approvalStatus',
      'reviewStatus',
    ];
    const parts = [];
    for (const k of preferredKeys) {
      if (val[k] !== undefined && val[k] !== null && typeof val[k] !== 'object') {
        parts.push(String(val[k]));
      }
    }
    if (parts.length > 0) return parts.join(' ');
    return Object.values(val)
      .slice(0, 6)
      .map((v) => extractReadableText(v, depth + 1))
      .filter(Boolean)
      .join(' ');
  }
  return '';
}

function getColumnSearchText(row, col) {
  if (typeof col.searchValue === 'function') {
    return extractReadableText(col.searchValue(row));
  }
  if (typeof col.sortValue === 'function') {
    return extractReadableText(col.sortValue(row));
  }
  const raw = row[col.key];
  if (raw !== undefined) return extractReadableText(raw);
  return '';
}

function getColumnSortValue(row, col) {
  if (typeof col.sortValue === 'function') return col.sortValue(row);
  const raw = row[col.sortKey || col.key];
  if (raw && typeof raw === 'object' && !(raw instanceof Date)) {
    return (
      raw.sku ??
      raw.orderNumber ??
      raw.invoiceNumber ??
      raw.canonicalName ??
      raw.name ??
      raw.code ??
      raw.email ??
      ''
    );
  }
  return raw;
}

function isEmptySortVal(v) {
  return v === null || v === undefined || v === '';
}

function compareValues(a, b) {
  const aEmpty = isEmptySortVal(a);
  const bEmpty = isEmptySortVal(b);
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  if (a instanceof Date || b instanceof Date) {
    const tA = new Date(a).getTime();
    const tB = new Date(b).getTime();
    if (Number.isFinite(tA) && Number.isFinite(tB)) return tA - tB;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b);
  }

  const sA = String(a);
  const sB = String(b);
  if (ISO_DATE_RE.test(sA) && ISO_DATE_RE.test(sB)) {
    const tA = Date.parse(sA);
    const tB = Date.parse(sB);
    if (Number.isFinite(tA) && Number.isFinite(tB)) return tA - tB;
  }

  return sA.localeCompare(sB, undefined, { numeric: true, sensitivity: 'base' });
}

function isColumnSortable(col) {
  if (typeof col.sortable === 'boolean') return col.sortable;
  return !NON_SORTABLE_KEYS.has(col.key);
}

/**
 * Semantic, accessible, container-query responsive data table with built-in
 * search, column-wise sorting, and pagination.
 *
 * Supports both automatic client-side mode (default) and controlled server-side mode
 * (`serverMode={true}` with `pagination`, `onPageChange`, `onPageSizeChange`,
 * `sortBy`, `sortOrder`, `onSortChange`, `searchValue`, `onSearchChange`).
 */
export function DataTable({
  caption,
  columns,
  rows = [],
  rowKey = (r, idx) => r?.id ?? r?._id ?? idx,
  emptyMessage = 'No records found.',
  searchable = true,
  searchPlaceholder = 'Search table...',
  searchValue,
  onSearchChange,
  sortBy: controlledSortBy,
  sortOrder: controlledSortOrder,
  onSortChange,
  serverMode = false,
  pagination: serverPagination = null,
  onPageChange,
  onPageSizeChange,
  defaultPageSize = 10,
  pageSizeOptions = [5, 10, 25, 50],
  compact = false,
  loading = false,
  toolbarExtra = null,
  showControls = true,
}) {
  const captionId = useId();
  const searchId = useId();
  const pageSizeId = useId();

  const [localSearch, setLocalSearch] = useState('');
  const [localSort, setLocalSort] = useState({ key: '', order: '' });
  const [localPage, setLocalPage] = useState(1);
  const [localPageSize, setLocalPageSize] = useState(defaultPageSize);

  const effectiveSearch = searchValue !== undefined ? searchValue : localSearch;
  const effectiveSortKey = serverMode ? controlledSortBy || '' : controlledSortBy !== undefined ? controlledSortBy : localSort.key;
  const effectiveSortOrder = serverMode
    ? controlledSortOrder || 'desc'
    : controlledSortOrder !== undefined
      ? controlledSortOrder
      : localSort.order;

  const filteredRows = useMemo(() => {
    if (serverMode) return rows;
    const term = String(effectiveSearch || '').trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((row) => {
      for (const col of columns) {
        if (!isColumnSortable(col) && typeof col.searchValue !== 'function') continue;
        if (getColumnSearchText(row, col).toLowerCase().includes(term)) return true;
      }
      // Fallback: inspect common row fields so populated nested data is always searchable
      return extractReadableText(row).toLowerCase().includes(term);
    });
  }, [rows, columns, effectiveSearch, serverMode]);

  const sortedRows = useMemo(() => {
    if (serverMode || !effectiveSortKey || !effectiveSortOrder) return filteredRows;
    const col = columns.find((c) => (c.sortKey || c.key) === effectiveSortKey || c.key === effectiveSortKey);
    if (!col) return filteredRows;
    const mult = effectiveSortOrder === 'asc' ? 1 : -1;
    return [...filteredRows].sort((a, b) => {
      const vA = getColumnSortValue(a, col);
      const vB = getColumnSortValue(b, col);
      const aEmpty = isEmptySortVal(vA);
      const bEmpty = isEmptySortVal(vB);
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      return compareValues(vA, vB) * mult;
    });
  }, [filteredRows, columns, effectiveSortKey, effectiveSortOrder, serverMode]);

  const totalCount = serverMode && serverPagination ? serverPagination.total : sortedRows.length;
  const activePageSize = serverMode && serverPagination ? serverPagination.limit : localPageSize;
  const totalPages = serverMode && serverPagination
    ? Math.max(1, serverPagination.totalPages)
    : Math.max(1, Math.ceil(sortedRows.length / Math.max(1, activePageSize)));
  const activePage = serverMode && serverPagination
    ? Math.min(Math.max(1, serverPagination.page), totalPages)
    : Math.min(Math.max(1, localPage), totalPages);

  useEffect(() => {
    if (!serverMode && localPage > totalPages) {
      setLocalPage(totalPages);
    }
  }, [serverMode, localPage, totalPages]);

  const visibleRows = useMemo(() => {
    if (serverMode) return sortedRows;
    const start = (activePage - 1) * activePageSize;
    return sortedRows.slice(start, start + activePageSize);
  }, [sortedRows, serverMode, activePage, activePageSize]);

  const normalizedPageSizeOptions = useMemo(() => {
    const merged = new Set([...pageSizeOptions, activePageSize]);
    return [...merged].sort((a, b) => a - b);
  }, [pageSizeOptions, activePageSize]);

  function handleSearchInput(val) {
    if (onSearchChange) onSearchChange(val);
    else setLocalSearch(val);
    if (!serverMode) setLocalPage(1);
    else if (onPageChange) onPageChange(1);
  }

  function handleSortClick(col) {
    const key = col.sortKey || col.key;
    let nextKey = key;
    let nextOrder = 'asc';
    if (effectiveSortKey === key) {
      if (effectiveSortOrder === 'asc') {
        nextOrder = 'desc';
      } else if (effectiveSortOrder === 'desc') {
        if (serverMode) {
          nextOrder = 'asc';
        } else {
          nextKey = '';
          nextOrder = '';
        }
      }
    }
    if (onSortChange) {
      onSortChange(nextKey, nextOrder);
    } else {
      setLocalSort({ key: nextKey, order: nextOrder });
    }
    if (!serverMode) setLocalPage(1);
  }

  function handlePageGo(nextPage) {
    const clamped = Math.min(Math.max(1, nextPage), totalPages);
    if (serverMode) onPageChange?.(clamped);
    else setLocalPage(clamped);
  }

  function handlePageSizeSelect(nextLimit) {
    const num = Number(nextLimit);
    if (serverMode) {
      onPageSizeChange?.(num);
      onPageChange?.(1);
    } else {
      setLocalPageSize(num);
      setLocalPage(1);
    }
  }

  const startIdx = totalCount === 0 ? 0 : (activePage - 1) * activePageSize + 1;
  const endIdx = totalCount === 0 ? 0 : Math.min(activePage * activePageSize, totalCount);
  const hasPrev = activePage > 1;
  const hasNext = activePage < totalPages;
  const showToolbar = showControls && (searchable || Boolean(toolbarExtra));

  return (
    <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
      {showToolbar && (
        <div className="ss-table-toolbar">
          {searchable && (
            <div className="relative flex-1 min-w-[180px] max-w-sm">
              <Search
                className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-muted)' }}
                aria-hidden="true"
              />
              <input
                id={searchId}
                type="search"
                value={effectiveSearch}
                onChange={(e) => handleSearchInput(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={`${caption} search`}
                className={`ss-table-search ${effectiveSearch ? 'pr-7' : ''}`}
              />
              {effectiveSearch && (
                <button
                  type="button"
                  onClick={() => handleSearchInput('')}
                  aria-label="Clear table search"
                  className="ss-table-search-clear"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          {toolbarExtra && <div className="flex items-center gap-2 flex-wrap">{toolbarExtra}</div>}
        </div>
      )}

      <div
        tabIndex={0}
        role="region"
        aria-labelledby={captionId}
        aria-busy={loading || undefined}
        className="ss-table-wrapper"
        style={loading ? { opacity: 0.7 } : undefined}
      >
        <table className={`ss-table ss-table-responsive ${compact ? 'ss-table-compact' : ''}`}>
          <caption id={captionId} className="visually-hidden">
            {caption}
          </caption>
          <thead>
            <tr>
              {columns.map((col) => {
                const sortable = isColumnSortable(col);
                const sortKey = col.sortKey || col.key;
                const isActive = sortable && effectiveSortKey === sortKey && Boolean(effectiveSortOrder);
                const ariaSort = !sortable
                  ? undefined
                  : isActive
                    ? effectiveSortOrder === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none';
                const SortIcon = !isActive
                  ? ArrowUpDown
                  : effectiveSortOrder === 'asc'
                    ? ArrowUp
                    : ArrowDown;

                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={ariaSort}
                    style={col.align === 'right' ? { textAlign: 'end' } : undefined}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => handleSortClick(col)}
                        className={`ss-sort-btn ${col.align === 'right' ? 'justify-end ml-auto' : ''}`}
                      >
                        <span>{col.label}</span>
                        <SortIcon
                          className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'ss-sort-icon-active' : 'ss-sort-icon'}`}
                          aria-hidden="true"
                        />
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="text-center py-8"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {effectiveSearch && !serverMode
                    ? `No records match "${effectiveSearch}".`
                    : emptyMessage}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => (
                <tr key={rowKey(row, (activePage - 1) * activePageSize + idx)}>
                  {columns.map((col, colIdx) => {
                    const content = col.render ? col.render(row) : row[col.key];
                    if (colIdx === 0) {
                      return (
                        <th key={col.key} scope="row" data-label={col.label}>
                          {content}
                        </th>
                      );
                    }
                    return (
                      <td
                        key={col.key}
                        data-label={col.label}
                        style={col.align === 'right' ? { textAlign: 'end' } : undefined}
                      >
                        {content}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {showControls && (
        <nav aria-label={`${caption} pagination`} className="ss-table-pagination">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {totalCount === 0
                ? 'Showing 0 records'
                : `Showing ${startIdx}–${endIdx} of ${totalCount}`}
            </span>
            <label htmlFor={pageSizeId} className="inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              <span>Rows</span>
              <select
                id={pageSizeId}
                value={activePageSize}
                onChange={(e) => handlePageSizeSelect(e.target.value)}
                className="ss-table-pagesize"
                aria-label={`${caption} rows per page`}
              >
                {normalizedPageSizeOptions.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
              Page {activePage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={!hasPrev}
              onClick={() => handlePageGo(activePage - 1)}
              className="ss-page-btn"
              aria-label={`Previous page of ${caption}`}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={!hasNext}
              onClick={() => handlePageGo(activePage + 1)}
              className="ss-page-btn"
              aria-label={`Next page of ${caption}`}
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}
