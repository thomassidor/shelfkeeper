// The key that reads the photos, for the admin: entered in Indstillinger, tried by the server before
// it is kept, and never shown again. ReadingCard on Overblik asks for it until it is there.
import { useEffect, useState, type FormEvent } from 'react';
import { api, type ReadingState } from '../api.ts';
import { FormError } from '../components.tsx';
import { href } from '../router.ts';
import { useToast } from '../toast.tsx';

function useReading() {
  const [state, setState] = useState<ReadingState | null>(null);
  useEffect(() => {
    api.reading().then(setState, () => {});
  }, []);
  return [state, setState] as const;
}

const NAMES: Record<string, string> = { api: 'en API-nøgle fra Anthropic', 'claude-code': 'Claude Code' };

export function Reading() {
  const toast = useToast();
  const [state, setState] = useReading();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  if (!state) return null;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const key = String(new FormData(e.currentTarget).get('key'));
    setBusy(true);
    setError('');
    try {
      setState(await api.setReadingKey(key));
      setChanging(false);
      toast('Nøglen virker og er gemt');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function forget() {
    if (!window.confirm('Fjern nøglen? Nye billeder bliver gemt, men ikke læst.')) return;
    try {
      setState(await api.forgetReadingKey());
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section className="household">
      <h2>Aflæsning af billeder</h2>
      {state.source && (
        <p>
          Claude læser billederne med {NAMES[state.with ?? ''] ?? state.with}.{state.source === 'env' && <span className="hint"> Sat på serveren.</span>}
        </p>
      )}
      {state.source === 'app' && !changing && (
        <div className="row">
          <button type="button" onClick={() => setChanging(true)}>
            Skift nøgle
          </button>
          <button type="button" onClick={forget}>
            Fjern
          </button>
        </div>
      )}
      {(!state.source || changing) && (
        <form className="add-person" onSubmit={submit}>
          <p className="hint">
            Claude læser varen og datoen på billederne. Lav en nøgle på{' '}
            <a href="https://platform.claude.com/" target="_blank" rel="noreferrer">
              platform.claude.com
            </a>{' '}
            (kræver kredit på kontoen), eller brug et token fra <code>claude setup-token</code>. Uden nøgle bliver billederne gemt, og du skriver selv varen og datoen.
          </p>
          <label>
            Nøgle
            <input name="key" type="password" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="sk-ant-…" required />
          </label>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Prøver nøglen …' : 'Prøv og gem'}
          </button>
          {changing && (
            <button type="button" className="link" onClick={() => setChanging(false)}>
              Annullér
            </button>
          )}
        </form>
      )}
      <FormError error={error} />
    </section>
  );
}

const DISMISSED = 'shelfkeeper.reading-card-dismissed';

/** On Overblik until there is a key, or until it's dismissed. */
export function ReadingCard() {
  const [state] = useReading();
  const [hidden, setHidden] = useState(() => localStorage.getItem(DISMISSED) === '1');
  if (hidden || !state || state.source) return null;
  return (
    <section className="install-card">
      <h2>Lad Claude læse billederne</h2>
      <p>Der mangler en nøgle. Indtil da skriver du selv varen og datoen.</p>
      <a href={href.settings}>Sæt aflæsning op</a>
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
