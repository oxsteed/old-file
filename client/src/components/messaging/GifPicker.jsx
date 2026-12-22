import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GIF_CATALOG, normalizeGiphyResult, searchGifCatalog } from './msgComposerUtils';

// Live Giphy search only when a deployment key is configured (I-6). Otherwise
// the curated local catalog satisfies empty search and query filtering (D-1477).
const GIPHY_SEARCH_URL = 'https://api.giphy.com/v1/gifs/search';
const GIPHY_API_KEY = String(import.meta.env.VITE_GIPHY_API_KEY || '').trim();

/**
 * Slice C (msg 24): GIF search and insert. Typing searches Giphy; an empty
 * query shows the curated catalog. Clicking a GIF inserts it as a pending
 * image attachment in the composer.
 */
export default function GifPicker({ onInsert, onClose }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(GIF_CATALOG);
  const [loading, setLoading] = useState(false);
  const [usedFallback, setUsedFallback] = useState(false);
  // D-2466: a GIF tile that fails to load leaves the grid with a named
  // note instead of rendering a broken image that inserts dead media.
  const [brokenIds, setBrokenIds] = useState(() => new Set());
  const requestIdRef = useRef(0);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      requestIdRef.current += 1;
      setResults(GIF_CATALOG);
      setUsedFallback(false);
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    const timer = setTimeout(async () => {
      if (!GIPHY_API_KEY) {
        if (requestId !== requestIdRef.current) return;
        setResults(searchGifCatalog(trimmed));
        setUsedFallback(true);
        setLoading(false);
        return;
      }
      try {
        const url = `${GIPHY_SEARCH_URL}?api_key=${encodeURIComponent(GIPHY_API_KEY)}&q=${encodeURIComponent(trimmed)}&limit=12&rating=g`;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Giphy search failed: ${response.status}`);
        const payload = await response.json();
        const gifs = (Array.isArray(payload?.data) ? payload.data : [])
          .map(normalizeGiphyResult)
          .filter(Boolean);
        if (requestId !== requestIdRef.current) return;
        if (gifs.length) {
          setResults(gifs);
          setUsedFallback(false);
        } else {
          setResults(searchGifCatalog(trimmed));
          setUsedFallback(true);
        }
      } catch {
        if (requestId !== requestIdRef.current) return;
        setResults(searchGifCatalog(trimmed));
        setUsedFallback(true);
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="msg-composer-popover" role="dialog" aria-label={t('msgComposer.gifPickerTitle')}>
      <div className="msg-composer-popover-head">
        <strong>{t('msgComposer.gifPickerTitle')}</strong>
        <button type="button" onClick={onClose} aria-label={t('common.close')} data-track="ui.7a9caa559b.1">
          ×
        </button>
      </div>
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('msgComposer.gifSearchPlaceholder')}
        aria-label={t('msgComposer.gifSearchPlaceholder')}
        autoFocus
      />
      {loading && <p className="msg-composer-popover-note">{t('msgComposer.gifSearching')}</p>}
      {!loading && usedFallback && query.trim() && (
        <p className="msg-composer-popover-note">{t('msgComposer.gifFallbackNote')}</p>
      )}
      {!loading && results.length === 0 && (
        <p className="msg-composer-popover-note">{t('msgComposer.gifNoResults')}</p>
      )}
      {brokenIds.size > 0 && (
        <p className="msg-composer-popover-note" role="status">{t('msgMedia.imageLoadFailed')}</p>
      )}
      <div className="msg-composer-gif-grid">
        {results.filter((gif) => !brokenIds.has(gif.id)).map((gif) => (
          <button
            key={gif.id}
            type="button"
            className="msg-composer-gif"
            onClick={() => onInsert(gif)}
            aria-label={gif.title}
            title={gif.title} data-track="ui.7a9caa559b.2"
          >
            <img
              src={gif.url}
              alt={gif.title}
              loading="lazy"
              onError={() => setBrokenIds((previous) => new Set(previous).add(gif.id))}
            />
          </button>
        ))}
      </div>
      <p className="msg-composer-popover-note">{t('msgComposer.gifPoweredBy')}</p>
    </div>
  );
}
