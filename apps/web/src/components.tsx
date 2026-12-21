import { CATEGORY_LABELS, expiredNote, expiryState, relativeDate, type Item, type Settings } from '@shelfkeeper/shared/web';
import { api } from './api.ts';
import { href } from './router.ts';
import { useToast } from './toast.tsx';

const SHORT: Record<Item['category'], string> = {
  konserves: 'Ko',
  tørvarer: 'Tø',
  pasta_ris_korn: 'Pa',
  drikkevarer: 'Dr',
  vand: 'Va',
  frost: 'Fr',
  køl: 'Kø',
  snacks: 'Sn',
  baby: 'Ba',
  andet: 'An',
};

/** The thumbnail: the first photo, or the category's letters for a batch entered by hand. */
export function Thumb({ item }: { item: Item }) {
  const photo = item.photos[0];
  if (photo) return <img className="thumb" src={`/photos/${photo.id}?size=thumb`} alt="" loading="lazy" />;
  return (
    <div className={`thumb cat-${item.category}`} aria-hidden="true">
      {SHORT[item.category]}
    </div>
  );
}

export function dateLine(item: Item, today: string, settings?: Pick<Settings, 'use_by_soon_days' | 'best_before_soon_days'>) {
  if (item.date_type === 'none' || !item.expiry_date) return { text: 'Ingen dato', tone: 'muted' as const };
  const text = relativeDate(item.expiry_date, today, item.date_type);
  const state = settings ? expiryState(item, today, settings) : null;
  const tone = state === 'expired' ? (item.date_type === 'use_by' ? 'bad' : 'warn') : state === 'soon' ? 'warn' : 'muted';
  return { text: text[0]!.toUpperCase() + text.slice(1), tone };
}

interface CardProps {
  item: Item;
  today: string;
  settings?: Pick<Settings, 'use_by_soon_days' | 'best_before_soon_days'>;
  onChange: () => void;
}

export function ItemCard({ item, today, settings, onChange }: CardProps) {
  const toast = useToast();
  const { text, tone } = dateLine(item, today, settings);
  if (item.capture_status === 'reading') {
    return (
      <article className="card reading" aria-busy="true">
        <div className="card-main">
          <Thumb item={item} />
          <div className="card-text">
            <h3>Aflæser …</h3>
            <p className="meta">Produkt og dato bliver læst af billedet</p>
          </div>
        </div>
      </article>
    );
  }
  const expired = settings && expiryState(item, today, settings) === 'expired';

  async function consume() {
    const before = item.quantity;
    try {
      await api.consume(item.id, 1);
      onChange();
      toast(before === 1 ? `${item.name}: sidste brugt` : `${item.name}: én brugt`, async () => {
        await api.update(item.id, { quantity: before, status: 'active' });
        onChange();
      });
    } catch (e) {
      toast((e as Error).message);
    }
  }
  async function discard() {
    try {
      await api.discard(item.id);
      onChange();
      toast(`${item.name}: kasseret`, async () => {
        await api.update(item.id, { status: 'active' });
        onChange();
      });
    } catch (e) {
      toast((e as Error).message);
    }
  }

  return (
    <article className="card">
      <a className="card-main" href={href.item(item.id)}>
        <Thumb item={item} />
        <div className="card-text">
          <h3>{item.name}</h3>
          <p className="meta">
            {item.quantity} stk{item.unit_size ? ` · ${item.unit_size}` : ''} · {CATEGORY_LABELS[item.category]}
          </p>
          <p className={`date tone-${tone}`}>{text}</p>
          {item.needs_review && item.review_reason && <p className="review">{item.review_reason}</p>}
          {expired && <p className={`note tone-${item.date_type === 'use_by' ? 'bad' : 'warn'}`}>{expiredNote(item.date_type)}</p>}
        </div>
      </a>
      <div className="card-actions">
        <button type="button" onClick={consume}>
          Brugt én
        </button>
        <button type="button" onClick={discard}>
          Kasseret
        </button>
        <a className="button" href={href.item(item.id)}>
          Rediger
        </a>
      </div>
    </article>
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
