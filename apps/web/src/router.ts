// Hash routes, so any path works offline and from the home screen: #/, #/lager, #/ny, #/vare/<id>
// (one batch), #/produkt/<key> (all batches of a product), #/indstillinger, #/tjek, #/beredskab,
// #/familie.
import { useEffect, useState } from 'react';

export type Route =
  | { name: 'overview' }
  | { name: 'inventory' }
  | { name: 'new' }
  | { name: 'item'; id: string }
  | { name: 'product'; key: string }
  | { name: 'settings' }
  | { name: 'review' }
  | { name: 'preparedness' }
  | { name: 'family' };

function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/';
  const item = /^\/vare\/([^/]+)$/.exec(path);
  if (item) return { name: 'item', id: decodeURIComponent(item[1]!) };
  const product = /^\/produkt\/([^/]+)$/.exec(path);
  if (product) return { name: 'product', key: decodeURIComponent(product[1]!) };
  if (path === '/lager') return { name: 'inventory' };
  if (path === '/ny') return { name: 'new' };
  if (path === '/indstillinger') return { name: 'settings' };
  if (path === '/tjek') return { name: 'review' };
  if (path === '/beredskab') return { name: 'preparedness' };
  if (path === '/familie') return { name: 'family' };
  return { name: 'overview' };
}

export const href = {
  overview: '#/',
  inventory: '#/lager',
  new: '#/ny',
  item: (id: string) => `#/vare/${encodeURIComponent(id)}`,
  product: (key: string) => `#/produkt/${encodeURIComponent(key)}`,
  settings: '#/indstillinger',
  review: '#/tjek',
  preparedness: '#/beredskab',
  family: '#/familie',
};

export const go = (to: string) => {
  location.hash = to;
};

/**
 * Whether going back stays in the app. The Navigation API counts only the app's own pages, so a tab
 * that showed another site first stays here; browsers without it only know the length of the history.
 */
export function canGoBack(w: { navigation?: { canGoBack: boolean }; history: { length: number } } = window as never): boolean {
  return w.navigation ? w.navigation.canGoBack : w.history.length > 1;
}

/** Back to where you were, or to the overview when the app was opened here. */
export function goBack(): void {
  if (canGoBack()) history.back();
  else go(href.overview);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseRoute(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
