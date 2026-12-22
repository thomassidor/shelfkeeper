// Adding a batch by hand, and editing one ("Rediger" on a product's page): every field, and the
// actions on the whole batch.
import { useEffect, useState, type FormEvent } from 'react';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  DATE_TYPE_LABELS,
  DATE_TYPES,
  LOCATIONS,
  LOCATION_LABELS,
  PHOTO_KIND_LABELS,
  SUPPLY_GROUP_LABELS,
  SUPPLY_GROUPS,
  guessSupplyGroup,
  type DatePrecision,
  type DateType,
  type Item,
  type Settings,
} from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { useCapture } from '../capture.tsx';
import { DatePhoto, ErrorBox } from '../components.tsx';
import { go, href } from '../router.ts';
import { useToast } from '../toast.tsx';

interface Draft {
  name: string;
  brand: string;
  category: Item['category'];
  quantity: string;
  unit_size: string;
  location: Item['location'];
  /** '': not chosen, guessed from the category. */
  supply_group: Item['supply_group'] | '';
  date_type: DateType;
  precision: DatePrecision;
  day: string; // yyyy-mm-dd
  month: string; // yyyy-mm
  year: string; // yyyy
}

const empty = (s?: Settings): Draft => ({
  name: '',
  brand: '',
  category: 'konserves',
  quantity: '1',
  unit_size: '',
  location: s?.default_location ?? 'forrådskammer',
  supply_group: '',
  date_type: 'best_before',
  precision: 'day',
  day: '',
  month: '',
  year: '',
});

const fromItem = (i: Item): Draft => ({
  name: i.name,
  brand: i.brand ?? '',
  category: i.category,
  quantity: String(i.quantity),
  unit_size: i.unit_size ?? '',
  location: i.location,
  supply_group: i.supply_group ?? '',
  date_type: i.date_type,
  precision: i.date_precision ?? 'day',
  day: i.expiry_date ?? '',
  month: i.expiry_date?.slice(0, 7) ?? '',
  year: i.expiry_date?.slice(0, 4) ?? '',
});

/** The "not chosen" option says what the category gives. */
function autoGroupLabel(category: Item['category']): string {
  const g = guessSupplyGroup(category);
  return g ? `Efter kategori (${SUPPLY_GROUP_LABELS[g].toLocaleLowerCase('da')})` : 'Ikke valgt';
}

/** The date the draft describes, before the server normalises month and year to their last day. */
function draftDate(d: Draft): string | null {
  if (d.date_type === 'none') return null;
  if (d.precision === 'month') return d.month ? `${d.month}-01` : null;
  if (d.precision === 'year') return /^\d{4}$/.test(d.year) ? `${d.year}-01-01` : null;
  return d.day || null;
}

