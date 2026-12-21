// Photographing a batch: "+" opens the camera at once, one or two photos (the item, and the date if
// it isn't on the same photo), shrunk in the browser to ~1600 px and sent. The reading happens on
// the server; the overview shows the card as "Aflæser …" until it's done. Without a network the
// photos wait on the phone (queue.ts) and are sent when it is back.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { queue } from './queue.ts';
import { go, href } from './router.ts';
import { useToast } from './toast.tsx';

const MAX_SIDE = 1600;

/** Shrinks a camera photo to MAX_SIDE on the long side, upright, as JPEG. Falls back to the file as it is. */
export async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob ?? file;
  } catch {
    return file;
  }
}

/** The server couldn't be reached: worth trying again later, unlike a refusal. */
class NoNetwork extends Error {}

async function upload(front: Blob | null, date: Blob | null, like?: string): Promise<string> {
  const form = new FormData();
  if (front) form.append('front', front, 'front.jpg');
  if (date) form.append('date', date, 'date.jpg');
  if (like) form.append('like', like);
  let res: Response;
  try {
    res = await fetch('/api/captures', { method: 'POST', body: form, credentials: 'same-origin' });
  } catch {
    throw new NoNetwork('Ingen forbindelse');
  }
  const body = await res.json().catch(() => null);
  // a proxy without the server behind it is no answer either
  if (res.status === 502 || res.status === 503 || res.status === 504) throw new NoNetwork('Serveren svarer ikke');
  // signed out meanwhile: keep it until someone signs in again
  if (res.status === 401) throw new NoNetwork('Ikke logget ind');
  if (!res.ok) throw new Error(body?.error?.message ?? `Fejl ${res.status}`);
  return body.itemId as string;
}

interface CaptureApi {
  /** Opens the camera. With `like`, only a photo of the date is taken (same product as that batch). */
  start: (like?: { id: string; name: string }) => void;
  /** Changes when an upload finishes, so screens can reload. */
  version: number;
  /** Photos waiting for a network. */
  pending: number;
}
const Ctx = createContext<CaptureApi>({ start: () => {}, version: 0, pending: 0 });
export const useCapture = () => useContext(Ctx);

type Step = { kind: 'idle' } | { kind: 'ask'; front: Blob; preview: string } | { kind: 'sending' };

export function CaptureProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(0);
  const flushing = useRef(false);

  /** Sends what is waiting, oldest first; stops at the first one that still can't get through. */
  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      const waiting = await queue.all();
      let sent = 0;
      for (const p of waiting) {
        try {
          await upload(p.front, p.date, p.like);
          await queue.remove(p.id);
          sent++;
        } catch (e) {
          if (e instanceof NoNetwork) break;
          // refused for good (e.g. the batch it was "one more" of is gone): drop it, say so
          await queue.remove(p.id);
          toast(`Et ventende billede blev afvist: ${(e as Error).message}`);
        }
      }
      setPending((await queue.all()).length);
      if (sent) {
        toast(sent === 1 ? 'Det ventende billede er sendt' : `${sent} ventende billeder er sendt`);
        setVersion((v) => v + 1);
      }
    } catch {
      /* no IndexedDB (private mode): nothing can wait */
    } finally {
      flushing.current = false;
    }
  }, [toast]);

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
  // What the next photo is for.
  const want = useRef<{ photo: 'front' | 'date'; front?: Blob; like?: { id: string; name: string } }>({ photo: 'front' });

  const open = (photo: 'front' | 'date', rest: Partial<typeof want.current> = {}) => {
    want.current = { photo, ...rest };
    if (input.current) {
      input.current.value = '';
      input.current.click();
    }
  };

  const start = useCallback((like?: { id: string; name: string }) => open(like ? 'date' : 'front', { like }), []);

  async function send(front: Blob | null, date: Blob | null, like?: { id: string; name: string }) {
    setStep({ kind: 'sending' });
    try {
      await upload(front, date, like?.id);
      toast(like ? `${like.name}: aflæser datoen …` : 'Aflæser … Tag bare den næste.');
      setVersion((v) => v + 1);
      if (!like) go(href.overview);
    } catch (e) {
      if (e instanceof NoNetwork) {
        try {
          await queue.add({ front, date, like: like?.id, likeName: like?.name });
          setPending((n) => n + 1);
          toast('Ingen forbindelse: billedet sendes, når der er net igen.');
        } catch {
          toast('Ingen forbindelse, og billedet kunne ikke gemmes på telefonen.');
        }
      } else {
        toast((e as Error).message);
      }
    } finally {
      setStep({ kind: 'idle' });
    }
  }

  async function picked(file: File | undefined) {
    if (!file) return;
    const w = want.current;
    const photo = await shrink(file);
    if (w.photo === 'date') {
      await send(w.front ?? null, photo, w.like);
      return;
    }
    setStep({ kind: 'ask', front: photo, preview: URL.createObjectURL(photo) });
  }

  const close = () => {
    if (step.kind === 'ask') URL.revokeObjectURL(step.preview);
    setStep({ kind: 'idle' });
  };

  return (
    <Ctx.Provider value={{ start, version, pending }}>
      {children}
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => picked(e.target.files?.[0])} />
      {step.kind === 'ask' && (
        <div className="sheet-backdrop" onClick={close}>
          <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={(e) => e.stopPropagation()}>
            <img className="sheet-photo" src={step.preview} alt="" />
            <h2 id="sheet-title">Står datoen på samme billede?</h2>
            <button
              type="button"
              className="primary"
              onClick={() => {
                const front = step.front;
                URL.revokeObjectURL(step.preview);
                send(front, null);
              }}
            >
              Ja, gem
            </button>
            <button
              type="button"
              onClick={() => {
                const front = step.front;
                URL.revokeObjectURL(step.preview);
                setStep({ kind: 'idle' });
                open('date', { front });
              }}
            >
              Tag billede af dato
            </button>
            <button type="button" className="link" onClick={close}>
              Annullér
            </button>
          </div>
        </div>
      )}
      {step.kind === 'sending' && (
        <div className="sending" role="status">
          Sender billede …
        </div>
      )}
    </Ctx.Provider>
  );
}
