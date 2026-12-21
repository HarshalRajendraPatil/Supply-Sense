import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Reusable async data-fetching hook with loading, error, stale-request guard, and manual reload support.
 * @template T
 * @param {() => Promise<T>} loader
 * @param {Array<unknown>} [deps=[]]
 */
export function useAsyncResource(loader, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const seqRef = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError('');
    try {
      const result = await loader();
      if (seq !== seqRef.current) return null;
      setData(result);
      return result;
    } catch (err) {
      if (seq !== seqRef.current) return null;
      setError(err.message || 'Failed to load data');
      return null;
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    reload();
    return () => {
      seqRef.current += 1;
    };
  }, [reload]);

  return { data, setData, loading, error, reload };
}
