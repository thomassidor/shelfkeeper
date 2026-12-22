// Photographing a batch: "+" opens a guided camera (camera.tsx) with three steps, the item, its
// barcode and its date, the last two skippable. One product with several dates repeats the date
// step: each date becomes its own batch. Then "Gemt": how many of each and where they stand, and on
// to the next item. When you go on, the photos (shrunk to ~1600 px) are kept on the phone (queue.ts)
// until the server has them, so without a network they wait there; the reading happens on the server
// and the overview shows "Aflæser …" until it's done. The first time, a short intro says what's coming.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { LOCATION_LABELS, type Location, type PhotoKind } from '@shelfkeeper/shared/web';
import { api } from './api.ts';
import { Camera, type Shot } from './camera.tsx';
import { newId, queue, type Pending } from './queue.ts';
import { go, href } from './router.ts';
import { useToast } from './toast.tsx';

/** Dates of one product in one go, as the server takes them (MAX_DATES). */
const MAX_DATES = 10;
const INTRO_SEEN = 'shelfkeeper.capture-intro';

/** No network, or an answer that may pass (a server error, signed out): worth trying again later, unlike a refusal. */
class NoNetwork extends Error {
  /** The server answered with an error about this one: the others waiting may still get through. */
  readonly onlyThis: boolean;
  constructor(message: string, onlyThis = false) {
    super(message);
    this.onlyThis = onlyThis;
  }
}

interface Upload {
  id: string;
  front: Blob | null;
  barcode: Blob | null;
  dates: Blob[];
  quantities?: number[];
  location?: string;
  like?: string;
}

async function upload(u: Upload): Promise<string[]> {
  const form = new FormData();
  form.append('id', u.id);
  if (u.front) form.append('front', u.front, 'front.jpg');
  if (u.barcode) form.append('barcode', u.barcode, 'barcode.jpg');
  u.dates.forEach((d, i) => form.append('date', d, `date-${i + 1}.jpg`));
  if (u.quantities) form.append('quantities', u.quantities.join(','));
  if (u.location) form.append('location', u.location);
  if (u.like) form.append('like', u.like);
  let res: Response;
  try {
    res = await fetch('/api/captures', { method: 'POST', body: form, credentials: 'same-origin' });
  } catch {
    throw new NoNetwork('Ingen forbindelse');
  }
  const body = await res.json().catch(() => null);
  // a proxy without the server behind it, or a server error that may pass: try again later
  if (res.status >= 500 || res.status === 408 || res.status === 429) throw new NoNetwork(body?.error?.message ?? 'Serveren svarer ikke', res.status === 500);
  // signed out meanwhile, or a password still to choose: keep it until someone is signed in
  if (res.status === 401 || body?.error?.code === 'must_set_password') throw new NoNetwork('Ikke logget ind');
  if (!res.ok) throw new Error(body?.error?.message ?? `Fejl ${res.status}`);
  return (body.itemIds as string[] | undefined) ?? [body.itemId as string];
}

const fromQueue = (p: Pending): Upload => ({
  id: p.id,
  front: p.front,
  barcode: p.barcode ?? null,
  dates: p.dates ?? (p.date ? [p.date] : []),
  quantities: p.quantities,
  location: p.location,
  like: p.like,
});

interface CaptureApi {
  /** Opens the camera. With `like`, only a photo of the date is taken (same product as that batch). */
  start: (like?: Like) => void;
  /** Changes when an upload finishes, so screens can reload. */
  version: number;
  /** Captures waiting for a network. */
  pending: number;
  /** Sends what is waiting. */
  flush: () => void;
}
const Ctx = createContext<CaptureApi>({ start: () => {}, version: 0, pending: 0, flush: () => {} });
export const useCapture = () => useContext(Ctx);

type Like = { id: string; name: string };

/** The photos of one product so far, and how many of each date. */
interface Draft {
  front: Shot | null;
  barcode: Shot | null;
  dates: { shot: Shot; quantity: number }[];
  /** How many, when there is no date photo. */
  quantity: number;
  /** The person set a count: it wins over a multipack on the photo. */
  counted: boolean;
}
const emptyDraft = (): Draft => ({ front: null, barcode: null, dates: [], quantity: 1, counted: false });

type Flow =
  | { kind: 'idle' }
  | { kind: 'intro' }
  | { kind: 'camera'; step: PhotoKind; draft: Draft; like?: Like }
  | { kind: 'saved'; draft: Draft; location: Location };

const STEPS: PhotoKind[] = ['front', 'barcode', 'date'];
const PLACES: Location[] = ['forrådskammer', 'køleskab', 'fryser'];