export function ItemForm({ id }: { id?: string }) {
  const toast = useToast();
  const capture = useCapture();
  const [item, setItem] = useState<Item | null>(null);
  const [draft, setDraft] = useState<Draft | null>(id ? null : empty());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id) {
      api.item(id).then(
        (r) => {
          setItem(r.item);
          setDraft(fromItem(r.item));
        },
        (e: Error) => setError(e.message),
      );
    } else {
      api.settings().then((r) => setDraft((d) => (d && !d.name ? { ...d, location: r.settings.default_location } : d)), () => {});
    }
  }, [id]);

  // Still being read: nothing to edit yet (the reading fills in every field), so wait for it here.
  const reading = item?.capture_status === 'reading';
  useEffect(() => {
    if (!id || !reading) return;
    const timer = window.setInterval(() => {
      api.item(id).then(
        (r) => {
          setItem(r.item);
          setDraft(fromItem(r.item));
        },
        () => {},
      );
    }, 2000);
    return () => window.clearInterval(timer);
  }, [id, reading]);

  if (!draft) return error ? <ErrorBox error={error} /> : <div className="splash" aria-busy="true" />;
  const closed = item && item.status !== 'active';
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft({ ...draft, [key]: value });

  /** Saves the form as it is; with `approve` ("Godkend") it is also right now, and leaves the queue. */
  async function save(approve: boolean) {
    if (!draft) return;
    if (!draft.name.trim()) {
      setError('Skriv et navn.');
      return;
    }
    const quantity = Number(draft.quantity);
    if (draft.quantity.trim() === '' || !Number.isInteger(quantity) || (quantity < 1 && !closed)) {
      setError('Antal skal være mindst 1. Er partiet tomt, så tryk "Brugt én" eller "Kassér hele partiet".');
      return;
    }
    const expiry = draftDate(draft);
    if (draft.date_type !== 'none' && !expiry) {
      setError('Vælg en dato, eller sæt datotypen til "Ingen dato".');
      return;
    }
    const body = {
      name: draft.name,
      brand: draft.brand || null,
      category: draft.category,
      quantity,
      unit_size: draft.unit_size || null,
      location: draft.location,
      supply_group: draft.supply_group || null,
      date_type: draft.date_type,
      expiry_date: expiry,
      date_precision: expiry ? draft.precision : null,
    };
    setBusy(true);
    setError('');
    try {
      if (item) {
        const r = await api.update(item.id, approve ? { ...body, needs_review: false } : body);
        setItem(r.item);
        setDraft(fromItem(r.item));
        toast(approve ? 'Godkendt' : 'Gemt');
      } else {
        await api.create(body);
        toast(`${body.name} er tilføjet`);
        setDraft({ ...empty(), location: draft.location, category: draft.category });
        go(href.overview);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function act(what: 'duplicate' | 'discard' | 'consume') {
    if (!item) return;
    try {
      if (what === 'duplicate') {
        const r = await api.duplicate(item.id);
        toast('Partiet er kopieret');
        go(href.item(r.item.id));
      } else if (what === 'consume') {
        const r = await api.consume(item.id, 1);
        setItem(r.item);
        setDraft(fromItem(r.item));
        toast(r.item.status === 'consumed' ? 'Sidste er brugt' : 'Én er brugt');
      } else {
        await api.discard(item.id);
        toast(`${item.name}: partiet er kasseret`);
        go(href.overview);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <header className="top">
        <a
          className="back"
          href={href.overview}
          aria-label="Tilbage"
          onClick={(e) => {
            if (history.length > 1) {
              e.preventDefault();
              history.back();
            }
          }}
        >
          ‹
        </a>
        <h1>{item ? item.name : 'Ny vare'}</h1>
      </header>

      {/* to be checked, the photos are by the date (DatePhoto) */}
      {item && item.photos.length > 0 && !item.needs_review && (
        <div className="detail-photos">
          {item.photos.map((p) => (
            <img key={p.id} src={`/photos/${p.id}`} alt={PHOTO_KIND_LABELS[p.kind]} loading="lazy" />
          ))}
        </div>
      )}
      {reading && <p className="closed-note">Aflæser billedet … Du kan rette felterne, når det er læst.</p>}
      {item?.needs_review && (
        <div className="review-banner">
          <p>{item.review_reason ?? 'Varen skal tjekkes.'}</p>
          <button type="button" className="primary" disabled={busy} onClick={() => save(true)}>
            Godkend
          </button>
        </div>
      )}
      {closed && <p className="closed-note">Partiet er {item.status === 'consumed' ? 'brugt' : 'kasseret'}.</p>}

      {!reading && <form className="item-form" noValidate onSubmit={(e: FormEvent) => (e.preventDefault(), save(false))}>
        <label>
          Navn
          <input value={draft.name} onChange={(e) => set('name', e.target.value)} required maxLength={120} placeholder="fx Hakkede tomater" />
        </label>
        <div className="row">
          <label>
            Mærke
            <input value={draft.brand} onChange={(e) => set('brand', e.target.value)} maxLength={120} />
          </label>
          <label>
            Størrelse
            <input value={draft.unit_size} onChange={(e) => set('unit_size', e.target.value)} maxLength={40} placeholder="fx 400 g" />
          </label>
        </div>
        <div className="row">
          <label>
            Kategori
            <select value={draft.category} onChange={(e) => set('category', e.target.value as Draft['category'])}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Antal
            <input
              type="number"
              inputMode="numeric"
              min={closed ? 0 : 1}
              max={9999}
              value={draft.quantity}
              onChange={(e) => set('quantity', e.target.value)}
              required
            />
          </label>
        </div>
        <div className="row">
          <label>
            Placering
            <select value={draft.location} onChange={(e) => set('location', e.target.value as Draft['location'])}>
              {LOCATIONS.map((l) => (
                <option key={l} value={l}>
                  {LOCATION_LABELS[l]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Beredskab
            <select value={draft.supply_group ?? ''} onChange={(e) => set('supply_group', e.target.value as Draft['supply_group'])}>
              <option value="">{autoGroupLabel(draft.category)}</option>
              {SUPPLY_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {SUPPLY_GROUP_LABELS[g]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <fieldset>
          <legend>Dato</legend>
          {item?.needs_review && item.photos.length > 0 && <DatePhoto photos={item.photos} raw={item.date_raw} />}
          <div className="segmented" role="radiogroup" aria-label="Datotype">
            {DATE_TYPES.map((t) => (
              <button type="button" key={t} role="radio" aria-checked={draft.date_type === t} onClick={() => set('date_type', t)}>
                {DATE_TYPE_LABELS[t]}
              </button>
            ))}
          </div>
          {draft.date_type !== 'none' && (
            <>
              <div className="segmented small" role="radiogroup" aria-label="Hvor præcis er datoen">
                {(['day', 'month', 'year'] as const).map((p) => (
                  <button type="button" key={p} role="radio" aria-checked={draft.precision === p} onClick={() => set('precision', p)}>
                    {p === 'day' ? 'Dag' : p === 'month' ? 'Kun måned' : 'Kun år'}
                  </button>
                ))}
              </div>
              {draft.precision === 'day' && <input type="date" value={draft.day} onChange={(e) => set('day', e.target.value)} aria-label="Dato" />}
              {draft.precision === 'month' && (
                <input type="month" value={draft.month} onChange={(e) => set('month', e.target.value)} aria-label="Måned" placeholder="åååå-mm" />
              )}
              {draft.precision === 'year' && (
                <input type="number" inputMode="numeric" min={2000} max={2100} value={draft.year} onChange={(e) => set('year', e.target.value)} aria-label="År" placeholder="åååå" />
              )}
              {draft.precision !== 'day' && <p className="hint">Gemmes som sidste dag i {draft.precision === 'month' ? 'måneden' : 'året'}.</p>}
            </>
          )}
          {item?.date_raw && !(item.needs_review && item.photos.length) && <p className="hint">Aflæst: “{item.date_raw}”</p>}
        </fieldset>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Gemmer …' : item ? 'Gem ændringer' : 'Tilføj vare'}
        </button>
      </form>}

      {item && !closed && (
        <div className="detail-actions">
          {!reading && <>
          <button type="button" onClick={() => act('consume')}>
            Brugt én
          </button>
          <button type="button" onClick={() => act('duplicate')}>
            Kopiér parti
          </button>
          <button type="button" className="span-all primary" onClick={() => capture.start({ id: item.id, name: item.name })}>
            Tilføj én mere (billede af datoen)
          </button>
          </>}
          <button type="button" className="danger" onClick={() => act('discard')}>
            Kassér hele partiet
          </button>
        </div>
      )}
    </>
  );
}
