// The family the stock has to feed: adults, children by birth month (so their ages keep up),
// pets, and how they eat. The Beredskab page works out its targets from it. Anyone in the
// household can change it.
import { useEffect, useState, type FormEvent } from 'react';
import { ADVICE_DAYS, ageLabel, DIET_LABELS, DIETS, MEALS, MEALS_LABELS, todayIn, type Family } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { BackLink, ErrorBox } from '../components.tsx';
import { go, href } from '../router.ts';
import { useToast } from '../toast.tsx';

export function FamilyScreen() {
  const toast = useToast();
  const [family, setFamily] = useState<Family | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const today = todayIn();
  const thisMonth = today.slice(0, 7);

  useEffect(() => {
    api.settings().then(
      (r) => setFamily(r.settings.family),
      (e: Error) => setError(e.message),
    );
  }, []);

  if (!family) return error ? <ErrorBox error={error} /> : <div className="splash" aria-busy="true" />;
  const set = (patch: Partial<Family>) => setFamily({ ...family, ...patch });
  const setChild = (i: number, patch: Partial<Family['children'][number]>) =>
    set({ children: family.children.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!family) return;
    if (family.children.some((c) => !/^\d{4}-\d{2}$/.test(c.born))) {
      setError('Vælg fødselsmåned for hvert barn.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.saveSettings({ family });
      toast('Familien er gemt');
      go(href.preparedness);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="top">
        <BackLink to={href.preparedness} />
        <h1>Familien</h1>
      </header>
      <form className="item-form" onSubmit={save}>
        <p className="hint">Beredskabet regnes ud fra, hvor mange I er. Børn tæller som en hel person; deres alder afgør bleer, babymad og børnemedicin.</p>

        <div className="stepper-row">
          <span>Voksne</span>
          <div className="stepper">
            <button type="button" aria-label="Én voksen færre" disabled={family.adults <= 0} onClick={() => set({ adults: family.adults - 1 })}>
              −
            </button>
            <output aria-live="polite">{family.adults}</output>
            <button type="button" aria-label="Én voksen mere" disabled={family.adults >= 12} onClick={() => set({ adults: family.adults + 1 })}>
              +
            </button>
          </div>
        </div>

        <fieldset>
          <legend>Børn</legend>
          {family.children.length === 0 && <p className="hint">Ingen børn.</p>}
          {family.children.map((c, i) => (
            <div className="child" key={i}>
              <label>
                Navn (valgfrit)
                <input value={c.name} maxLength={40} onChange={(e) => setChild(i, { name: e.target.value })} />
              </label>
              <label>
                Født
                <input type="month" value={c.born} max={thisMonth} required onChange={(e) => setChild(i, { born: e.target.value })} placeholder="åååå-mm" />
              </label>
              <p className="meta">{/^\d{4}-\d{2}$/.test(c.born) ? ageLabel(c.born, today) : ''}</p>
              <button type="button" className="link danger" onClick={() => set({ children: family.children.filter((_, j) => j !== i) })}>
                Fjern
              </button>
            </div>
          ))}
          {family.children.length < 12 && (
            <button type="button" onClick={() => set({ children: [...family.children, { name: '', born: '' }] })}>
              Tilføj barn
            </button>
          )}
        </fieldset>

        <fieldset>
          <legend>Mad i en krise</legend>
          <div className="segmented" role="radiogroup" aria-label="Varm eller kold mad">
            {MEALS.map((m) => (
              <button type="button" key={m} role="radio" aria-checked={family.meals === m} onClick={() => set({ meals: m })}>
                {MEALS_LABELS[m]}
              </button>
            ))}
          </div>
          <p className="hint">{family.meals === 'warm' ? 'Kræver stormkøkken, campingkøkken eller grill udendørs.' : 'Mere brød og morgenmad, ingen pasta.'}</p>
          <label>
            Kost
            <select value={family.diet} onChange={(e) => set({ diet: e.target.value as Family['diet'] })}>
              {DIETS.map((d) => (
                <option key={d} value={d}>
                  {DIET_LABELS[d]}
                </option>
              ))}
            </select>
          </label>
        </fieldset>

        <div className="stepper-row">
          <span>Kæledyr</span>
          <div className="segmented small" role="radiogroup" aria-label="Kæledyr">
            {[true, false].map((v) => (
              <button type="button" key={String(v)} role="radio" aria-checked={family.pets === v} onClick={() => set({ pets: v })}>
                {v ? 'Ja' : 'Nej'}
              </button>
            ))}
          </div>
        </div>

        <div className="stepper-row">
          <span>Antal døgn</span>
          <div className="stepper">
            <button type="button" aria-label="Ét døgn færre" disabled={family.days <= 1} onClick={() => set({ days: family.days - 1 })}>
              −
            </button>
            <output aria-live="polite">{family.days}</output>
            <button type="button" aria-label="Ét døgn mere" disabled={family.days >= 30} onClick={() => set({ days: family.days + 1 })}>
              +
            </button>
          </div>
        </div>
        <p className="hint">Myndighederne anbefaler, at I kan klare jer selv i {ADVICE_DAYS} døgn.</p>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Gemmer …' : 'Gem familien'}
        </button>
      </form>
    </>
  );
}