function shotOf(kind: PhotoKind, blob: Blob): Shot {
  return { kind, blob, url: URL.createObjectURL(blob) };
}
function forget(d: Draft) {
  for (const s of [d.front, d.barcode, ...d.dates.map((x) => x.shot)]) if (s) URL.revokeObjectURL(s.url);
}

export function CaptureProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [flow, setFlow] = useState<Flow>({ kind: 'idle' });
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(0);
  const flushing = useRef(false);
  /** Being sent right now by `send`: kept in the queue, but not waiting. */
  const sending = useRef(new Set<string>());
  /** Products saved since "+" was tapped: "Vare 3 i træk". */
  const run = useRef(0);
  const defaultPlace = useRef<Location>('forrådskammer');

  const countWaiting = useCallback(async () => setPending((await queue.all()).filter((p) => !sending.current.has(p.id)).length), []);

  /** Sends what is waiting, oldest first; stops when there is no way through, not at one the server can't take. */
  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      const waiting = await queue.all();
      let sent = 0;
      for (const p of waiting) {
        if (sending.current.has(p.id)) continue;
        try {
          await upload(fromQueue(p));
          await queue.remove(p.id);
          sent++;
        } catch (e) {
          if (e instanceof NoNetwork) {
            if (e.onlyThis) continue;
            break;
          }
          // refused for good (e.g. the batch it was "one more" of is gone): drop it, say so
          await queue.remove(p.id);
          toast(`Et ventende billede blev afvist: ${(e as Error).message}`);
        }
      }
      await countWaiting();
      if (sent) {
        toast(sent === 1 ? 'Den ventende vare er sendt' : `${sent} ventende varer er sendt`);
        setVersion((v) => v + 1);
      }
    } catch {
      /* no IndexedDB (private mode): nothing can wait */
    } finally {
      flushing.current = false;
    }
  }, [toast, countWaiting]);

  useEffect(() => {
    flush();
    const onVisible = () => document.visibilityState === 'visible' && flush();
    window.addEventListener('online', flush);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', flush);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [flush]);

  /**
   * Sends one product's photos. They are kept on the phone first and removed when the server has them:
   * iOS may close the app halfway, and then they are sent next time. Doesn't block.
   */
  const send = useCallback(
    async (photos: Omit<Upload, 'id'>, then?: () => void) => {
      const u: Upload = { ...photos, id: newId() };
      sending.current.add(u.id);
      const kept = await queue.add(u).then(
        () => true,
        () => false, // no IndexedDB (private mode), or no room
      );
      const forgetKept = () => (kept ? queue.remove(u.id).catch(() => {}) : undefined);
      try {
        await upload(u);
        await forgetKept();
        setVersion((v) => v + 1);
        then?.();
      } catch (e) {
        if (!(e instanceof NoNetwork)) {
          await forgetKept();
          toast((e as Error).message);
        } else if (!kept) toast('Ingen forbindelse, og billederne kunne ikke gemmes på telefonen.');
        else toast(e.message === 'Ingen forbindelse' ? 'Ingen forbindelse: varen sendes, når der er net igen.' : `${e.message}. Varen sendes igen senere.`);
      } finally {
        sending.current.delete(u.id);
        countWaiting().catch(() => {});
      }
    },
    [toast, countWaiting],
  );

  const start = useCallback((like?: Like) => {
    api.settings().then(
      (r) => (defaultPlace.current = r.settings.default_location),
      () => {},
    );
    if (like) return setFlow({ kind: 'camera', step: 'date', draft: emptyDraft(), like });
    run.current = 0;
    let seen = false;
    try {
      seen = localStorage.getItem(INTRO_SEEN) === '1';
    } catch {
      /* no storage: show it */
    }
    setFlow(seen ? { kind: 'camera', step: 'front', draft: emptyDraft() } : { kind: 'intro' });
  }, []);

  /** Leaves "Gemt": the product is sent, and the camera opens for the next one, or it's done. */
  const current = useRef(flow);
  current.current = flow;
  const leaveSaved = useCallback(
    (next: boolean) => {
      const f = current.current;
      if (f.kind !== 'saved') return;
      // the next state first, so a second call (tap and hide at once) finds nothing to send
      const after: Flow = next ? { kind: 'camera', step: 'front', draft: emptyDraft() } : { kind: 'idle' };
      current.current = after;
      setFlow(after);
      const d = f.draft;
      // the blobs stay alive for the upload; only the preview URLs go
      send({
        front: d.front?.blob ?? null,
        barcode: d.barcode?.blob ?? null,
        dates: d.dates.map((x) => x.shot.blob),
        // one date and an untouched "1": a multipack on the photo may still say how many
        quantities: d.dates.length > 1 || d.counted ? (d.dates.length ? d.dates.map((x) => x.quantity) : [d.quantity]) : undefined,
        location: f.location,
      });
      forget(d);
      run.current++;
      if (next) return;
      const n = run.current;
      toast(n === 1 ? 'Varen er tilføjet og aflæses nu' : `${n} varer tilføjet – de aflæses nu`);
      go(href.overview);
    },
    [send, toast],
  );

  // iOS may close an app in the background: what is on "Gemt" is sent before that can happen.
  useEffect(() => {
    if (flow.kind !== 'saved') return;
    const hidden = () => document.visibilityState === 'hidden' && leaveSaved(false);
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, [flow.kind, leaveSaved]);

  function close() {
    if (flow.kind === 'camera' || flow.kind === 'saved') forget(flow.draft);
    setFlow({ kind: 'idle' });
  }

  function shot(blob: Blob) {
    if (flow.kind !== 'camera') return;
    const { step, draft, like } = flow;
    if (like) {
      send({ front: null, barcode: null, dates: [blob], like: like.id }, () => toast(`${like.name}: aflæser datoen …`));
      setFlow({ kind: 'idle' });
      return;
    }
    const s = shotOf(step, blob);
    if (step === 'front') setFlow({ kind: 'camera', step: 'barcode', draft: { ...draft, front: s } });
    else if (step === 'barcode') setFlow({ kind: 'camera', step: 'date', draft: { ...draft, barcode: s } });
    else savedWith({ ...draft, dates: [...draft.dates, { shot: s, quantity: 1 }] });
  }

  // "Endnu en dato" comes back to the date step with the place chosen so far.
  const placeKept = useRef<Location | null>(null);

  function skip() {
    if (flow.kind !== 'camera') return;
    if (flow.step === 'barcode') setFlow({ ...flow, step: 'date' });
    else if (flow.step === 'date') savedWith(flow.draft);
  }
  function savedWith(draft: Draft) {
    const location = placeKept.current ?? defaultPlace.current;
    placeKept.current = null;
    setFlow({ kind: 'saved', draft, location });
  }

  function back() {
    if (flow.kind !== 'camera') return;
    const { step, draft } = flow;
    // from another date: back to "Gemt" with the dates so far
    if (step === 'date' && draft.dates.length) return savedWith(draft);
    if (step === 'barcode') {
      if (draft.front) URL.revokeObjectURL(draft.front.url);
      setFlow({ ...flow, step: 'front', draft: { ...draft, front: null } });
    } else if (step === 'date') {
      if (draft.barcode) URL.revokeObjectURL(draft.barcode.url);
      setFlow({ ...flow, step: 'barcode', draft: { ...draft, barcode: null } });
    }
  }

  let view: ReactNode = null;
  if (flow.kind === 'intro') {
    view = (
      <Intro
        onClose={close}
        onGo={() => {
          try {
            localStorage.setItem(INTRO_SEEN, '1');
          } catch {
            /* fine: it shows again */
          }
          setFlow({ kind: 'camera', step: 'front', draft: emptyDraft() });
        }}
      />
    );
  } else if (flow.kind === 'camera') {
    const d = flow.draft;
    view = (
      <Camera
        step={flow.step}
        steps={flow.like ? ['date'] : STEPS}
        shots={[d.front, d.barcode, ...d.dates.map((x) => x.shot)].filter((s): s is Shot => !!s)}
        likeName={flow.like?.name}
        anotherDate={!flow.like && d.dates.length > 0}
        onShot={shot}
        onSkip={skip}
        onBack={back}
        onClose={close}
        onType={() => {
          close();
          go(href.new);
        }}
      />
    );
  } else if (flow.kind === 'saved') {
    view = (
      <Saved
        draft={flow.draft}
        location={flow.location}
        count={run.current + 1}
        onChange={(draft) => setFlow({ ...flow, draft })}
        onPlace={(location) => setFlow({ ...flow, location })}
        onAnotherDate={() => {
          placeKept.current = flow.location;
          setFlow({ kind: 'camera', step: 'date', draft: flow.draft });
        }}
        onNext={() => leaveSaved(true)}
        onDone={() => leaveSaved(false)}
      />
    );
  }

  return (
    <Ctx.Provider value={{ start, version, pending, flush }}>
      {children}
      {view}
    </Ctx.Provider>
  );
}

function Intro({ onGo, onClose }: { onGo: () => void; onClose: () => void }) {
  return (
    <div className="capture-page" role="dialog" aria-modal="true" aria-labelledby="intro-title">
      <div className="capture-head">
        <button type="button" className="close" aria-label="Luk" onClick={onClose}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <h1 id="intro-title">Tre billeder, så klarer appen resten</h1>
      <p className="muted">Det tager 15 sekunder pr. vare. Du kan tage mange i træk – appen læser dem imens og spørger kun, når den er i tvivl.</p>
      <ol className="intro-steps">
        <li>
          <b>1</b>
          <div>
            <strong>Forsiden</strong>
            <span>Hold varen i rammen, så navnet kan læses.</span>
          </div>
        </li>
        <li>
          <b>2</b>
          <div>
            <strong>Stregkoden</strong>
            <span>Så husker appen varen. Næste gang du køber den, er det kun datoen, der skal læses.</span>
          </div>
        </li>
        <li>
          <b>3</b>
          <div>
            <strong>Datoen</strong>
            <span>Bedst før eller sidste anvendelse. Har du flere af varen med forskellige datoer, tager du én pr. dato.</span>
          </div>
        </li>
      </ol>
      <p className="muted small">Står stregkoden eller datoen på et billede, du allerede har taget, springer du trinnet over.</p>
      <div className="capture-foot">
        <button type="button" className="primary" onClick={onGo}>
          Åbn kameraet
        </button>
      </div>
    </div>
  );
}

interface SavedProps {
  draft: Draft;
  location: Location;
  count: number;
  onChange: (d: Draft) => void;
  onPlace: (l: Location) => void;
  onAnotherDate: () => void;
  onNext: () => void;
  onDone: () => void;
}

function Saved({ draft, location, count, onChange, onPlace, onAnotherDate, onNext, onDone }: SavedProps) {
  const places = PLACES.includes(location) ? PLACES : [...PLACES, location];
  const shared = [draft.front, draft.barcode].filter((s): s is Shot => !!s);
  const several = draft.dates.length > 1;
  const setDate = (i: number, quantity: number) => onChange({ ...draft, counted: true, dates: draft.dates.map((x, j) => (j === i ? { ...x, quantity } : x)) });
  const removeDate = (i: number) => {
    URL.revokeObjectURL(draft.dates[i]!.shot.url);
    onChange({ ...draft, dates: draft.dates.filter((_, j) => j !== i) });
  };

  return (
    <div className="capture-page" role="dialog" aria-modal="true" aria-labelledby="saved-title">
      <div className="capture-head">
        <span className="saved-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
        <h1 id="saved-title">Gemt</h1>
        {count > 1 && <span className="run">Vare {count} i træk</span>}
      </div>

      <div className="saved-card">
        <div className="saved-shots" aria-hidden="true">
          {shared.map((s) => (
            <img key={s.kind} src={s.url} alt="" />
          ))}
        </div>
        <p className="muted">
          Appen læser {several ? 'produktet og datoerne' : 'produkt og dato'}, mens du tager den næste. Er den i tvivl, kommer varen under Skal tjekkes.
        </p>
      </div>

      {draft.dates.length ? (
        <section className="saved-dates" aria-label="Datoer">
          <h2>{several ? `${draft.dates.length} datoer – hvor mange af hver?` : 'Flere af den samme?'}</h2>
          {draft.dates.map((d, i) => (
            <div className="saved-date" key={d.shot.url}>
              <img src={d.shot.url} alt={`Dato ${i + 1}`} />
              <Stepper value={d.quantity} onChange={(q) => setDate(i, q)} label={several ? `dato ${i + 1}` : undefined} />
              {several && (
                <button type="button" className="link remove" aria-label={`Fjern dato ${i + 1}`} onClick={() => removeDate(i)}>
                  Fjern
                </button>
              )}
            </div>
          ))}
          {draft.dates.length < MAX_DATES && (
            <button type="button" className="another" onClick={onAnotherDate}>
              + Endnu en dato af samme vare
            </button>
          )}
        </section>
      ) : (
        <section className="saved-dates" aria-label="Antal">
          <div className="stepper-row">
            <h2>Flere af den samme?</h2>
            <Stepper value={draft.quantity} onChange={(quantity) => onChange({ ...draft, quantity, counted: true })} />
          </div>
        </section>
      )}

      <div className="saved-place">
        <h2 id="place-label">Hvor står {several ? 'de' : 'den'}?</h2>
        <div className="segmented small" role="radiogroup" aria-labelledby="place-label">
          {places.map((p) => (
            <button key={p} type="button" role="radio" aria-checked={p === location} onClick={() => onPlace(p)}>
              {LOCATION_LABELS[p]}
            </button>
          ))}
        </div>
      </div>

      <div className="capture-foot">
        <button type="button" className="primary" onClick={onNext}>
          Tag den næste vare
        </button>
        <button type="button" onClick={onDone}>
          Færdig
        </button>
      </div>
    </div>
  );
}

function Stepper({ value, onChange, label }: { value: number; onChange: (n: number) => void; label?: string }) {
  const of = label ? ` (${label})` : '';
  return (
    <div className="stepper">
      <button type="button" aria-label={`Én færre${of}`} disabled={value <= 1} onClick={() => onChange(value - 1)}>
        −
      </button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={`Én mere${of}`} disabled={value >= 99} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}
