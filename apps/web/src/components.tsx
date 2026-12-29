import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CATEGORY_LABELS,
  countdown,
  keepingLevel,
  expiryState,
  formatDate,
  monthsAhead,
  parseTypedDate,
  passedNote,
  PHOTO_KIND_LABELS,
  spokenFor,
  toCheck,
  typedDate,
  type Item,
  type Product,
  type Thresholds,
} from '@shelfkeeper/shared/web';
import { canGoBack, href } from './router.ts';

export type Tone = 'muted' | 'warn' | 'bad';

/** A batch's colour: bad only near or past a use-by date; best before is never more than warn, and calm while it is probably still good. */
export function toneOf(batch: Item, today: string, settings?: Thresholds): Tone {
  if (!settings) return 'muted';
  const state = expiryState(batch, today, settings);
  if (state !== 'expired' && state !== 'soon') return 'muted';
  if (keepingLevel(batch, today) === 'good') return 'muted';
  return batch.date_type === 'use_by' ? 'bad' : 'warn';
}

function Countdown({ batch, today, settings }: { batch: Item; today: string; settings?: Thresholds }) {
  const c = countdown(batch.expiry_date, today, batch.date_type);
  return (
    <div className={`countdown tone-${toneOf(batch, today, settings)}${c.days === null ? ' none' : ''}`} aria-hidden="true">
      <b>{c.value}</b>
      <span>{c.unit}</span>
    </div>
  );
}

/** How a countdown reads aloud: "Hvide bønner, 24 dage". */
function spoken(batch: Item, today: string): string {
  const c = countdown(batch.expiry_date, today, batch.date_type);
  return c.days === null ? 'ingen dato' : `${c.value.replace('−', 'minus ')} ${c.unit}`;
}

/** A product's page; with only batches to check, which aren't there yet, the first of those. */
export const productHref = (p: Product) => (p.batches.every(toCheck) ? href.item(p.batches[0]!.id) : href.product(p.key));

/**
 * One product in a list: the countdown of its oldest batch, its name and what there is. No photo
 * and no buttons: the row is the way to the product. A batch to check goes to its own page.
 */
export function ProductRow({ product, today, settings }: { product: Product; today: string; settings?: Thresholds }) {
  const oldest = product.batches[0]!;
  if (oldest.capture_status === 'reading') {
    return (
      <a className="item-row reading" href={href.item(oldest.id)} aria-busy="true">
        <div className="countdown">
          <span className="spinner" aria-hidden="true" />
        </div>
        <div className="row-text">
          <h3>Aflæser …</h3>
          <p className="meta">Produkt og dato bliver læst af billedet</p>
        </div>
      </a>
    );
  }
  const batches = product.batches.length;
  const facts = [
    `${product.quantity} stk`,
    batches > 1 ? `${batches} partier` : product.unit_size,
    CATEGORY_LABELS[product.category],
  ].filter(Boolean);
  const note = passedNote(spokenFor(product, today), today);
  return (
    <a className="item-row" href={productHref(product)} aria-label={`${product.name}, ${spoken(oldest, today)}`}>
      <Countdown batch={oldest} today={today} settings={settings} />
      <div className="row-text">
        <h3>{product.name}</h3>
        <p className="meta">{facts.join(' · ')}</p>
        {oldest.needs_review && oldest.review_reason && <p className="review">{oldest.review_reason}</p>}
        {note && <p className={`note tone-${note.tone}`}>{note.text}</p>}
      </div>
    </a>
  );
}

const MONTH_SHORT = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const MONTH_NAMES = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];

