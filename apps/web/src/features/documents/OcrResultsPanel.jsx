import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileText, Loader2, ShieldAlert, Table2 } from 'lucide-react';
import { documentsApi } from '../../api/endpoints.js';
import { humanizeLabel } from '../../utils/format.js';
import { Badge, Card, Tabs } from '../../components/ui/index.js';

const REGION_STYLES = {
  header: { border: '#2563eb', bg: 'rgba(37, 99, 235, 0.12)', label: 'Header' },
  parties: { border: '#7c3aed', bg: 'rgba(124, 58, 237, 0.11)', label: 'Parties' },
  metadata: { border: '#0891b2', bg: 'rgba(8, 145, 178, 0.11)', label: 'Metadata' },
  table: { border: '#059669', bg: 'rgba(5, 150, 105, 0.10)', label: 'Table' },
  totals: { border: '#d97706', bg: 'rgba(217, 119, 6, 0.12)', label: 'Totals' },
  notes_footer: { border: '#64748b', bg: 'rgba(100, 116, 139, 0.10)', label: 'Notes / Footer' },
  unknown: { border: '#94a3b8', bg: 'rgba(148, 163, 184, 0.08)', label: 'Other' },
};

function formatConfidence(val) {
  if (typeof val !== 'number' || Number.isNaN(val)) return '—';
  return `${Math.round(val * 100)}%`;
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)} ms`;
}

function getOcrStatusTone(status) {
  if (status === 'completed') return 'success';
  if (status === 'needs_review') return 'warning';
  if (status === 'failed') return 'danger';
  return 'pending';
}

export function OcrResultsPanel({ docId, mimeType = '', processingStatus = '', ocr = null, loading = false }) {
  const [activeTab, setActiveTab] = useState('preview');
  const [selectedPageNum, setSelectedPageNum] = useState(1);
  const [showLines, setShowLines] = useState(true);
  const [showRegions, setShowRegions] = useState(true);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [previewError, setPreviewError] = useState('');

  const isRasterImage = mimeType === 'image/png' || mimeType === 'image/jpeg';
  const pages = Array.isArray(ocr?.pages) ? ocr.pages : [];
  const tables = Array.isArray(ocr?.tables) ? ocr.tables : [];
  const kvPairs = Array.isArray(ocr?.keyValuePairs) ? ocr.keyValuePairs : [];
  const securityFlags = Array.isArray(ocr?.securityFlags) ? ocr.securityFlags : [];
  const reviewReasons = Array.isArray(ocr?.reviewReasons) ? ocr.reviewReasons : [];
  const engineNames = useMemo(() => Object.keys(ocr?.engineSummary || {}), [ocr?.engineSummary]);

  const currentPage = useMemo(() => {
    if (pages.length === 0) return null;
    return pages.find((p) => p.page === selectedPageNum) || pages[0];
  }, [pages, selectedPageNum]);

  useEffect(() => {
    setSelectedPageNum(1);
    setActiveTab('preview');
  }, [docId]);

  useEffect(() => {
    if (!docId || !isRasterImage) {
      setPreviewUrl(null);
      setPreviewError('');
      return undefined;
    }

    let cancelled = false;
    let objectUrl = null;
    setPreviewError('');
    documentsApi
      .fetchPreviewBlob(docId)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl(objectUrl);
      })
      .catch((err) => {
        if (!cancelled) setPreviewError(err?.message || 'Could not load image preview.');
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [docId, isRasterImage]);

  if (loading) {
    return (
      <Card className="p-6 flex items-center justify-center gap-2 text-sm" style={{ color: 'var(--text-muted)' }}>
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading OCR &amp; layout extraction results...
      </Card>
    );
  }

  if (!ocr || ocr.status === 'none') {
    const inFlight = processingStatus === 'queued' || processingStatus === 'processing';
    return (
      <Card className="p-5 flex items-start gap-3" style={{ background: 'var(--bg-subtle)' }}>
        {inFlight ? (
          <Loader2 className="h-5 w-5 animate-spin shrink-0 mt-0.5" style={{ color: 'var(--brand)' }} aria-hidden="true" />
        ) : (
          <FileText className="h-5 w-5 shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
        )}
        <div className="space-y-1 text-sm">
          <p className="font-medium m-0" style={{ color: 'var(--text-primary)' }}>
            {inFlight
              ? 'OCR & layout extraction is running in the background...'
              : 'No automated OCR output recorded for this document.'}
          </p>
          <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
            {inFlight
              ? 'This list updates automatically via live SSE when the Python AI worker finishes.'
              : 'You can enter or verify fields manually in the Review Form tab.'}
          </p>
        </div>
      </Card>
    );
  }

  if (ocr.status === 'unavailable' || ocr.status === 'failed') {
    return (
      <div
        className="rounded-xl border p-4 flex items-start gap-3"
        style={{
          borderColor: ocr.status === 'failed' ? 'var(--danger-border)' : 'var(--warning-border)',
          background: ocr.status === 'failed' ? 'var(--danger-bg)' : 'var(--warning-bg)',
          color: ocr.status === 'failed' ? 'var(--danger-text)' : 'var(--warning-text)',
        }}
        role="alert"
      >
        <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1 text-sm">
          <p className="font-semibold m-0">
            {ocr.status === 'unavailable' ? 'Automated OCR Unavailable' : 'Automated OCR Failed'}
            {ocr.errorCode ? ` (${ocr.errorCode})` : ''}
          </p>
          <p className="text-xs m-0">
            {ocr.errorMessage || 'Manual document review and approval remain fully available.'}
          </p>
        </div>
      </div>
    );
  }

  const hasMaxSkew = pages.some((p) => Math.abs(p.skewAngleDeg || 0) > 0.1);
  const maxSkewPage = pages.reduce(
    (best, p) => (Math.abs(p.skewAngleDeg || 0) > Math.abs(best?.skewAngleDeg || 0) ? p : best),
    pages[0],
  );

  return (
    <div className="space-y-4">
      {/* Summary badges */}
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={getOcrStatusTone(ocr.status)}>
          OCR: {humanizeLabel(ocr.status)}
        </Badge>
        <Badge tone="info" showIcon={false}>
          Confidence: {formatConfidence(ocr.avgConfidence)}
        </Badge>
        <Badge tone="pending" showIcon={false}>
          {ocr.pageCount || pages.length} {ocr.pageCount === 1 ? 'page' : 'pages'}
        </Badge>
        <Badge tone="pending" showIcon={false}>
          {formatDuration(ocr.totalProcessingMs)}
        </Badge>
        {engineNames.map((name) => (
          <Badge key={name} tone="pending" showIcon={false}>
            {name} ({ocr.engineSummary[name]})
          </Badge>
        ))}
        {hasMaxSkew && maxSkewPage && (
          <Badge tone="warning" showIcon={false}>
            Skew corrected: {maxSkewPage.skewAngleDeg.toFixed(2)}°
          </Badge>
        )}
        {ocr.untrustedContent !== false && (
          <Badge tone="pending" showIcon={false}>
            Untrusted text
          </Badge>
        )}
      </div>

      {/* Security / Prompt-Injection Warning Banner (strictly plain text rendering) */}
      {securityFlags.length > 0 && (
        <div
          className="rounded-xl border p-3.5 space-y-2"
          style={{
            borderColor: 'var(--warning-border)',
            background: 'var(--warning-bg)',
            color: 'var(--warning-text)',
          }}
          role="alert"
        >
          <div className="flex items-center gap-2 font-semibold text-sm">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {securityFlags.length} Security {securityFlags.length === 1 ? 'Flag' : 'Flags'} Detected (Untrusted Document Text)
            </span>
          </div>
          <ul className="m-0 pl-5 space-y-1 text-xs">
            {securityFlags.map((flag, idx) => (
              <li key={`${flag.code}-${idx}`}>
                <strong>{humanizeLabel(flag.code)}</strong>
                {flag.page ? ` (Page ${flag.page})` : ''}: {flag.message}
                {flag.excerpt ? (
                  <span
                    className="block mt-0.5 font-mono text-[11px] rounded px-1.5 py-0.5 break-all"
                    style={{ background: 'rgba(0,0,0,0.06)' }}
                  >
                    Excerpt: {flag.excerpt}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {reviewReasons.length > 0 && securityFlags.length === 0 && (
        <Card className="p-3 text-xs" style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}>
          <strong>Review notes:</strong> {reviewReasons.join(' • ')}
        </Card>
      )}

      <Tabs
        ariaLabel="OCR inspection sections"
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'preview', label: 'Preview & Overlay' },
          { id: 'tables', label: 'Tables', count: tables.length },
          { id: 'kv', label: 'KV Pairs', count: kvPairs.length },
          { id: 'text', label: 'Raw Text' },
        ]}
      />

      {/* Tab 1: Visual Preview & Normalized Bounding-Box Overlay */}
      {activeTab === 'preview' && currentPage && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {pages.length > 1 &&
                pages.map((p) => (
                  <button
                    key={p.page}
                    type="button"
                    onClick={() => setSelectedPageNum(p.page)}
                    className="px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer"
                    style={{
                      background: p.page === currentPage.page ? 'var(--brand)' : 'var(--bg-surface)',
                      color: p.page === currentPage.page ? 'var(--brand-text)' : 'var(--text-secondary)',
                      borderColor: p.page === currentPage.page ? 'var(--brand)' : 'var(--border)',
                    }}
                  >
                    Page {p.page}
                  </button>
                ))}
            </div>
            <div className="flex items-center gap-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showRegions}
                  onChange={(e) => setShowRegions(e.target.checked)}
                />
                Layout regions ({currentPage.regions?.length || 0})
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showLines}
                  onChange={(e) => setShowLines(e.target.checked)}
                />
                OCR lines ({currentPage.lines?.length || 0})
              </label>
            </div>
          </div>

          <Card className="p-3 text-xs flex flex-wrap gap-x-4 gap-y-1" style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}>
            <span><strong>Method:</strong> {humanizeLabel(currentPage.method)}</span>
            <span><strong>Engine:</strong> {currentPage.engineUsed}</span>
            <span><strong>Confidence:</strong> {formatConfidence(currentPage.avgConfidence)}</span>
            <span><strong>Skew:</strong> {(currentPage.skewAngleDeg || 0).toFixed(2)}°</span>
            <span><strong>Time:</strong> {formatDuration(currentPage.processingMs)}</span>
            {currentPage.preprocessingApplied?.length > 0 && (
              <span><strong>Preprocess:</strong> {currentPage.preprocessingApplied.join(', ')}</span>
            )}
          </Card>

          {isRasterImage ? (
            <div className="rounded-xl border overflow-hidden p-2 flex flex-col items-center gap-1.5" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
              {Math.abs(currentPage.skewAngleDeg || 0) > 0.2 && (
                <p className="text-[11px] m-0" style={{ color: 'var(--text-muted)' }}>
                  Original uploaded scan shown; bounding boxes reflect deskewed coordinates ({currentPage.skewAngleDeg.toFixed(2)}°).
                </p>
              )}
              {previewError ? (
                <p className="text-xs py-6 m-0" style={{ color: 'var(--danger-text)' }}>{previewError}</p>
              ) : !previewUrl ? (
                <div className="flex items-center gap-2 py-8 text-xs" style={{ color: 'var(--text-muted)' }}>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Loading protected image preview...
                </div>
              ) : (
                <div className="relative inline-block max-w-full" data-testid="ocr-overlay-stage">
                  <img
                    src={previewUrl}
                    alt={`Uploaded document page ${currentPage.page}`}
                    className="block max-h-[520px] w-auto max-w-full rounded"
                  />
                  {showRegions &&
                    (currentPage.regions || []).map((reg) => {
                      const st = REGION_STYLES[reg.regionType] || REGION_STYLES.unknown;
                      return (
                        <div
                          key={reg.regionId}
                          title={`${st.label} (${formatConfidence(reg.confidence)})`}
                          style={{
                            position: 'absolute',
                            left: `${reg.bbox.normX0 * 100}%`,
                            top: `${reg.bbox.normY0 * 100}%`,
                            width: `${Math.max(0.2, (reg.bbox.normX1 - reg.bbox.normX0) * 100)}%`,
                            height: `${Math.max(0.2, (reg.bbox.normY1 - reg.bbox.normY0) * 100)}%`,
                            border: `2px dashed ${st.border}`,
                            background: st.bg,
                            pointerEvents: 'none',
                            boxSizing: 'border-box',
                          }}
                        />
                      );
                    })}
                  {showLines &&
                    (currentPage.lines || []).map((line) => (
                      <div
                        key={`line-${line.page}-${line.lineIndex}`}
                        title={`${line.text} (${formatConfidence(line.confidence)})`}
                        style={{
                          position: 'absolute',
                          left: `${line.bbox.normX0 * 100}%`,
                          top: `${line.bbox.normY0 * 100}%`,
                          width: `${Math.max(0.2, (line.bbox.normX1 - line.bbox.normX0) * 100)}%`,
                          height: `${Math.max(0.2, (line.bbox.normY1 - line.bbox.normY0) * 100)}%`,
                          border: '1px solid rgba(37, 99, 235, 0.72)',
                          background: 'rgba(37, 99, 235, 0.08)',
                          boxSizing: 'border-box',
                        }}
                      />
                    ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border p-3 flex flex-col items-center gap-2" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
                Layout geometry wireframe for page {currentPage.page} ({Math.round(currentPage.width)} × {Math.round(currentPage.height)}). Use Download to open the original PDF/spreadsheet.
              </p>
              <div
                className="relative w-full max-w-md border rounded shadow-xs overflow-hidden"
                data-testid="ocr-wireframe-stage"
                style={{
                  aspectRatio: `${currentPage.width} / ${currentPage.height}`,
                  maxHeight: '420px',
                  background: 'var(--bg-surface)',
                  borderColor: 'var(--border)',
                }}
              >
                {showRegions &&
                  (currentPage.regions || []).map((reg) => {
                    const st = REGION_STYLES[reg.regionType] || REGION_STYLES.unknown;
                    return (
                      <div
                        key={reg.regionId}
                        title={`${st.label} (${formatConfidence(reg.confidence)})`}
                        style={{
                          position: 'absolute',
                          left: `${reg.bbox.normX0 * 100}%`,
                          top: `${reg.bbox.normY0 * 100}%`,
                          width: `${Math.max(0.5, (reg.bbox.normX1 - reg.bbox.normX0) * 100)}%`,
                          height: `${Math.max(0.5, (reg.bbox.normY1 - reg.bbox.normY0) * 100)}%`,
                          border: `1.5px dashed ${st.border}`,
                          background: st.bg,
                          pointerEvents: 'none',
                          boxSizing: 'border-box',
                        }}
                      />
                    );
                  })}
                {showLines &&
                  (currentPage.lines || []).map((line) => (
                    <div
                      key={`wf-line-${line.page}-${line.lineIndex}`}
                      title={`${line.text} (${formatConfidence(line.confidence)})`}
                      style={{
                        position: 'absolute',
                        left: `${line.bbox.normX0 * 100}%`,
                        top: `${line.bbox.normY0 * 100}%`,
                        width: `${Math.max(0.5, (line.bbox.normX1 - line.bbox.normX0) * 100)}%`,
                        height: `${Math.max(0.4, (line.bbox.normY1 - line.bbox.normY0) * 100)}%`,
                        border: '1px solid rgba(37, 99, 235, 0.55)',
                        background: 'rgba(37, 99, 235, 0.12)',
                        boxSizing: 'border-box',
                      }}
                    />
                  ))}
              </div>
            </div>
          )}

          {/* Region legend */}
          <div className="flex flex-wrap gap-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {Object.entries(REGION_STYLES)
              .filter(([k]) => k !== 'unknown')
              .map(([key, st]) => (
                <span key={key} className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-xs"
                    style={{ border: `1.5px dashed ${st.border}`, background: st.bg }}
                  />
                  {st.label}
                </span>
              ))}
          </div>
        </div>
      )}

      {/* Tab 2: Extracted Tables */}
      {activeTab === 'tables' && (
        <div className="space-y-3">
          {tables.length === 0 ? (
            <Card className="p-5 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
              No structured tables were detected in this document.
            </Card>
          ) : (
            tables.map((tbl) => (
              <Card key={tbl.tableId} className="overflow-hidden">
                <div
                  className="px-3.5 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
                >
                  <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {tbl.sheetName ? `Sheet: ${tbl.sheetName}` : `Table ${tbl.tableId}`} (Page {tbl.page})
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {tbl.rows?.length || 0} row(s) • {humanizeLabel(tbl.extractionMethod)} • {formatConfidence(tbl.confidence)}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    {tbl.headers?.length > 0 && (
                      <thead>
                        <tr style={{ background: 'var(--bg-surface)', borderBottom: '1px solid var(--border-subtle)' }}>
                          {tbl.headers.map((h, i) => (
                            <th key={`h-${i}`} className="px-3 py-2 text-left font-semibold whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                              {h || `Col ${i + 1}`}
                            </th>
                          ))}
                        </tr>
                      </thead>
                    )}
                    <tbody>
                      {(tbl.rows || []).map((row, rIdx) => (
                        <tr key={`r-${rIdx}`} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          {row.map((cell, cIdx) => (
                            <td key={`c-${rIdx}-${cIdx}`} className="px-3 py-1.5 whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Tab 3: Key-Value Pairs */}
      {activeTab === 'kv' && (
        <Card className="overflow-hidden">
          {kvPairs.length === 0 ? (
            <p className="p-5 text-center text-sm m-0" style={{ color: 'var(--text-muted)' }}>
              No key-value pairs were detected.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border-subtle)' }}>
                    <th className="px-3 py-2 text-left font-semibold" style={{ color: 'var(--text-secondary)' }}>Key</th>
                    <th className="px-3 py-2 text-left font-semibold" style={{ color: 'var(--text-secondary)' }}>Value</th>
                    <th className="px-3 py-2 text-left font-semibold" style={{ color: 'var(--text-secondary)' }}>Region</th>
                    <th className="px-3 py-2 text-right font-semibold" style={{ color: 'var(--text-secondary)' }}>Page</th>
                    <th className="px-3 py-2 text-right font-semibold" style={{ color: 'var(--text-secondary)' }}>Conf.</th>
                  </tr>
                </thead>
                <tbody>
                  {kvPairs.map((kv, idx) => (
                    <tr key={`${kv.key}-${idx}`} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                      <td className="px-3 py-2 font-medium whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>{kv.key}</td>
                      <td className="px-3 py-2 font-mono-data break-words" style={{ color: 'var(--text-primary)' }}>{kv.value}</td>
                      <td className="px-3 py-2 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{humanizeLabel(kv.regionType)}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>{kv.page}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>{formatConfidence(kv.confidence)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Tab 4: Raw Text */}
      {activeTab === 'text' && (
        <pre
          className="rounded-xl border p-3.5 text-xs font-mono overflow-auto max-h-[420px] whitespace-pre-wrap break-words m-0"
          style={{
            borderColor: 'var(--border-subtle)',
            background: 'var(--bg-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          {ocr.rawText || '(Empty text output)'}
        </pre>
      )}

      <p className="text-[11px] m-0" style={{ color: 'var(--text-muted)' }}>
        Extracted text, bounding boxes, tables, and key-value pairs feed directly into Chunk 2 auto-fill on the Review &amp; Approve Form tab. Always verify highlighted fields before approving.
      </p>
    </div>
  );
}
