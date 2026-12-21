// Hash routes, so any path works offline and from the home screen: #/, #/lager, #/ny, #/vare/<id>,
// #/indstillinger, #/tjek.
import { useEffect, useState } from 'react';

export type Route =
  | { name: 'overview' }
  | { name: 'inventory' }
  | { name: 'new' }
  | { name: 'item'; id: string }
  | { name: 'settings' }
  | { name: 'review' };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/';
  const item = /^\/vare\/([^/]+)$/.exec(path);
  if (item) return { name: 'item', id: decodeURIComponent(item[1]!) };
  if (path === '/lager') return { name: 'inventory' };
  if (path === '/ny') return { name: 'new' };
  if (path === '/indstillinger') return { name: 'settings' };
  if (path === '/tjek') return { name: 'review' };
  return { name: 'overview' };
}

export const href = {
  overview: '#/',
  inventory: '#/lager',
  new: '#/ny',
  item: (id: string) => `#/vare/${encodeURIComponent(id)}`,
  settings: '#/indstillinger',
  review: '#/tjek',
};

export const go = (to: string) => {
  location.hash = to;
};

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
