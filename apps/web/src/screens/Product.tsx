// One product with all its batches, oldest first. "Brug én" takes from the oldest: with more than
// one batch the app first says which one to take (its date, large, and its photo), so the oldest
// really is used. "Kassér én" always asks which: you throw out a particular one.
import { useCallback, useEffect, useState } from 'react';
import { countdown, expiredNote, formatDate, groupByProduct, KEEPING_LABELS, keepingLevel, keepingText, LOCATION_LABELS, passedNote, spokenFor, toCheck, useFirst, type Item, type Product, type Settings } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { useCapture } from '../capture.tsx';
import { BackLink, ErrorBox, toneOf } from '../components.tsx';
import { useRefresh } from '../refresh.ts';
import { href } from '../router.ts';
import { useToast } from '../toast.tsx';

type Sheet = null | 'use' | 'pick' | 'discard';

const stampOf = (b: Item) => (b.expiry_date ? formatDate(b.expiry_date, b.date_precision, 'stamp') : 'Ingen dato');
const dateOf = (b: Item) => (b.expiry_date ? formatDate(b.expiry_date, b.date_precision) : 'ingen dato');
const datePhoto = (b: Item) => b.photos.find((p) => p.kind === 'date');

/** The verdict on a batch past its best before: how long it usually keeps, and what would show that it has gone off. */
function Verdict({ batch, today }: { batch: Item; today: string }) {
  const level = keepingLevel(batch, today);
  const k = batch.keeping;
  if (!level || !k) return null;
  const signs = [['Se', k.look], ['Lugt', k.smell], ['Smag', k.taste]].filter(([, sign]) => sign);
  return (
    <section className="verdict">
      <h2 className={level === 'good' ? 'tone-ok' : 'tone-warn'}>{KEEPING_LABELS[level]}</h2>
      <p>
        {keepingText(level, k)} {k.why}
      </p>
      <h3>Smid den ud, hvis du finder</h3>
      <dl>
        {signs.map(([sense, sign]) => (
          <div key={sense}>
            <dt>{sense}</dt>
            <dd>{sign}</dd>
          </div>
        ))}
      </dl>
      <p className="hint">Vejledende AI-vurdering. Appen ved ikke, om den er åbnet, eller hvordan den er opbevaret.</p>
    </section>
  );
}

