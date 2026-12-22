import { useCallback, useEffect, useState } from 'react';
import { api, type ApiError, onUnauthorized, type User } from './api.ts';
import { useCapture } from './capture.tsx';
import { ErrorBox } from './components.tsx';
import { ReviewQueue } from './screens/ReviewQueue.tsx';
import { href, useRoute } from './router.ts';
import { Inventory } from './screens/Inventory.tsx';
import { ItemForm } from './screens/ItemForm.tsx';
import { ChoosePassword } from './screens/ChoosePassword.tsx';
import { Login } from './screens/Login.tsx';
import { Overview } from './screens/Overview.tsx';
import { ProductScreen } from './screens/Product.tsx';
import { SettingsScreen } from './screens/Settings.tsx';
import { FamilyScreen } from './screens/Family.tsx';
import { OfflineBanner } from './pwa.tsx';
import { Preparedness } from './screens/Preparedness.tsx';

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const route = useRoute();
  const capture = useCapture();

  // Only the server's "not signed in" leads to the sign-in page; when it doesn't answer, try again.
  const [unreachable, setUnreachable] = useState('');
  const load = useCallback(() => {
    setUnreachable('');
    api.me().then(
      (r) => setUser(r.user),
      (e: ApiError) => (e.status === 401 ? setUser(null) : setUnreachable(e.message)),
    );
  }, []);
  useEffect(() => {
    onUnauthorized.current = () => setUser(null);
    load();
  }, [load]);

  // Photos that waited for someone to sign in (or to choose a password) can go now.
  const ready = !!user && !user.mustSetPassword;
  const { flush } = capture;
  useEffect(() => {
    if (ready) flush();
  }, [ready, flush]);

  if (user === undefined && unreachable) {
    return (
      <main className="screen">
        <ErrorBox error={`Shelfkeeper kan ikke få fat i serveren. ${unreachable}`} retry={load} />
      </main>
    );
  }
  if (user === undefined) return <div className="splash" aria-busy="true" />;
  if (user === null) return <Login onLogin={setUser} />;
  if (user.mustSetPassword) return <ChoosePassword user={user} onDone={setUser} onCancel={() => setUser(null)} />;

  return (
    <>
      <main className="screen">
        <OfflineBanner />
        {route.name === 'overview' && <Overview admin={user.role === 'admin'} />}
        {route.name === 'inventory' && <Inventory />}
        {route.name === 'new' && <ItemForm key="new" />}
        {route.name === 'item' && <ItemForm key={route.id} id={route.id} />}
        {route.name === 'product' && <ProductScreen key={route.key} productKey={route.key} />}
        {route.name === 'settings' && <SettingsScreen user={user} onLogout={() => setUser(null)} />}
        {route.name === 'review' && <ReviewQueue />}
        {route.name === 'preparedness' && <Preparedness />}
        {route.name === 'family' && <FamilyScreen />}
      </main>
      <nav className="tabs" aria-label="Hovedmenu">
        <a href={href.overview} aria-current={route.name === 'overview' ? 'page' : undefined}>
          Overblik
        </a>
        <button type="button" className="tab-add" aria-label="Tag billede af en vare" onClick={() => capture.start()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <a href={href.inventory} aria-current={route.name === 'inventory' ? 'page' : undefined}>
          Lager
        </a>
      </nav>
    </>
  );
}

