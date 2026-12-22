// The guided camera for "+": one photo per step (the item, its barcode, its date), each with a
// heading that says what to aim at, a frame to aim with and a way to skip it. The viewfinder is the
// phone's back camera in the page (getUserMedia); where it can't open (no permission, an old
// browser), the shutter falls back to the system camera through a file input, as before.
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { PHOTO_KIND_LABELS, type PhotoKind } from '@shelfkeeper/shared/web';

const MAX_SIDE = 1600;

/** Shrinks a camera photo to MAX_SIDE on the long side, upright, as JPEG. Falls back to the file as it is. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const blob = await toJpeg(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
    return blob ?? file;
  } catch {
    return file;
  }
}

function toJpeg(source: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
}

export interface Shot {
  kind: PhotoKind;
  blob: Blob;
  url: string;
}

const STEPS: Record<PhotoKind, { title: string; hint: string; aim: string }> = {
  front: { title: 'Tag et billede af forsiden', hint: 'Så navnet kan læses. Stregkode og dato tager du bagefter.', aim: 'Hold varen inden for rammen' },
  barcode: {
    title: 'Find stregkoden',
    hint: 'Så husker appen varen: næste gang du køber den, skal kun datoen læses. Få tallene under stregerne med.',
    aim: 'Stregkoden i rammen, tallene med',
  },
  date: { title: 'Find datoen', hint: 'Bedst før eller sidste anvendelsesdato. Den står ofte på låg, bund eller bagside – gå tæt på.', aim: 'Datoen i rammen – ikke lotnummeret' },
};

export interface CameraProps {
  step: PhotoKind;
  /** The steps of this capture, in order: all three, or only the date for "Tilføj én mere". */
  steps: readonly PhotoKind[];
  shots: Shot[];
  /** "Tilføj én mere": the product whose date this is. */
  likeName?: string;
  /** One more date of the same product, from "Gemt": back goes there, nothing to skip. */
  anotherDate?: boolean;
  onShot: (blob: Blob) => void;
  /** Go on without a photo for this step. */
  onSkip: () => void;
  onBack: () => void;
  onClose: () => void;
  onType: () => void;
}

type Feed = { state: 'starting' } | { state: 'live' } | { state: 'none' };

export function Camera({ step, steps, shots, likeName, anotherDate, onShot, onSkip, onBack, onClose, onType }: CameraProps) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const shutterInput = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);
  const [feed, setFeed] = useState<Feed>({ state: 'starting' });
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(0);

  // One stream for the whole capture: it stays open from step to step.
  useEffect(() => {
    let stopped = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setFeed({ state: 'none' });
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } })
      .then((s) => {
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          video.current.play().catch(() => {});
        }
        setFeed({ state: 'live' });
      })
      .catch(() => !stopped && setFeed({ state: 'none' }));
    return () => {
      stopped = true;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, []);

  async function shoot() {
    const v = video.current;
    if (feed.state !== 'live' || !v || !v.videoWidth) {
      shutterInput.current?.click();
      return;
    }
    setBusy(true);
    setFlash((n) => n + 1);
    try {
      const blob = await toJpeg(v, v.videoWidth, v.videoHeight);
      if (blob) onShot(blob);
    } finally {
      setBusy(false);
    }
  }

  async function picked(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      onShot(await shrink(file));
    } finally {
      setBusy(false);
    }
  }

  const s = STEPS[step];
  const index = steps.indexOf(step);
  const first = index === 0;
  const title = likeName ? `Datoen på ${likeName}` : anotherDate ? 'Endnu en dato' : s.title;
  const hint = likeName ? 'Samme vare, ny dato: kun datoen skal med.' : anotherDate ? 'Samme vare, en anden dato. Hver dato bliver sin egen række.' : s.hint;
  const pickInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    picked(file);
  };

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-labelledby="camera-title">
      <div className="camera-top">
        {first ? (
          <button type="button" className="camera-icon" aria-label="Luk kameraet" onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        ) : (
          <button type="button" className="camera-icon" aria-label={anotherDate ? 'Tilbage til Gemt' : `Tilbage til ${PHOTO_KIND_LABELS[steps[index - 1]!].toLowerCase()}`} onClick={onBack}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        )}
        {steps.length > 1 && (
          <ol className="camera-steps" aria-label={`Trin ${index + 1} af ${steps.length}`}>
            {steps.map((k, i) => {
              const taken = shots.some((x) => x.kind === k);
              const label = k === 'barcode' ? 'Stregkode' : PHOTO_KIND_LABELS[k];
              return (
                <li key={k} aria-current={k === step ? 'step' : undefined} className={taken ? 'taken' : undefined}>
                  {k === step ? `${i + 1} ${label}` : i < index ? (taken ? `✓ ${label}` : label) : i + 1}
                </li>
              );
            })}
          </ol>
        )}
        {first && !likeName ? (
          <button type="button" className="camera-link" onClick={onType}>
            Skriv selv
          </button>
        ) : (
          <span className="camera-icon" aria-hidden="true" />
        )}
      </div>

      <div className="camera-text">
        <h1 id="camera-title">{title}</h1>
        <p>{hint}</p>
      </div>

      <div className="viewfinder">
        <video ref={video} playsInline muted autoPlay aria-hidden="true" />
        {feed.state === 'none' && (
          <p className="viewfinder-off">Kameraet kan ikke vises her. Tryk på udløseren for at tage billedet med telefonens kamera.</p>
        )}
        <div className={`aim aim-${step}`} aria-hidden="true">
          {step === 'barcode' && <span className="aim-line" />}
        </div>
        <span className="aim-label">{s.aim}</span>
        {flash > 0 && <span key={flash} className="flash" aria-hidden="true" />}
      </div>

      <div className="camera-bar">
        <div className="camera-shots" aria-label={shots.length ? `${shots.length} billede${shots.length > 1 ? 'r' : ''} taget` : undefined}>
          {shots.map((x) => (
            <img key={x.url} src={x.url} alt="" />
          ))}
        </div>
        <button type="button" className="shutter" aria-label={`Tag billede af ${PHOTO_KIND_LABELS[step].toLowerCase()}`} disabled={busy || feed.state === 'starting'} onClick={shoot}>
          <span />
        </button>
        <button type="button" className="camera-icon library" aria-label="Vælg fra billeder" onClick={() => libraryInput.current?.click()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="2.5" />
            <path d="M3 16l5-5 4 4 3-3 6 6" />
            <circle cx="16" cy="9" r="1.6" />
          </svg>
        </button>
      </div>
      <div className="camera-skips">
        {step === 'barcode' && (
          <>
            <button type="button" className="camera-link" onClick={onSkip}>
              Den er på forsiden
            </button>
            <button type="button" className="camera-link" onClick={onSkip}>
              Ingen stregkode
            </button>
          </>
        )}
        {step === 'date' && !likeName && !anotherDate && (
          <>
            <button type="button" className="camera-link" onClick={onSkip}>
              Den er på et af billederne
            </button>
            <button type="button" className="camera-link" onClick={onSkip}>
              Ingen dato
            </button>
          </>
        )}
      </div>
      <input ref={shutterInput} type="file" accept="image/*" capture="environment" hidden onChange={pickInput} />
      <input ref={libraryInput} type="file" accept="image/*" hidden onChange={pickInput} />
    </div>
  );
}
