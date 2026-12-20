import { useId } from 'react';

/**
 * Semantic, accessible, container-query responsive data table.
 * Converts to stacked labeled cards on narrow containers (< 640px).
 */
export function DataTable({ caption, columns, rows, rowKey = (r) => r.id, emptyMessage = 'No records found.' }) {
  const captionId = useId();

  return (
    <div
      tabIndex={0}
      role="region"
      aria-labelledby={captionId}
      className="ss-table-wrapper"
    >
      <table className="ss-table ss-table-responsive">
        <caption id={captionId} className="visually-hidden">
          {caption}
        </caption>
        <thead>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                style={col.align === 'right' ? { textAlign: 'end' } : undefined}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length}
                className="text-center py-8"
                style={{ color: 'var(--text-muted)' }}
              >
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((col, idx) => {
                  const content = col.render ? col.render(row) : row[col.key];
                  if (idx === 0) {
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
  );
}
