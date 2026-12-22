import { useState, type FormEvent } from 'react';
import { api, type User } from '../api.ts';

export function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [withCode, setWithCode] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      const { user } = withCode
        ? await api.setup(String(form.get('code')))
        : await api.login(String(form.get('email')), String(form.get('password')));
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
      <form onSubmit={submit} key={withCode ? 'code' : 'password'}>
        {withCode ? (
          <label>
            Engangskode
            <input name="code" autoComplete="one-time-code" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="xxxx-xxxx-xxxx" required />
          </label>
        ) : (
          <>
            <label>
              E-mail
              <input name="email" type="text" autoCorrect="off" spellCheck={false} autoComplete="username" inputMode="email" required autoCapitalize="none" />
            </label>
            <label>
              Adgangskode
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Logger ind …' : withCode ? 'Fortsæt' : 'Log ind'}
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            setWithCode(!withCode);
            setError('');
          }}
        >
          {withCode ? 'Log ind med adgangskode' : 'Jeg har en engangskode'}
        </button>
      </form>
    </main>
  );
}
