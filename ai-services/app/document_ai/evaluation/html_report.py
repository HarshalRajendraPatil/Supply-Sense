"""Self-contained interactive HTML OCR & Layout Inspector (safe DOM rendering, zero XSS)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

_HTML_TEMPLATE = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <link rel="icon" href="data:," />
  <title>SupplySense OCR &amp; Layout Inspector (Phase C)</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: light-dark(#f8fafc, #0f172a);
      --surface: light-dark(#ffffff, #1e293b);
      --subtle: light-dark(#f1f5f9, #0b1220);
      --border: light-dark(#cbd5e1, #334155);
      --text: light-dark(#0f172a, #f1f5f9);
      --muted: light-dark(#475569, #94a3b8);
      --brand: light-dark(#0f4c81, #60a5fa);
      --ok: light-dark(#15803d, #4ade80);
      --warn: light-dark(#b45309, #fbbf24);
      --bad: light-dark(#b91c1c, #f87171);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg); color: var(--text); line-height: 1.45;
    }
    header {
      padding: 1rem 1.25rem; background: var(--surface); border-bottom: 1px solid var(--border);
      display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; justify-content: space-between;
    }
    header h1 { margin: 0; font-size: 1.15rem; }
    header p { margin: 0.15rem 0 0; font-size: 0.8rem; color: var(--muted); }
    .container { max-width: 1480px; margin: 0 auto; padding: 1rem; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0.75rem; margin-bottom: 1rem; }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 0.65rem; padding: 0.85rem 1rem;
    }
    .kpi-label { font-size: 0.75rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi-val { font-size: 1.45rem; font-weight: 700; margin-top: 0.2rem; }
    .controls { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; margin-bottom: 1rem; }
    select, input[type="search"], button {
      background: var(--surface); color: var(--text); border: 1px solid var(--border);
      border-radius: 0.45rem; padding: 0.45rem 0.65rem; font-size: 0.85rem;
    }
    button { cursor: pointer; }
    button.active { background: var(--brand); color: #ffffff; border-color: var(--brand); }
    .layout { display: grid; grid-template-columns: 360px 1fr; gap: 1rem; align-items: start; }
    @media (max-width: 980px) { .layout { grid-template-columns: 1fr; } }
    .doc-list { max-height: 76vh; overflow-y: auto; display: flex; flex-direction: column; gap: 0.45rem; }
    .doc-item {
      text-align: left; width: 100%; border: 1px solid var(--border); border-radius: 0.5rem;
      padding: 0.6rem 0.75rem; background: var(--surface); color: var(--text); cursor: pointer;
    }
    .doc-item:hover { border-color: var(--brand); }
    .doc-item.selected { border-color: var(--brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--brand) 30%, transparent); }
    .doc-title { font-weight: 600; font-size: 0.85rem; display: flex; justify-content: space-between; gap: 0.4rem; }
    .doc-meta { font-size: 0.74rem; color: var(--muted); margin-top: 0.2rem; }
    .badge {
      display: inline-block; font-size: 0.68rem; font-weight: 600; padding: 0.1rem 0.4rem;
      border-radius: 999px; border: 1px solid var(--border); background: var(--subtle); color: var(--text);
    }
    .badge-ok { color: var(--ok); border-color: var(--ok); }
    .badge-warn { color: var(--warn); border-color: var(--warn); }
    .badge-bad { color: var(--bad); border-color: var(--bad); }
    .toolbar { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; justify-content: space-between; margin-bottom: 0.75rem; }
    .canvas-stage {
      position: relative; display: inline-block; max-width: 100%; background: var(--subtle);
      border: 1px solid var(--border); border-radius: 0.5rem; overflow: hidden;
    }
    .canvas-stage img { display: block; max-width: 100%; height: auto; }
    .overlay-layer { position: absolute; inset: 0; pointer-events: none; }
    .bbox-token { position: absolute; border: 1.5px solid #2563eb; background: rgba(37, 99, 235, 0.08); }
    .bbox-region { position: absolute; border: 2px dashed; background: transparent; }
    .region-header { border-color: #0284c7; }
    .region-parties { border-color: #7c3aed; }
    .region-metadata { border-color: #0d9488; }
    .region-table { border-color: #16a34a; }
    .region-totals { border-color: #ea580c; }
    .region-notes_footer { border-color: #64748b; }
    .region-tag {
      position: absolute; top: -15px; left: 0; font-size: 0.62rem; font-weight: 700;
      padding: 0 0.25rem; border-radius: 2px; background: #0f172a; color: #f8fafc; white-space: nowrap;
    }
    .detail-tabs { display: flex; gap: 0.4rem; flex-wrap: wrap; margin: 0.85rem 0 0.65rem; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 0.78rem; }
    th, td { border: 1px solid var(--border); padding: 0.35rem 0.5rem; text-align: left; }
    th { background: var(--subtle); }
    pre {
      background: var(--subtle); border: 1px solid var(--border); border-radius: 0.45rem;
      padding: 0.75rem; font-size: 0.76rem; overflow-x: auto; white-space: pre-wrap; margin: 0;
    }
    .flag-box {
      border: 1px solid var(--warn); background: color-mix(in srgb, var(--warn) 12%, transparent);
      border-radius: 0.45rem; padding: 0.5rem 0.75rem; margin-bottom: 0.75rem; font-size: 0.8rem;
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>SupplySense OCR &amp; Layout Inspector</h1>
      <p id="subtitle">Phase C standalone evaluation report — untrusted document text rendered safely via DOM APIs.</p>
    </div>
    <button id="theme-toggle" type="button" aria-label="Toggle theme">Toggle Light / Dark</button>
  </header>

  <main class="container">
    <section id="kpis" class="kpis" aria-label="Aggregate OCR metrics"></section>

    <section class="controls" aria-label="Filters">
      <select id="tier-filter" aria-label="Filter by evaluation tier">
        <option value="all">All tiers</option>
        <option value="clean_digital">Clean digital PDF</option>
        <option value="hybrid_mixed">Hybrid digital+scan PDF</option>
        <option value="scan_mild">Scan (mild)</option>
        <option value="scan_heavy">Scan (heavy)</option>
        <option value="tabular">Tabular (CSV/XLSX)</option>
      </select>
      <select id="type-filter" aria-label="Filter by document type">
        <option value="all">All doc types</option>
        <option value="invoice">Invoice</option>
        <option value="purchase_order">Purchase Order</option>
        <option value="quotation">Quotation</option>
        <option value="delivery_receipt">Delivery Receipt</option>
      </select>
      <input id="search-input" type="search" placeholder="Search doc ID or filename..." aria-label="Search documents" />
      <span id="match-count" class="doc-meta"></span>
    </section>

    <div class="layout">
      <aside class="card">
        <div id="doc-list" class="doc-list" role="listbox" aria-label="Evaluated documents"></div>
      </aside>
      <section class="card" id="detail-panel" aria-live="polite"></section>
    </div>
  </main>

  <script id="report-data" type="application/json">__REPORT_JSON__</script>
  <script>
    (() => {
      const data = JSON.parse(document.getElementById('report-data').textContent);
      const state = {
        tier: 'all',
        docType: 'all',
        search: '',
        selectedId: data.documents[0]?.metrics?.doc_id || null,
        pageIndex: 0,
        showTokens: true,
        showRegions: true,
        tab: 'visual',
      };

      const el = (tag, attrs = {}, children = []) => {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
          if (k === 'className') node.className = v;
          else if (k === 'text') node.textContent = v;
          else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
          else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
          else node.setAttribute(k, String(v));
        }
        for (const child of children) {
          if (child) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
        }
        return node;
      };

      const pct = (v) => `${(Number(v || 0) * 100).toFixed(1)}%`;

      function renderHeader() {
        const s = data.summary;
        document.getElementById('subtitle').textContent =
          `Evaluated ${s.document_count} synthetic docs | Engine: ${s.engines.join(', ')} | Preprocessing: ${s.preprocessing_enabled ? 'ON' : 'OFF'}`;
        const kpiRoot = document.getElementById('kpis');
        kpiRoot.replaceChildren(
          ...[
            ['Documents', String(s.document_count)],
            ['Mean CER (no-space)', pct(s.mean_cer_no_space)],
            ['Mean CER (raw)', pct(s.mean_cer)],
            ['Mean Token F1', pct(s.mean_token_f1)],
            ['Critical Field Recall', pct(s.mean_critical_value_recall)],
            ['Table Row Recall', pct(s.mean_table_row_recall)],
            ['Table SKU Recall', pct(s.mean_table_sku_recall)],
            ['Median Latency', `${s.p50_ms.toFixed(0)} ms`],
          ].map(([label, val]) =>
            el('div', { className: 'card' }, [
              el('div', { className: 'kpi-label', text: label }),
              el('div', { className: 'kpi-val', text: val }),
            ])
          )
        );
      }

      function filteredDocs() {
        const q = state.search.trim().toLowerCase();
        return data.documents.filter((d) => {
          const m = d.metrics;
          if (state.tier !== 'all' && m.evaluation_tier !== state.tier) return false;
          if (state.docType !== 'all' && m.doc_type !== state.docType) return false;
          if (q && !(`${m.doc_id} ${m.file_name}`.toLowerCase().includes(q))) return false;
          return true;
        });
      }

      function renderList(docs) {
        document.getElementById('match-count').textContent = `${docs.length} / ${data.documents.length} shown`;
        const root = document.getElementById('doc-list');
        if (!docs.length) {
          root.replaceChildren(el('p', { className: 'doc-meta', text: 'No documents match active filters.' }));
          return;
        }
        if (!docs.some((d) => d.metrics.doc_id === state.selectedId)) {
          state.selectedId = docs[0].metrics.doc_id;
          state.pageIndex = 0;
        }
        root.replaceChildren(
          ...docs.map((doc) => {
            const m = doc.metrics;
            const tone = m.cer_no_space <= 0.06 ? 'badge-ok' : (m.cer_no_space <= 0.15 ? 'badge-warn' : 'badge-bad');
            return el('button', {
              type: 'button',
              role: 'option',
              'aria-selected': String(m.doc_id === state.selectedId),
              className: `doc-item${m.doc_id === state.selectedId ? ' selected' : ''}`,
              onClick: () => {
                state.selectedId = m.doc_id;
                state.pageIndex = 0;
                renderAll();
              },
            }, [
              el('div', { className: 'doc-title' }, [
                el('span', { text: `${m.doc_id} · ${m.doc_type}` }),
                el('span', { className: `badge ${tone}`, text: `Crit ${pct(m.critical_value_recall)}` }),
              ]),
              el('div', { className: 'doc-meta', text: `${m.evaluation_tier} · ${m.currency} · ${m.page_count_actual}p · CER(ns) ${pct(m.cer_no_space)}` }),
            ]);
          })
        );
      }

      function renderDetail(doc) {
        const root = document.getElementById('detail-panel');
        if (!doc) {
          root.replaceChildren(el('p', { className: 'doc-meta', text: 'Select a document to inspect.' }));
          return;
        }
        const m = doc.metrics;
        const page = doc.pages[state.pageIndex] || doc.pages[0];
        const header = el('div', { className: 'toolbar' }, [
          el('div', {}, [
            el('h2', { style: { margin: '0', fontSize: '1.05rem' }, text: `${m.doc_id}: ${m.file_name}` }),
            el('p', {
              className: 'doc-meta',
              text: `Layout: ${m.layout_variant} · Engine: ${page.engine_used} (${page.method}) · Skew applied: ${m.skew_applied_deg}° / detected: ${page.skew_angle_deg}° · Latency: ${m.processing_ms.toFixed(0)} ms`,
            }),
          ]),
          el('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap' } }, [
            el('span', { className: 'badge', text: `Critical ${pct(m.critical_value_recall)}` }),
            el('span', { className: 'badge', text: `CER(ns) ${pct(m.cer_no_space)}` }),
            el('span', { className: 'badge', text: `Rows ${m.table_rows_extracted}/${m.table_rows_expected}` }),
            el('span', { className: 'badge', text: `Conf ${pct(m.avg_confidence)}` }),
          ]),
        ]);

        const flags = doc.security_flags.map((f) =>
          el('div', { className: 'flag-box', role: 'alert' }, [
            el('strong', { text: `Security flag (${f.code}): ` }),
            el('span', { text: `${f.message} Excerpt: "${f.excerpt}"` }),
          ])
        );

        const pageControls = doc.pages.length > 1
          ? el('div', { style: { display: 'flex', gap: '0.35rem', alignItems: 'center' } }, [
              el('span', { className: 'doc-meta', text: 'Page:' }),
              ...doc.pages.map((p, idx) =>
                el('button', {
                  type: 'button',
                  className: idx === state.pageIndex ? 'active' : '',
                  text: p.sheet_name || `${p.page}`,
                  onClick: () => { state.pageIndex = idx; renderDetail(doc); },
                })
              ),
            ])
          : null;

        const overlayToggles = el('div', { style: { display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' } }, [
          pageControls,
          el('button', {
            type: 'button',
            id: 'toggle-tokens',
            className: state.showTokens ? 'active' : '',
            text: `Token boxes (${page.lines.length} lines)`,
            onClick: () => { state.showTokens = !state.showTokens; renderDetail(doc); },
          }),
          el('button', {
            type: 'button',
            id: 'toggle-regions',
            className: state.showRegions ? 'active' : '',
            text: `Layout regions (${page.regions.length})`,
            onClick: () => { state.showRegions = !state.showRegions; renderDetail(doc); },
          }),
        ]);

        const tabs = el('div', { className: 'detail-tabs', role: 'tablist' }, [
          ['visual', 'Visual Overlay'],
          ['tables', `Tables (${doc.tables.length})`],
          ['kv', `KV Pairs (${doc.key_value_pairs.length})`],
          ['text', 'Raw Text'],
        ].map(([id, label]) =>
          el('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': String(state.tab === id),
            className: state.tab === id ? 'active' : '',
            text: label,
            onClick: () => { state.tab = id; renderDetail(doc); },
          })
        ));

        let body;
        if (state.tab === 'visual') {
          if (page.preview_image) {
            const overlay = el('div', { className: 'overlay-layer' });
            if (state.showRegions) {
              for (const r of page.regions) {
                const b = r.bbox;
                overlay.appendChild(
                  el('div', {
                    className: `bbox-region region-${r.region_type}`,
                    style: {
                      left: `${b.norm_x0 * 100}%`,
                      top: `${b.norm_y0 * 100}%`,
                      width: `${Math.max(0.4, (b.norm_x1 - b.norm_x0) * 100)}%`,
                      height: `${Math.max(0.4, (b.norm_y1 - b.norm_y0) * 100)}%`,
                    },
                  }, [el('span', { className: 'region-tag', text: r.region_type })])
                );
              }
            }
            if (state.showTokens) {
              for (const line of page.lines) {
                const b = line.bbox;
                overlay.appendChild(
                  el('div', {
                    className: 'bbox-token',
                    title: `${line.text} (${pct(line.confidence)})`,
                    style: {
                      left: `${b.norm_x0 * 100}%`,
                      top: `${b.norm_y0 * 100}%`,
                      width: `${Math.max(0.3, (b.norm_x1 - b.norm_x0) * 100)}%`,
                      height: `${Math.max(0.3, (b.norm_y1 - b.norm_y0) * 100)}%`,
                    },
                  })
                );
              }
            }
            body = el('div', { className: 'canvas-stage' }, [
              el('img', { src: page.preview_image, alt: `Page ${page.page} preview for ${m.doc_id}` }),
              overlay,
            ]);
          } else {
            body = el('p', {
              className: 'doc-meta',
              text: 'Tabular document (CSV/XLSX) — open the Tables or Raw Text tab to inspect parsed cells.',
            });
          }
        } else if (state.tab === 'tables') {
          if (!doc.tables.length) {
            body = el('p', { className: 'doc-meta', text: 'No tables detected.' });
          } else {
            body = el('div', {}, doc.tables.map((t) =>
              el('div', { style: { marginBottom: '1rem' } }, [
                el('p', { className: 'doc-meta', text: `Table ${t.table_id} · Page ${t.page}${t.sheet_name ? ` (${t.sheet_name})` : ''} · Method: ${t.extraction_method}` }),
                el('div', { className: 'table-wrap' }, [
                  el('table', {}, [
                    el('thead', {}, [el('tr', {}, t.headers.map((h) => el('th', { text: h })))]),
                    el('tbody', {}, t.rows.map((r) => el('tr', {}, r.map((c) => el('td', { text: c }))))),
                  ]),
                ]),
              ])
            ));
          }
        } else if (state.tab === 'kv') {
          body = doc.key_value_pairs.length
            ? el('div', { className: 'table-wrap' }, [
                el('table', {}, [
                  el('thead', {}, [el('tr', {}, [el('th', { text: 'Page' }), el('th', { text: 'Region' }), el('th', { text: 'Key' }), el('th', { text: 'Value' }), el('th', { text: 'Conf' })])]),
                  el('tbody', {}, doc.key_value_pairs.map((kv) =>
                    el('tr', {}, [
                      el('td', { text: String(kv.page) }),
                      el('td', { text: kv.region_type }),
                      el('td', { text: kv.key }),
                      el('td', { text: kv.value }),
                      el('td', { text: pct(kv.confidence) }),
                    ])
                  )),
                ]),
              ])
            : el('p', { className: 'doc-meta', text: 'No key-value pairs extracted.' });
        } else {
          body = el('pre', { text: page.raw_text || '(empty)' });
        }

        root.replaceChildren(header, ...flags, overlayToggles, tabs, body);
      }

      function renderAll() {
        const docs = filteredDocs();
        renderList(docs);
        const selected = docs.find((d) => d.metrics.doc_id === state.selectedId) || null;
        renderDetail(selected);
      }

      document.getElementById('tier-filter').addEventListener('change', (e) => { state.tier = e.target.value; renderAll(); });
      document.getElementById('type-filter').addEventListener('change', (e) => { state.docType = e.target.value; renderAll(); });
      document.getElementById('search-input').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
      document.getElementById('theme-toggle').addEventListener('click', () => {
        const meta = document.querySelector('meta[name="color-scheme"]');
        const next = meta.content === 'dark' ? 'light' : 'dark';
        meta.content = next;
        document.documentElement.style.colorScheme = next;
      });

      renderHeader();
      renderAll();
    })();
  </script>
</body>
</html>
"""


def write_html_inspector(output_path: Path, report_payload: dict[str, Any]) -> Path:
    """Emit a self-contained HTML inspector safely escaping embedded JSON."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    # Prevent accidental </script> breakout from untrusted document text.
    safe_json = json.dumps(report_payload, ensure_ascii=False).replace("</", "<\\/")
    html = _HTML_TEMPLATE.replace("__REPORT_JSON__", safe_json)
    output_path.write_text(html, encoding="utf-8")
    return output_path
