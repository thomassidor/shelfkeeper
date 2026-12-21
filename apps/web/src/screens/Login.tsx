import { useState, type FormEvent } from 'react';
import { api, type User } from '../api.ts';

export function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      const { user } = await api.login(String(form.get('email')), String(form.get('password')));
      onLogin(user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <img src="/icon.svg" alt="" width="64" height="64" />
      <h1>Shelfkeeper</h1>
      <p className="lead">Forrådet, med styr på datoerne.</p>
      <form onSubmit={submit}>
        <label>
          E-mail
          <input name="email" type="email" autoComplete="username" inputMode="email" required autoCapitalize="none" />
        </label>
        <label>
          Adgangskode
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Logger ind …' : 'Log ind'}
        </button>
      </form>
    </main>
  );
}
