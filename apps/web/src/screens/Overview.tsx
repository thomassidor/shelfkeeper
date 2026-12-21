import { useCallback, useEffect, useState } from 'react';
import type { Overview as OverviewData, Settings } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { useCapture } from '../capture.tsx';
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
  const { version, start } = useCapture();
  useEffect(load, [load, version]);

  // While something is being read: ask again every 2 s, for at most 60 s after the last upload.
  const reading = data?.sections.some((s) => s.items.some((i) => i.capture_status === 'reading')) ?? false;
  useEffect(() => {
    if (!reading) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started > 60_000) window.clearInterval(timer);
      else load();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [reading, version, load]);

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
          <p>Der er ingen varer endnu. Tryk på + og tag et billede af en vare.</p>
          <button type="button" className="primary" onClick={() => start()}>
            Tag billede af den første
          </button>
          <a href={href.new}>Eller skriv den ind selv</a>
        </div>
      )}
      {data?.sections
        .filter((s) => s.items.length > 0)
        .map((section) => (
          <section key={section.key} className={`section section-${section.key}`}>
            <h2>
              {section.title} <span className="count">{section.items.length}</span>
              {section.key === 'review' && section.items.some((i) => i.needs_review) && (
                <a className="section-link" href={href.review}>
                  Gennemgå
                </a>
              )}
            </h2>
            {section.items.map((item) => (
              <ItemCard key={item.id} item={item} today={data.today} settings={settings} onChange={load} />
            ))}
          </section>
        ))}
      {data && total > 0 && (
        <p className="manual-add">
          <a href={href.new}>Tilføj en vare uden billede</a>
        </p>
      )}
    </>
  );
}
