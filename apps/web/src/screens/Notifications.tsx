// Notifications in Indstillinger: turning them on for this phone (iOS asks only after a tap, and
// only for an app on the home screen), a test, and when the daily and weekly ones go out.
import { useCallback, useEffect, useState } from 'react';
import type { Settings } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { InstallSteps, isStandalone } from '../pwa.tsx';
import { useToast } from '../toast.tsx';

type State =
  | { kind: 'loading' }
  | { kind: 'install' }
  | { kind: 'unsupported' }
  | { kind: 'server-off' }
  | { kind: 'denied' }
  | { kind: 'off'; publicKey: string }
  | { kind: 'on'; subscription: PushSubscription };

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export function Notifications({ settings, save }: { settings: Settings; save: (patch: Partial<Settings>) => void }) {
  const toast = useToast();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!isStandalone()) return setState({ kind: 'install' });
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return setState({ kind: 'unsupported' });
    try {
      const { publicKey } = await api.push();
      if (!publicKey) return setState({ kind: 'server-off' });
      if (Notification.permission === 'denied') return setState({ kind: 'denied' });
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      setState(subscription ? { kind: 'on', subscription } : { kind: 'off', publicKey });
    } catch (e) {
      toast((e as Error).message);
      setState({ kind: 'unsupported' });
    }
  }, [toast]);
  useEffect(() => void load(), [load]);

  async function turnOn(publicKey: string) {
    setBusy(true);
    try {
      // must come straight from the tap: iOS refuses to ask otherwise
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState(permission === 'denied' ? { kind: 'denied' } : { kind: 'off', publicKey });
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      await api.subscribePush(subscription.toJSON());
      setState({ kind: 'on', subscription });
      toast('Notifikationer er slået til');
    } catch (e) {
      toast(`Kunne ikke slå notifikationer til: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function turnOff(subscription: PushSubscription) {
    setBusy(true);
    try {
      await api.unsubscribePush(subscription.endpoint).catch(() => {});
      await subscription.unsubscribe();
      await load();
      toast('Notifikationer er slået fra på denne telefon');
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      await api.testPush();
      toast('Sendt. Den kommer om lidt – også når telefonen er låst.');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset>
      <legend>Notifikationer</legend>
      {state.kind === 'install' && (
        <>
          <p className="hint">Notifikationer kræver, at Shelfkeeper ligger på hjemmeskærmen. Sådan gør du:</p>
          <InstallSteps />
        </>
      )}
      {state.kind === 'unsupported' && <p className="hint">Denne browser kan ikke modtage notifikationer. Brug Safari på iPhone (iOS 16.4 eller nyere).</p>}
      {state.kind === 'server-off' && <p className="hint">Notifikationer er ikke sat op på serveren endnu.</p>}
      {state.kind === 'denied' && (
        <p className="hint">Notifikationer er slået fra for Shelfkeeper. Slå dem til i iPhonens Indstillinger → Notifikationer → Shelfkeeper.</p>
      )}
      {state.kind === 'off' && (
        <button type="button" className="primary" disabled={busy} onClick={() => turnOn(state.publicKey)}>
          Slå notifikationer til
        </button>
      )}
      {state.kind === 'on' && (
        <>
          <p className="hint">Slået til på denne telefon.</p>
          <div className="row">
            <button type="button" disabled={busy} onClick={test}>
              Send en test
            </button>
            <button type="button" disabled={busy} onClick={() => turnOff(state.subscription)}>
              Slå fra
            </button>
          </div>
        </>
      )}
      <label>
        Dagligt, når noget skal bruges, kl.
        <input
          type="time"
          defaultValue={settings.notify_time}
          onBlur={(e) => /^\d{2}:\d{2}$/.test(e.target.value) && e.target.value !== settings.notify_time && save({ notify_time: e.target.value })}
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.weekly_summary} onChange={(e) => save({ weekly_summary: e.target.checked })} />
        <span>
          Ugentligt overblik
          <small>Søndag kl. 10: lager og beredskab.</small>
        </span>
      </label>
    </fieldset>
  );
}
