// Reloads a screen (or sends the photos that wait) when the app comes back to the front or online: an app on the home screen stays
// open for days, and a tap on a notification only brings it forward.
import { useEffect } from 'react';

export function useRefresh(load: () => void): void {
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', load);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', load);
    };
  }, [load]);
}
