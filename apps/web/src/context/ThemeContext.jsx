import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const ThemeContext = createContext(null);
const STORAGE_KEY = 'color-scheme';

function getSystemScheme() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readStoredPreference() {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {}
  return 'system';
}

function syncMetaTag(pref) {
  if (typeof document === 'undefined') return;
  let meta = document.querySelector('meta[name="color-scheme"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.appendChild(meta);
  }
  meta.content = pref === 'system' ? 'light dark' : pref;
}

/**
 * Manages Light / Dark / System color scheme following Modern Web Guidance:
 * - Updates `<meta name="color-scheme">` which drives CSS `color-scheme` & `light-dark()`.
 * - Two-state quick toggle flips between opposite of currently rendered scheme and system default.
 * - Never retroactively strips a stored override when the OS changes to match it.
 */
export function ThemeProvider({ children }) {
  const [preference, setPreferenceState] = useState(readStoredPreference);
  const [systemScheme, setSystemScheme] = useState(getSystemScheme);

  const resolvedScheme = preference === 'system' ? systemScheme : preference;

  useEffect(() => {
    syncMetaTag(preference);
  }, [preference]);

  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e) => setSystemScheme(e.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY) {
        const next = e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'system';
        setPreferenceState(next);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setPreference = useCallback((nextPref) => {
    setPreferenceState(nextPref);
    try {
      if (nextPref === 'system') {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, nextPref);
      }
    } catch {}
  }, []);

  const toggleScheme = useCallback(() => {
    const currentSystem = getSystemScheme();
    const currentRendered = preference === 'system' ? currentSystem : preference;
    const target = currentRendered === 'dark' ? 'light' : 'dark';
    // Match system -> remove stored override rather than invisibly pinning it.
    if (target === currentSystem) {
      setPreference('system');
    } else {
      setPreference(target);
    }
  }, [preference, setPreference]);

  const value = useMemo(
    () => ({ preference, systemScheme, resolvedScheme, setPreference, toggleScheme }),
    [preference, systemScheme, resolvedScheme, setPreference, toggleScheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
