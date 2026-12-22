import { useEffect, useState } from 'react';
import { LOCATIONS, LOCATION_LABELS, type Settings } from '@shelfkeeper/shared/web';
import { api, forgetOfflineData, type SettingsAnswer, type User } from '../api.ts';
import { ErrorBox, Options } from '../components.tsx';
import { href } from '../router.ts';
import { Household } from './Household.tsx';
import { Notifications } from './Notifications.tsx';
import { Reading } from './Reading.tsx';
import { useToast } from '../toast.tsx';

function familySummary(f: Settings['family']): string {
  if (f.adults + f.children.length === 0) return 'Ikke sat op: bruges til beredskabet';
  const parts = [f.adults === 1 ? '1 voksen' : `${f.adults} voksne`];
  if (f.children.length) parts.push(f.children.length === 1 ? '1 barn' : `${f.children.length} børn`);
  return `${parts.join(', ')} · ${f.days} døgn`;
}

/** Every time zone the phone knows, and the one in use. */
const timeZones = (now: string) => [...new Set([now, ...Intl.supportedValuesOf('timeZone')])].sort();

export function SettingsScreen({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [answer, setAnswer] = useState<SettingsAnswer | null>(null);
  const settings = answer?.settings;
  const [error, setError] = useState('');

  useEffect(() => {
    api.settings().then(
      setAnswer,
      (e: Error) => setError(e.message),
    );
  }, []);

  async function save(patch: Partial<Settings>) {
    try {
      setAnswer(await api.saveSettings(patch));
      toast('Gemt');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  /** A number of days as typed; an empty or impossible one goes back to what it was. */
  function saveDays(input: HTMLInputElement, key: 'use_by_soon_days' | 'best_before_soon_days', now: number) {
    if (input.value.trim() === '' || !input.validity.valid) {
      input.value = String(now);
      toast(`Skriv et antal dage mellem ${input.min} og ${input.max}`);
    } else if (Number(input.value) !== now) save({ [key]: Number(input.value) });
  }

  async function logout() {
    await api.logout().catch(() => {});
    await forgetOfflineData().catch(() => {});
    onLogout();
  }

  return (
    <>
      <header className="top">
        <h1>Indstillinger</h1>
      </header>
      {error && <ErrorBox error={error} />}
      {settings && (
        <a className="settings-link" href={href.family}>
          <span>
            <strong>Familien</strong>
            {familySummary(settings.family)}
          </span>
          <span aria-hidden="true">›</span>
        </a>
      )}
      {settings && answer && (
        <form className="item-form" onSubmit={(e) => e.preventDefault()}>
          <fieldset>
            <legend>Brug snart</legend>
            <label>
              Dage før sidste anvendelsesdato
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={60}
                defaultValue={settings.use_by_soon_days}
                onBlur={(e) => saveDays(e.target, 'use_by_soon_days', settings.use_by_soon_days)}
              />
            </label>
            <label>
              Dage før bedst før
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={730}
                defaultValue={settings.best_before_soon_days}
                onBlur={(e) => saveDays(e.target, 'best_before_soon_days', settings.best_before_soon_days)}
              />
            </label>
          </fieldset>
          <label>
            Standardplacering for nye varer
            <select value={settings.default_location} onChange={(e) => save({ default_location: e.target.value as Settings['default_location'] })}>
              <Options values={LOCATIONS} labels={LOCATION_LABELS} />
            </select>
          </label>
          <label>
            Tidszone
            <select value={answer.timeZone} disabled={answer.timeZoneFixed} onChange={(e) => save({ time_zone: e.target.value })}>
              {timeZones(answer.timeZone).map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
            <small className="hint">{answer.timeZoneFixed ? 'Sat på serveren (TZ).' : 'Afgør, hvornår det er "i dag", og hvornår notifikationerne kommer.'}</small>
          </label>
          <Notifications settings={settings} save={save} />
        </form>
      )}
      {user.role === 'admin' && <Reading />}
      {user.role === 'admin' && <Household me={user} />}
      <div className="account">
        <p>
          Logget ind som <strong>{user.login}</strong>
        </p>
        <button type="button" onClick={logout}>
          Log ud
        </button>
      </div>
    </>
  );
}
