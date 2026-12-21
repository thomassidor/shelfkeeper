import { useCallback, useEffect, useState } from 'react';
import type { Overview as OverviewData, Settings } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { ErrorBox, ItemCard, SettingsLink } from '../components.tsx';
import { href } from '../router.ts';

export function Overview() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [settings, setSettings] = useState<Settings | undefined>();
  const [error, setError] = useState('');

  const load = useCallback(() => {
    Promise.all([api.overview(), api.settings()]).then(
      ([o, s]) => {
        setData(o);
        setSettings(s.settings);
        setError('');
      },
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(load, [load]);

  const total = data?.sections.reduce((n, s) => n + s.items.length, 0) ?? 0;

  return (
    <>
      <header className="top">
        <h1>Overblik</h1>
        <SettingsLink />
      </header>
      {error && <ErrorBox error={error} retry={load} />}
      {data && total === 0 && (
        <div className="empty">
          <p>Der er ingen varer endnu.</p>
          <a className="button primary" href={href.new}>
            Tilføj den første
          </a>
        </div>
      )}
      {data?.sections
        .filter((s) => s.items.length > 0)
        .map((section) => (
          <section key={section.key} className={`section section-${section.key}`}>
            <h2>
              {section.title} <span className="count">{section.items.length}</span>
            </h2>
            {section.items.map((item) => (
              <ItemCard key={item.id} item={item} today={data.today} settings={settings} onChange={load} />
            ))}
          </section>
        ))}
    </>
  );
}
