import { useEffect, useState, type FormEvent } from 'react';
import { api, type User } from '../api.ts';
import { FormError } from '../components.tsx';
import { canInstall, HttpsNotice, InstallSteps } from '../pwa.tsx';

export function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [withCode, setWithCode] = useState(false);
  // A new installation: the only way in is the code in the server's log, so ask for that first.
  const [isNew, setIsNew] = useState(false);
  useEffect(() => {
    api.authState().then(
      (s) => {
        setIsNew(s.isNew);
        if (s.isNew) setWithCode(true);
      },
      () => {},
    );
  }, []);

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
      <p className="lead">{isNew ? 'Velkommen. Shelfkeeper er klar til at blive sat op.' : 'Forrådet, med styr på datoerne.'}</p>
      <HttpsNotice />
      {isNew && canInstall() && (
        <section className="install-card">
          <h2>Læg den på hjemmeskærmen først</h2>
          <p>Appen dér har sit eget login, så gør du det nu, skal du kun logge ind én gang.</p>
          <InstallSteps then="fortsæt der" />
        </section>
      )}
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
        {isNew && withCode && (
          <p className="hint">
            Koden står i serverens log (Setup code). Se den på serveren med <code>docker compose logs shelfkeeper</code>. Den virker i 24 timer; en genstart laver en ny.
          </p>
        )}
        <FormError error={error} />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Logger ind …' : withCode ? 'Fortsæt' : 'Log ind'}
        </button>
        {!isNew && (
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
        )}
      </form>
    </main>
  );
}
