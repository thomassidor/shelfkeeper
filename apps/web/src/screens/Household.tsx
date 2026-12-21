// For the admin: who can sign in, and adding someone with a one-time code to hand over.
import { useEffect, useState, type FormEvent } from 'react';
import { api, type User } from '../api.ts';

const until = (iso: string) => new Date(iso).toLocaleString('da-DK', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Household({ me }: { me: User }) {
  const [people, setPeople] = useState<User[]>([]);
  const [code, setCode] = useState<{ login: string; code: string; until: string } | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

  const load = () => api.users().then((r) => setPeople(r.users), (e: Error) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError('');
    try {
      const r = await api.addUser(String(form.get('name')), String(form.get('login')));
      setCode({ login: r.user.login ?? '', code: r.setupCode, until: r.expiresAt });
      setAdding(false);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function newCode(person: User) {
    try {
      const r = await api.newSetupCode(person.id);
      setCode({ login: person.login ?? '', code: r.setupCode, until: r.expiresAt });
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section className="household">
      <h2>Husstand</h2>
      {people.map((p) => (
        <div className="person" key={p.id}>
          <p>
            <strong>
              {p.name}
              {p.id === me.id ? ' (dig)' : ''}
            </strong>
            {p.login} · {p.role === 'admin' ? 'administrator' : 'medlem'}
            {!p.hasPassword ? ' · har ikke valgt adgangskode' : ''}
          </p>
          {p.id !== me.id && (
            <button type="button" onClick={() => newCode(p)}>
              Ny kode
            </button>
          )}
        </div>
      ))}
      {code && (
        <div className="code-box" role="status">
          <p>
            Engangskode til <strong>{code.login}</strong>. Giv den videre: den bruges på log ind-siden under "Jeg har en
            engangskode" og virker til {until(code.until)}.
          </p>
          <code>{code.code}</code>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {adding ? (
        <form className="add-person" onSubmit={add}>
          <label>
            Navn
            <input name="name" required maxLength={80} />
          </label>
          <label>
            E-mail
            <input name="login" type="email" inputMode="email" autoCapitalize="none" required />
          </label>
          <button type="submit" className="primary">
            Tilføj og lav kode
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setAdding(true)}>
          Tilføj person
        </button>
      )}
    </section>
  );
}
