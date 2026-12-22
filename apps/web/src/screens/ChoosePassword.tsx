// After signing in with a one-time code: nothing else works until a password is chosen.
import { useState, type FormEvent } from 'react';
import { MIN_PASSWORD_LENGTH } from '@shelfkeeper/shared/web';
import { api, type User } from '../api.ts';
import { FormError } from '../components.tsx';

export function ChoosePassword({ user, onDone, onCancel }: { user: User; onDone: (user: User) => void; onCancel: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get('password'));
    if (password !== String(form.get('again'))) {
      setError('De to adgangskoder er forskellige');
      return;
    }
    setBusy(true);
    setError('');
    try {
      onDone((await api.setPassword(password)).user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <img src="/icon.svg" alt="" width="64" height="64" />
      <h1>Vælg adgangskode</h1>
      <p className="lead">
        Du logger ind som <strong>{user.login}</strong>.
      </p>
      <form onSubmit={submit}>
        {/* Lets the iPhone's password manager save it under the right login. */}
        <input type="email" name="username" autoComplete="username" value={user.login ?? ''} readOnly hidden />
        <label>
          Ny adgangskode
          <input name="password" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required />
        </label>
        <label>
          Én gang til
          <input name="again" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required />
        </label>
        <p className="hint">Mindst {MIN_PASSWORD_LENGTH} tegn.</p>
        <FormError error={error} />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Gemmer …' : 'Gem og fortsæt'}
        </button>
        <button
          type="button"
          className="link"
          onClick={async () => {
            await api.logout().catch(() => {});
            onCancel();
          }}
        >
          Annullér
        </button>
      </form>
    </main>
  );
}