export function monthName(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

/** This month and the next five, with how many batches run out in each; a month can be chosen to filter on. */
export function MonthStrip({ batches, today, chosen, onChoose }: { batches: Item[]; today: string; chosen: string | null; onChoose: (month: string | null) => void }) {
  return (
    <div className="months" role="group" aria-label="De næste seks måneder">
      {monthsAhead(batches, today).map(({ month, count }, i) => (
        <button
          type="button"
          key={month}
          className={`month${i === 0 ? ' now' : ''}${count === 0 ? ' zero' : ''}`}
          aria-pressed={chosen === month}
          aria-label={`${monthName(month)}, ${count === 0 ? 'intet' : count === 1 ? 'én vare' : `${count} varer`} udløber`}
          onClick={() => onChoose(chosen === month ? null : month)}
        >
          <span className="mn">{MONTH_SHORT[Number(month.slice(5, 7)) - 1]}</span>
          <span className="n">{count}</span>
        </button>
      ))}
    </div>
  );
}

export function ErrorBox({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div className="error-box" role="alert">
      <p>{error}</p>
      {retry && (
        <button type="button" onClick={retry}>
          Prøv igen
        </button>
      )}
    </div>
  );
}

/** What went wrong, inside a form. */
export function FormError({ error }: { error: string }) {
  if (!error) return null;
  return (
    <p className="form-error" role="alert">
      {error}
    </p>
  );
}

/** The options of a <select> over one of the enums, with its Danish labels. */
export function Options<T extends string>({ values, labels }: { values: readonly T[]; labels: Record<T, string> }) {
  return values.map((v) => (
    <option key={v} value={v}>
      {labels[v]}
    </option>
  ));
}

/** One choice of a few, side by side. */
export function Segmented<T extends string | number | boolean>({
  options,
  value,
  onChange,
  small,
  ...aria
}: {
  options: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  small?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  return (
    <div className={small ? 'segmented small' : 'segmented'} role="radiogroup" {...aria}>
      {options.map((o) => (
        <button type="button" key={String(o.value)} role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The choices for Segmented from one of the enums and its Danish labels. */
export const choices = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((value) => ({ value, label: labels[value] }));

/** − n +, for a small number; `less` and `more` say aloud what the buttons do. */
export function Stepper({ value, min, max, less, more, onChange }: { value: number; min: number; max: number; less: string; more: string; onChange: (n: number) => void }) {
  return (
    <div className="stepper">
      <button type="button" aria-label={less} disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={more} disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

/** The way to the settings, top right on the main screens. */
export function SettingsLink() {
  return (
    <a className="gear" href={href.settings} aria-label="Indstillinger">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
      </svg>
    </a>
  );
}

/** ‹ back: where you were, or `to` when the app was opened here. */
export function BackLink({ to = href.overview }: { to?: string }) {
  return (
    <a
      className="back"
      href={to}
      aria-label="Tilbage"
      onClick={(e) => {
        if (canGoBack()) {
          e.preventDefault();
          history.back();
        }
      }}
    >
      ‹
    </a>
  );
}

/** The app's mark (public/icon.svg), drawn inline so it is there offline too: on the main screens' headers. */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#2f5d3a" />
      <path d="M12 22h40M12 42h40" fill="none" stroke="#f6f5f1" strokeWidth="4" strokeLinecap="round" />
      <rect x="18" y="10" width="10" height="12" rx="2" fill="#f2c14e" />
      <rect x="32" y="13" width="8" height="9" rx="2" fill="#f6f5f1" />
      <rect x="20" y="30" width="8" height="12" rx="2" fill="#f6f5f1" />
      <rect x="32" y="28" width="12" height="14" rx="2" fill="#e0794f" />
    </svg>
  );
}

/**
 * The photo to check a read date against, right where the date is entered: the date photo first,
 * the others a tap away, and a tap on the photo shows it at full size to pan around (and pinch).
 */
export function DatePhoto({ photos, raw }: { photos: Item['photos']; raw: string | null }) {
  const start = Math.max(0, photos.findIndex((p) => p.kind === 'date'));
  const [shown, setShown] = useState(start);
  const [zoom, setZoom] = useState(false);
  const ids = photos.map((p) => p.id).join();
  useEffect(() => setShown(start), [ids]);
  const photo = photos[shown] ?? photos[0];
  if (!photo) return null;
  const src = `/photos/${photo.id}`;
  return (
    <figure className="date-photo">
      <button type="button" className="date-photo-open" aria-label={`Se billedet af ${PHOTO_KIND_LABELS[photo.kind].toLowerCase()} stort`} onClick={() => setZoom(true)}>
        <img src={src} alt="" />
      </button>
      <figcaption className="hint">
        {raw ? <>Aflæst: “{raw}”</> : 'Ingen dato aflæst'} · tryk på billedet for at se det stort
      </figcaption>
      {photos.length > 1 && (
        <Segmented small aria-label="Billede" options={photos.map((p, i) => ({ value: i, label: PHOTO_KIND_LABELS[p.kind] }))} value={shown} onChange={setShown} />
      )}
      {zoom && <PhotoZoom src={src} onClose={() => setZoom(false)} />}
    </figure>
  );
}

export const DATE_MISSING = 'Skriv en dato, fx 17.05.2027, eller sæt datotypen til "Ingen dato".';

/**
 * A date to type, or to pick in the phone's calendar. A month or a year is enough: how precise the
 * date is follows from what is written, and the line below says how it is understood.
 */
export function DateField({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const parsed = parseTypedDate(value);
  const end = { day: '', month: ': gemmes som sidste dag i måneden', year: ': gemmes som sidste dag i året' };
  return (
    <>
      <div className="date-field">
        <input
          inputMode="decimal"
          autoComplete="off"
          maxLength={30}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label="Dato"
          aria-describedby="date-hint"
          placeholder="dd.mm.åååå"
        />
        {/* The browser's own date field, invisible over the icon: on iOS only a tap on it opens the calendar. */}
        <span className="date-pick">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 6h16v14H4zM4 10.5h16M8 3v4M16 3v4" />
          </svg>
          <input
            type="date"
            aria-label="Vælg i kalender"
            value={parsed?.expiry_date ?? ''}
            onChange={(e) => e.target.value && onChange(typedDate(e.target.value, 'day'))}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker();
              } catch {
                // Older browsers open it themselves.
              }
            }}
          />
        </span>
      </div>
      <p className="hint" id="date-hint">
        {parsed
          ? formatDate(parsed.expiry_date, parsed.date_precision) + end[parsed.date_precision]
          : value.trim()
            ? 'Ikke en dato endnu. Skriv fx 17.05.2027.'
            : 'Står der kun måned og år, så skriv fx 05.2027.'}
      </p>
    </>
  );
}

/** A photo at its own size over everything, to pan around; starts in the middle. */
function PhotoZoom({ src, onClose }: { src: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const center = () => {
    const b = box.current;
    if (b) {
      b.scrollLeft = (b.scrollWidth - b.clientWidth) / 2;
      b.scrollTop = (b.scrollHeight - b.clientHeight) / 2;
    }
  };
  return (
    <div className="photo-zoom" role="dialog" aria-modal="true" aria-label="Billedet i fuld størrelse">
      <div className="photo-zoom-scroll" ref={box}>
        <img src={src} alt="" onLoad={center} />
      </div>
      <button type="button" className="photo-zoom-close" onClick={onClose}>
        Luk
      </button>
    </div>
  );
}
