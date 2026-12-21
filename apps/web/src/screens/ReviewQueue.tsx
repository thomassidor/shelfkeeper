// Tjek-kø: one batch at a time, the photo large, what was read, a quick fix of the date, Godkend.
import { useCallback, useEffect, useState } from 'react';
import { CATEGORIES, CATEGORY_LABELS, DATE_TYPE_LABELS, DATE_TYPES, PHOTO_KIND_LABELS, type Item } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { ErrorBox } from '../components.tsx';
import { href } from '../router.ts';
import { useToast } from '../toast.tsx';

export function ReviewQueue() {
  const toast = useToast();
  const [queue, setQueue] = useState<Item[] | null>(null);
  const [error, setError] = useState('');
  const [photo, setPhoto] = useState(0);
  const [draft, setDraft] = useState<{ name: string; category: Item['category']; date_type: Item['date_type']; expiry_date: string }>();

  const load = useCallback(() => {
    api.items().then(
      (r) => setQueue(r.items.filter((i) => i.needs_review && i.capture_status !== 'reading')),
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(load, [load]);

  const item = queue?.[0];
  useEffect(() => {
    setPhoto(0);
    if (item) setDraft({ name: item.name, category: item.category, date_type: item.date_type, expiry_date: item.expiry_date ?? '' });
  }, [item?.id]);

  if (error) return <ErrorBox error={error} retry={load} />;
  if (!queue || !draft) {
    if (queue && queue.length === 0) {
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
  const current = item!;

  async function approve() {
    if (draft!.date_type !== 'none' && !draft!.expiry_date) {
      setError('');
      toast('Vælg en dato, eller sæt datotypen til "Ingen dato"');
      return;
    }
    try {
      await api.update(current.id, {
        name: draft!.name,
        category: draft!.category,
        date_type: draft!.date_type,
        ...(draft!.date_type === 'none' ? {} : { expiry_date: draft!.expiry_date, ...(draft!.expiry_date !== current.expiry_date ? { date_precision: 'day' as const } : {}) }),
        needs_review: false,
      });
      toast(`${draft!.name} er godkendt`);
      setQueue(queue!.slice(1));
    } catch (e) {
      toast((e as Error).message);
    }
  }

  const photoId = current.photos[photo]?.id;

  return (
    <>
      <header className="top">
        <a className="back" href={href.overview} aria-label="Tilbage">
          ‹
        </a>
        <h1>Tjek-kø</h1>
        <span className="queue-count">{queue.length} tilbage</span>
      </header>
      {photoId ? (
        <figure className="review-photo">
          <img src={`/photos/${photoId}`} alt={`Billede af ${current.name}`} />
          {current.photos.length > 1 && (
            <div className="segmented small" role="tablist">
              {current.photos.map((p, i) => (
                <button type="button" key={p.id} role="tab" aria-checked={i === photo} onClick={() => setPhoto(i)}>
                  {PHOTO_KIND_LABELS[p.kind]}
                </button>
              ))}
            </div>
          )}
        </figure>
      ) : (
        <p className="hint">Ingen billeder.</p>
      )}
      <p className="review-banner">{current.review_reason ?? 'Skal tjekkes'}</p>
      {current.date_raw && <p className="hint">Aflæst: “{current.date_raw}”</p>}
      <form className="item-form" onSubmit={(e) => (e.preventDefault(), approve())}>
        <label>
          Navn
          <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required maxLength={120} />
        </label>
        <label>
          Kategori
          <select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as Item['category'] })}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <div className="segmented" role="radiogroup" aria-label="Datotype">
          {DATE_TYPES.map((t) => (
            <button type="button" key={t} role="radio" aria-checked={draft.date_type === t} onClick={() => setDraft({ ...draft, date_type: t })}>
              {DATE_TYPE_LABELS[t]}
            </button>
          ))}
        </div>
        {draft.date_type !== 'none' && (
          <input type="date" value={draft.expiry_date} onChange={(e) => setDraft({ ...draft, expiry_date: e.target.value })} aria-label="Dato" />
        )}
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
            await api.discard(current.id).catch(() => {});
            setQueue(queue.slice(1));
          }}
        >
          Kasseret
        </button>
      </div>
    </>
  );
}
