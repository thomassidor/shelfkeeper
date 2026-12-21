// On the home screen or in a Safari tab; the offline banner; the guide to "Føj til hjemmeskærm".
// iOS only gives push to an app on the home screen, and asks for permission only after a tap.
import { useEffect, useState } from 'react';
import { offline } from './api.ts';
import { useCapture } from './capture.tsx';

export const isStandalone = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches;

const clock = (iso: string) => new Date(iso).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('da-DK', { day: 'numeric', month: 'short' });

/** "Offline – viser data fra kl. 14:32", and how many photos wait for a network. */
export function OfflineBanner() {
  const [since, setSince] = useState(offline.get());
  const { pending } = useCapture();
  useEffect(() => offline.subscribe(setSince), []);
  if (since === null && !pending) return null;
  const today = new Date().toDateString() === (since ? new Date(since).toDateString() : '');
  return (
    <div className="offline-banner" role="status">
      {since !== null && (
        <p>
          <strong>Offline</strong>
          {since ? ` – viser data fra ${today ? '' : `${day(since)} `}kl. ${clock(since)}` : ''}. Ændringer kræver net.
        </p>
      )}
      {pending > 0 && <p>{pending === 1 ? 'Ét billede venter' : `${pending} billeder venter`} på net.</p>}
      {since !== null && (
        <button type="button" className="link" onClick={() => location.reload()}>
          Prøv igen
        </button>
      )}
    </div>
  );
}

/** How to put the app on the home screen, in Safari's words. */
export function InstallSteps() {
  return (
    <ol className="install-steps">
      <li>
        Tryk på <strong>Del</strong> (firkanten med pilen op) nederst i Safari.
      </li>
      <li>
        Vælg <strong>Føj til hjemmeskærm</strong> og tryk <strong>Tilføj</strong>.
      </li>
      <li>Åbn Shelfkeeper fra hjemmeskærmen og log ind igen.</li>
    </ol>
  );
}

const DISMISSED = 'shelfkeeper.install-guide-dismissed';

/** On Overblik, in a Safari tab, until it's dismissed. */
export function InstallCard() {
  const [hidden, setHidden] = useState(() => isStandalone() || localStorage.getItem(DISMISSED) === '1');
  if (hidden) return null;
  return (
    <section className="install-card">
      <h2>Læg Shelfkeeper på hjemmeskærmen</h2>
      <p>Så åbner den uden net og kan sende notifikationer, når noget skal bruges.</p>
      <InstallSteps />
      <button
        type="button"
        className="link"
        onClick={() => {
          localStorage.setItem(DISMISSED, '1');
          setHidden(true);
        }}
      >
        Ikke nu
      </button>
    </section>
  );
}
