// Tjek-kø: one batch at a time: why, the date with its photo beside it to check against, the name
// and category, Godkend.
import { useCallback, useEffect, useState } from 'react';
import { CATEGORIES, CATEGORY_LABELS, DATE_TYPE_LABELS, DATE_TYPES, parseTypedDate, typedDate, type Item } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { BackLink, choices, DATE_MISSING, DateField, DatePhoto, ErrorBox, Options, Segmented } from '../components.tsx';
import { goBack, href } from '../router.ts';
import { useToast } from '../toast.tsx';

export function ReviewQueue() {
  const toast = useToast();
  const [queue, setQueue] = useState<Item[] | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<{ name: string; category: Item['category']; date_type: Item['date_type']; date: string }>();

  const load = useCallback(() => {
    api.items().then(
      (r) => setQueue(r.items.filter((i) => i.needs_review && i.capture_status !== 'reading')),
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(load, [load]);

  const item = queue?.[0];
  useEffect(() => {
    if (item) setDraft({ name: item.name, category: item.category, date_type: item.date_type, date: typedDate(item.expiry_date, item.date_precision) });
  }, [item?.id]);

  if (error) return <ErrorBox error={error} retry={load} />;
  // The empty queue first: after the last batch, the draft is still that batch's.
  if (!queue || !item || !draft) {
    if (queue && !item) {
      return (
        <>
          <header className="top">
            <h1>Tjek-kø</h1>
          </header>
          <div className="empty">
            <p>Der er ikke noget at tjekke.</p>
            <a className="button" href={href.overview}>
              Til overblikket
            </a>
          </div>
        </>
      );
    }
    return <div className="splash" aria-busy="true" />;
  }
  const current = item;

  /** On to the next one; after the last, back to where you were. */
  function done() {
    if (queue!.length > 1) setQueue(queue!.slice(1));
    else goBack();
  }

  async function approve() {
    const date = draft!.date_type === 'none' ? null : parseTypedDate(draft!.date);
    if (draft!.date_type !== 'none' && !date) {
      setError('');
      toast(DATE_MISSING);
      return;
    }
    try {
      await api.update(current.id, {
        name: draft!.name,
        category: draft!.category,
        date_type: draft!.date_type,
        ...date,
        needs_review: false,
      });
      toast(`${draft!.name} er godkendt`);
      done();
    } catch (e) {
      toast((e as Error).message);
    }
  }

  return (
    <>
      <header className="top">
        <BackLink />
        <h1>Tjek-kø</h1>
        <span className="queue-count">{queue.length} tilbage</span>
      </header>
      <p className="review-banner">{current.review_reason ?? 'Skal tjekkes'}</p>
      <form className="item-form" onSubmit={(e) => (e.preventDefault(), approve())}>
        <fieldset>
          <legend>Dato</legend>
          {current.photos.length > 0 ? <DatePhoto photos={current.photos} raw={current.date_raw} /> : <p className="hint">Ingen billeder.</p>}
          <Segmented aria-label="Datotype" options={choices(DATE_TYPES, DATE_TYPE_LABELS)} value={draft.date_type} onChange={(date_type) => setDraft({ ...draft, date_type })} />
          {draft.date_type !== 'none' && <DateField value={draft.date} onChange={(date) => setDraft({ ...draft, date })} />}
        </fieldset>
        <label>
          Navn
          <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required maxLength={120} />
        </label>
        <label>
          Kategori
          <select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as Item['category'] })}>
            <Options values={CATEGORIES} labels={CATEGORY_LABELS} />
          </select>
        </label>
        <button type="submit" className="primary">
          Godkend
        </button>
      </form>
      <div className="detail-actions">
        <button type="button" onClick={() => setQueue([...queue.slice(1), current])}>
          Spring over
        </button>
        <a className="button" href={href.item(current.id)}>
          Alle felter
        </a>
        <button
          type="button"
          className="danger"
          onClick={async () => {
            try {
              await api.discard(current.id);
              done();
            } catch (e) {
              toast((e as Error).message);
            }
          }}
        >
          Kasseret
        </button>
      </div>
    </>
  );
}
