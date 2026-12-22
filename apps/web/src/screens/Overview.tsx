import { useCallback, useEffect, useState } from 'react';
import { monthOf, type Overview as OverviewData, type Product, type Settings } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { useCapture } from '../capture.tsx';
import { ErrorBox, Logo, ProductRow, SettingsLink, MonthStrip, monthName } from '../components.tsx';
import { href } from '../router.ts';
import { HttpsNotice, InstallCard } from '../pwa.tsx';
import { useRefresh } from '../refresh.ts';
import { ReadingCard } from './Reading.tsx';

export function Overview({ admin }: { admin: boolean }) {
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
  const [back, setBack] = useState(0);
  useRefresh(
    useCallback(() => {
      load();
      setBack((n) => n + 1);
    }, [load]),
  );

  // The preparedness coverage, for the way to the Beredskab page; not polled with the overview.
  const [coverage, setCoverage] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    api.preparedness().then(
      (r) => setCoverage(r.report.configured ? r.report.coverage : null),
      () => setCoverage(undefined),
    );
  }, [version, back]);

  // While something is being read: ask again every 2 s, and after a minute every 10 s until it is done.
  const reading = data?.sections.some((s) => s.products.some((p) => p.batches[0]!.capture_status === 'reading')) ?? false;
  useEffect(() => {
    if (!reading) return;
    const started = Date.now();
    let timer = 0;
    const next = () => {
      timer = window.setTimeout(() => {
        load();
        next();
      }, Date.now() - started > 60_000 ? 10_000 : 2000);
    };
    next();
    return () => window.clearTimeout(timer);
  }, [reading, version, load]);

  const total = data?.sections.reduce((n, s) => n + s.products.length, 0) ?? 0;
  // The month strip counts every batch with a date, those still to check too.
  const batches = data?.sections.flatMap((s) => s.products.flatMap((p) => p.batches)) ?? [];
  const [month, setMonth] = useState<string | null>(null);
  const onMonth = (p: Product) => !month || p.batches.some((b) => monthOf(b) === month);

  return (
    <>
      <header className="top">
        <Logo />
        <h1>Overblik</h1>
        <a className="prep-chip" href={href.preparedness}>
          Beredskab{coverage !== undefined && <b>{coverage === null ? '?' : `${Math.floor(coverage * 100)}%`}</b>}
        </a>
        <SettingsLink />
      </header>
      {error && <ErrorBox error={error} retry={load} />}
      <HttpsNotice />
      <InstallCard />
      {admin && <ReadingCard />}
      {data && <MonthStrip batches={batches} today={data.today} chosen={month} onChoose={setMonth} />}
      {month && (
        <p className="month-filter">
          <span>Udløber i {monthName(month)}</span>
          <button type="button" className="link" onClick={() => setMonth(null)}>
            Vis alle
          </button>
        </p>
      )}
      {data && total === 0 && (
        <div className="empty">
          <span className="big" aria-hidden="true">
            0
          </span>
          <p>Der er ingen varer endnu. Tryk på + og tag et billede af en vare.</p>
          <button type="button" className="primary" onClick={() => start()}>
            Tag billede af den første
          </button>
          <a href={href.new}>Eller skriv den ind selv</a>
        </div>
      )}
      {data && month && !data.sections.some((s) => s.products.some(onMonth)) && <p className="hint">Intet udløber den måned.</p>}
      <div className="bleed">
        {data?.sections
          .map((section) => ({ ...section, products: section.products.filter(onMonth) }))
          .filter((s) => s.products.length > 0)
          .map((section) => (
            <section key={section.key}>
              <h2 className={`band band-${section.key}`}>
                <span>{section.title}</span>
                {section.key === 'review' && section.products.some((p) => p.batches[0]!.needs_review) ? (
                  <a href={href.review}>Gennemgå · {section.products.length}</a>
                ) : (
                  <span>{section.products.length}</span>
                )}
              </h2>
              {section.products.map((product) => (
                <ProductRow key={product.key + product.batches[0]!.id} product={product} today={data.today} settings={settings} />
              ))}
            </section>
          ))}
      </div>
      {data && total > 0 && (
        <p className="manual-add">
          <a href={href.new}>Tilføj en vare uden billede</a>
        </p>
      )}
    </>
  );
}
