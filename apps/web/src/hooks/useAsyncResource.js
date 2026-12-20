import { useCallback, useEffect, useState } from 'react';

/**
 * Reusable async data-fetching hook with loading, error, and manual reload support.
 * @template T
 * @param {() => Promise<T>} loader
 * @param {Array<unknown>} [deps=[]]
 */
export function useAsyncResource(loader, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await loader();
      setData(result);
      return result;
    } catch (err) {
      setError(err.message || 'Failed to load data');
      return null;
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    reload();
  }, [reload]);

  return { data, setData, loading, error, reload };
}
