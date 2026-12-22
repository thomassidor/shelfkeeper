// The family the stock has to feed: adults, children by birth month (so their ages keep up),
// pets, and how they eat. The Beredskab page works out its targets from it. Anyone in the
// household can change it.
import { useEffect, useState, type FormEvent } from 'react';
import { ADVICE_DAYS, ageLabel, DIET_LABELS, DIETS, MEALS, MEALS_LABELS, todayIn, type Family } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { BackLink, choices, ErrorBox, FormError, Options, Segmented, Stepper } from '../components.tsx';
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
          <Stepper value={family.adults} min={0} max={12} less="Én voksen færre" more="Én voksen mere" onChange={(adults) => set({ adults })} />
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
          <Segmented aria-label="Varm eller kold mad" options={choices(MEALS, MEALS_LABELS)} value={family.meals} onChange={(meals) => set({ meals })} />
          <p className="hint">{family.meals === 'warm' ? 'Kræver stormkøkken, campingkøkken eller grill udendørs.' : 'Mere brød og morgenmad, ingen pasta.'}</p>
          <label>
            Kost
            <select value={family.diet} onChange={(e) => set({ diet: e.target.value as Family['diet'] })}>
              <Options values={DIETS} labels={DIET_LABELS} />
            </select>
          </label>
        </fieldset>

        <div className="stepper-row">
          <span>Kæledyr</span>
          <Segmented
            small
            aria-label="Kæledyr"
            options={[
              { value: true, label: 'Ja' },
              { value: false, label: 'Nej' },
            ]}
            value={family.pets}
            onChange={(pets) => set({ pets })}
          />
        </div>

        <div className="stepper-row">
          <span>Antal døgn</span>
          <Stepper value={family.days} min={1} max={30} less="Ét døgn færre" more="Ét døgn mere" onChange={(days) => set({ days })} />
        </div>
        <p className="hint">Myndighederne anbefaler, at I kan klare jer selv i {ADVICE_DAYS} døgn.</p>

        <FormError error={error} />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Gemmer …' : 'Gem familien'}
        </button>
      </form>
    </>
  );
}