export function ProductScreen({ productKey }: { productKey: string }) {
  const toast = useToast();
  const capture = useCapture();
  const [product, setProduct] = useState<Product | null | undefined>(undefined);
  const [today, setToday] = useState('');
  const [settings, setSettings] = useState<Settings | undefined>();
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState<Sheet>(null);

  const load = useCallback(() => {
    Promise.all([api.items(), api.settings()]).then(
      ([r, s]) => {
        // Batches still being read or to be checked belong to the review queue, not here.
        const ready = r.items.filter((i) => !toCheck(i));
        setProduct(groupByProduct(ready).find((p) => p.key === productKey) ?? null);
        setToday(r.today);
        setSettings(s.settings);
        setError('');
      },
      (e: Error) => setError(e.message),
    );
  }, [productKey]);
  useEffect(load, [load, capture.version]);
  useRefresh(load);

  async function take(batch: Item, how: 'consume' | 'discard') {
    setSheet(null);
    const before = batch.quantity;
    try {
      if (how === 'consume') await api.consume(batch.id, 1);
      else await api.discard(batch.id, 1);
      load();
      const done = how === 'consume' ? 'brugt' : 'kasseret';
      toast(`${batch.name}: én ${done} (${stampOf(batch)})${before === 1 ? ' – partiet er tomt' : ''}`, async () => {
        await api.update(batch.id, { quantity: before, status: 'active' });
        load();
      });
    } catch (e) {
      toast((e as Error).message);
    }
  }

  if (error) return <ErrorBox error={error} retry={load} />;
  if (product === undefined) return <div className="splash" aria-busy="true" />;
  if (product === null) {
    return (
      <>
        <header className="top">
          <BackLink />
        </header>
        <div className="empty">
          <span className="big" aria-hidden="true">
            0
          </span>
          <p>Der er ikke flere af den på lager.</p>
          <a href={href.overview}>Til Overblik</a>
        </div>
      </>
    );
  }

  const oldest = product.batches[0]!;
  const front = product.batches.flatMap((b) => b.photos).find((p) => p.kind === 'front');
  const oldestDate = datePhoto(oldest);
  const c = countdown(oldest.expiry_date, today, oldest.date_type);
  const tone = toneOf(oldest, today, settings);
  const useByPassed = passedNote(spokenFor(product, today), today)?.tone === 'bad';
  const note = passedNote(oldest, today);
  const several = product.batches.length > 1;
  const first = useFirst(product);
  // Several batches with the oldest date: any of them will do.
  const firstCount = first.length > 1 ? first.reduce((n, b) => n + b.quantity, 0) : oldest.quantity;

  return (
    <>
      <header className="top">
        <BackLink />
        <h1>{product.name}</h1>
      </header>

      {(front || oldestDate) && (
        <div className="product-photos">
          {front && (
            <figure>
              <img src={`/photos/${front.id}`} alt={`Billede af ${product.name}`} />
            </figure>
          )}
          {oldestDate && (
            <figure>
              <img src={`/photos/${oldestDate.id}`} alt={`Datoen på det ældste parti: ${dateOf(oldest)}`} />
              <figcaption>Ældste parti</figcaption>
            </figure>
          )}
        </div>
      )}

      <div className="hero">
        <b className={`tone-${tone}`}>{c.value}</b>
        <p>
          <strong>{c.unit}</strong>
          {c.days !== null && (several ? ' til den ældste' : c.days >= 0 ? ' tilbage' : '')}
          <br />
          <span className="meta">
            {c.days !== null ? `${oldest.date_type === 'use_by' ? 'Sidste anvendelse' : 'Bedst før'} ${dateOf(oldest)} · ` : ''}
            {product.quantity} stk{product.unit_size ? ` · ${product.unit_size}` : ''}
          </span>
        </p>
      </div>
      {useByPassed && <p className="error-box">{expiredNote('use_by')}</p>}
      {keepingLevel(oldest, today) ? <Verdict batch={oldest} today={today} /> : note?.tone === 'warn' && <p className="closed-note">{note.text}</p>}

      <div className="product-actions">
        <button type="button" className="primary" onClick={() => (several ? setSheet('use') : take(oldest, 'consume'))}>
          {several ? 'Brug én – den ældste' : 'Brug én'}
        </button>
        <button type="button" className="danger" onClick={() => setSheet('discard')}>
          Kassér én
        </button>
        <button type="button" onClick={() => capture.start({ id: oldest.id, name: oldest.name })}>
          Tilføj én
        </button>
      </div>

      <div className="bleed">
        <h2 className="band band-plain">
          <span>Partier, ældste først</span>
          <span>{product.batches.length}</span>
        </h2>
        {product.batches.map((b) => {
          const photo = datePhoto(b);
          const passed = several ? passedNote(b, today) : null;
          return (
            <div className="batch" key={b.id}>
              <div className="stamp" aria-hidden="true">
                {photo ? <img src={`/photos/${photo.id}?size=thumb`} alt="" loading="lazy" /> : stampOf(b)}
              </div>
              <div className="row-text">
                <h3>{b.expiry_date ? `${b.date_type === 'use_by' ? 'Sidste anv.' : 'Bedst før'} ${dateOf(b)}` : 'Ingen dato'}</h3>
                <p className="meta">
                  {b.quantity} stk · {LOCATION_LABELS[b.location]}
                </p>
                {passed && <p className={`note tone-${passed.tone}`}>{passed.text}</p>}
                {first.includes(b) && <span className="first">Brug først</span>}
              </div>
              <a className="link button" href={href.item(b.id)}>
                Rediger
              </a>
            </div>
          );
        })}
      </div>

      {sheet && (
        <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && setSheet(null)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
            {sheet === 'use' && (
              <>
                <h2 id="sheet-title">Tag den ældste</h2>
                {oldestDate ? (
                  <img className="sheet-photo" src={`/photos/${oldestDate.id}`} alt={`Datoen: ${dateOf(oldest)}`} />
                ) : (
                  <div className="sheet-date" aria-hidden="true">
                    {stampOf(oldest)}
                  </div>
                )}
                <p>
                  Find den med datoen <strong>{stampOf(oldest)}</strong>. Den skal bruges først – der er{' '}
                  {firstCount === 1 ? 'én' : firstCount} af den.
                </p>
                <button type="button" className="primary" onClick={() => take(oldest, 'consume')}>
                  Brugt den med {stampOf(oldest)}
                </button>
                <div className="sheet-links">
                  <button type="button" className="link" onClick={() => setSheet('pick')}>
                    Jeg tog en anden
                  </button>
                  <button type="button" className="link" onClick={() => setSheet(null)}>
                    Annuller
                  </button>
                </div>
              </>
            )}
            {(sheet === 'pick' || sheet === 'discard') && (
              <>
                <h2 id="sheet-title">{sheet === 'pick' ? 'Hvilken tog du?' : 'Hvilken kasserer du?'}</h2>
                <p className="hint">Tryk på datoen, der står på den. Én ad gangen.</p>
                {product.batches.map((b) => (
                  <button type="button" key={b.id} className="pick" onClick={() => take(b, sheet === 'pick' ? 'consume' : 'discard')}>
                    <code>{stampOf(b)}</code>
                    <span>
                      {b.quantity} stk · {LOCATION_LABELS[b.location]}
                    </span>
                  </button>
                ))}
                <button type="button" className="link" onClick={() => setSheet(null)}>
                  Annuller
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
