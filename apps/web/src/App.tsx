import { useEffect, useState } from 'react';
import { api, onUnauthorized, type User } from './api.ts';
import { useCapture } from './capture.tsx';
import { ReviewQueue } from './screens/ReviewQueue.tsx';
import { href, useRoute } from './router.ts';
import { Inventory } from './screens/Inventory.tsx';
import { ItemForm } from './screens/ItemForm.tsx';
import { ChoosePassword } from './screens/ChoosePassword.tsx';
import { Login } from './screens/Login.tsx';
import { Overview } from './screens/Overview.tsx';
import { SettingsScreen } from './screens/Settings.tsx';

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const route = useRoute();
  const capture = useCapture();

  useEffect(() => {
    onUnauthorized.current = () => setUser(null);
    api.me().then(
      (r) => setUser(r.user),
      () => setUser(null),
    );
  }, []);

  if (user === undefined) return <div className="splash" aria-busy="true" />;
  if (user === null) return <Login onLogin={setUser} />;
  if (user.mustSetPassword) return <ChoosePassword user={user} onDone={setUser} onCancel={() => setUser(null)} />;

  return (
    <>
      <main className="screen">
        {route.name === 'overview' && <Overview />}
        {route.name === 'inventory' && <Inventory />}
        {route.name === 'new' && <ItemForm key="new" />}
        {route.name === 'item' && <ItemForm key={route.id} id={route.id} />}
        {route.name === 'settings' && <SettingsScreen user={user} onLogout={() => setUser(null)} />}
        {route.name === 'review' && <ReviewQueue />}
      </main>
      <nav className="tabs" aria-label="Hovedmenu">
        <a href={href.overview} aria-current={route.name === 'overview' ? 'page' : undefined}>
          <TabIcon d="M4 13h6V4H4zm10 7h6V11h-6zM4 20h6v-4H4zm10-11h6V4h-6z" />
          Overblik
        </a>
        <button type="button" className="tab-add" aria-label="Tag billede af en vare" onClick={() => capture.start()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <a href={href.inventory} aria-current={route.name === 'inventory' ? 'page' : undefined}>
          <TabIcon d="M4 6h16M4 12h16M4 18h10" />
          Lager
        </a>
      </nav>
    </>
  );
}

function TabIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
