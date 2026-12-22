// Beredskab: the stock against the authorities' advice for this family. Water and each food group
// as a row with its coverage (the big number), what is missing and what to buy; products nobody
// has sorted yet, to sort right here; and the rest of the advice as a list to tick off.
import { useCallback, useEffect, useState } from 'react';
import {
  ageLabel,
  formatAmount,
  SUPPLY_GROUP_LABELS,
  SUPPLY_GROUPS,
  type ChecklistSection,
  type GroupStatus,
  type PreparednessReport,
  type Product,
  type SupplyGroup,
} from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { useCapture } from '../capture.tsx';
import { BackLink, ErrorBox, productHref } from '../components.tsx';
import { useRefresh } from '../refresh.ts';
import { href } from '../router.ts';
import { useToast } from '../toast.tsx';

type Data = { report: PreparednessReport; checklist: ChecklistSection[]; checked: string[] };

const percent = (n: number) => `${Math.floor(n * 100)}`;
const toneOf = (coverage: number) => (coverage >= 1 ? 'muted' : coverage >= 0.5 ? 'warn' : 'bad');

/** "2 voksne og 1 barn (4 mdr.)". */
function who(report: PreparednessReport): string {
  const { adults, children } = report.family;
  const parts = [];
  if (adults) parts.push(adults === 1 ? '1 voksen' : `${adults} voksne`);
  if (children.length) {
    const ages = children.map((c) => (c.name ? `${c.name}, ${ageLabel(c.born, report.today)}` : ageLabel(c.born, report.today))).join('; ');
    parts.push(`${children.length === 1 ? '1 barn' : `${children.length} børn`} (${ages})`);
  }
  return parts.join(' og ');
}

export function Preparedness() {
  const toast = useToast();
  const { version } = useCapture();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.preparedness().then(
      (r) => {
        setData(r);
        setError('');
      },
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(load, [load, version]);
  useRefresh(load);

  async function tick(id: string, on: boolean) {
    if (!data) return;
    const checked = on ? [...new Set([...data.checked, id])] : data.checked.filter((c) => c !== id);
    setData({ ...data, checked });
    try {
      await api.saveSettings({ preparedness_checked: checked });
    } catch (e) {
      toast((e as Error).message);
      load();
    }
  }

  /** Sorts every batch of a product at once. */
  async function sort(product: Product, group: SupplyGroup) {
    try {
      await Promise.all(product.batches.map((b) => api.update(b.id, { supply_group: group })));
      toast(`${product.name}: ${SUPPLY_GROUP_LABELS[group].toLocaleLowerCase('da')}`);
      load();
    } catch (e) {
      toast((e as Error).message);
    }
  }

  const header = (
    <header className="top">
      <BackLink />
      <h1>Beredskab</h1>
    </header>
  );
  if (error) return (
    <>
      {header}
      <ErrorBox error={error} retry={load} />
    </>
  );
  if (!data) return <div className="splash" aria-busy="true" />;
  const { report } = data;

  if (!report.configured) {
    return (
      <>
        {header}
        <div className="empty">
          <span className="big" aria-hidden="true">
            ?
          </span>
          <p>Fortæl, hvor mange I er, så regner appen ud, hvad I skal have på lager for at klare jer selv i 3 døgn.</p>
          <a className="button primary" href={href.family}>
            Opsæt familien
          </a>
        </div>
      </>
    );
  }

  const all = data.checklist.flatMap((s) => s.items);
  const ticked = all.filter((i) => data.checked.includes(i.id)).length;
  const missing = report.groups.filter((g) => g.target > 0 && g.have < g.target);

  return (
    <>
      {header}
      <div className="hero">
        <b className={`tone-${toneOf(report.coverage)}`}>{percent(report.coverage)}%</b>
        <p>
          <strong>dækket</strong> af {report.targets.days} døgn
          <br />
          <span className="meta">
            {who(report)} · <a href={href.family}>Rediger</a>
          </span>
        </p>
      </div>
      <p className="prep-summary">
        Vandet rækker til <strong>{report.waterDays.toLocaleString('da-DK')} døgn</strong>.{' '}
        {missing.length === 0
          ? 'Der er nok af alt.'
          : missing.length <= 2
            ? `Der mangler ${missing.map((g) => SUPPLY_GROUP_LABELS[g.group as SupplyGroup].toLocaleLowerCase('da')).join(' og ')}.`
            : `Der mangler noget i ${missing.length} af ${report.groups.filter((g) => g.target > 0).length} grupper.`}
      </p>

      <div className="bleed">
        <h2 className="band band-plain">
          <span>Mad og vand</span>
          <span>Har / skal have</span>
        </h2>
        {report.groups.map((g) => (
          <GroupRow key={g.group} g={g} />
        ))}
        {report.coldCount > 0 && (
          <p className="prep-note">
            {report.coldCount === 1 ? 'Ét parti' : `${report.coldCount} partier`} på køl eller frost tæller ikke med: strømmen kan gå.
          </p>
        )}
        {report.expiringBatches > 0 && (
          <p className="prep-note">
            {report.expiringBatches === 1 ? 'Ét parti' : `${report.expiringBatches} partier`} af lageret udløber inden for 3 måneder: brug dem, og køb nye.
          </p>
        )}

        {report.unsorted.length > 0 && (
          <>
            <h2 className="band band-soon">
              <span>Ikke sorteret</span>
              <span>{report.unsorted.length}</span>
            </h2>
            <p className="prep-note">Hvad tæller de som? Vælg en gruppe, så kommer de med i regnestykket.</p>
            {report.unsorted.map((p) => (
              <div className="batch" key={p.key}>
                <div className="row-text">
                  <h3>
                    <a href={productHref(p)}>{p.name}</a>
                  </h3>
                  <p className="meta">
                    {p.quantity} stk{p.unit_size ? ` · ${p.unit_size}` : ''}
                  </p>
                </div>
                <select className="sort-select" aria-label={`Gruppe for ${p.name}`} value="" onChange={(e) => e.target.value && sort(p, e.target.value as SupplyGroup)}>
                  <option value="">Vælg …</option>
                  {SUPPLY_GROUPS.map((s) => (
                    <option key={s} value={s}>
                      {SUPPLY_GROUP_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </>
        )}

        <h2 className="band band-plain">
          <span>Tjekliste</span>
          <span>
            {ticked} af {all.length}
          </span>
        </h2>
        {data.checklist.map((section) => (
          <section key={section.title} className="checklist">
            <h3>{section.title}</h3>
            {section.items.map((item) => (
              <label key={item.id} className="check">
                <input type="checkbox" checked={data.checked.includes(item.id)} onChange={(e) => tick(item.id, e.target.checked)} />
                <span>
                  {item.label}
                  {item.note && <small>{item.note}</small>}
                </span>
              </label>
            ))}
          </section>
        ))}
      </div>

      <p className="hint prep-source">
        Efter myndighedernes råd på <a href="https://kriseinformation.dk/hvad-kan-du-goere-inden-en-krise/opbyg-dit-hjemmeberedskab/">kriseinformation.dk</a>{' '}
        (Forberedt på kriser). Rådet regner med drænet vægt uden emballage; appen bruger mængden på pakken. Varer på køl og frost tæller ikke med.
      </p>
    </>
  );
}

function GroupRow({ g }: { g: GroupStatus }) {
  const label = SUPPLY_GROUP_LABELS[g.group as SupplyGroup];
  const short = g.target - g.have;
  const noTarget = g.target === 0;
  return (
    <details className="prep-group">
      <summary className="item-row">
        <div className={`countdown tone-${noTarget ? 'muted' : toneOf(g.coverage)}${noTarget ? ' none' : ''}`} aria-hidden="true">
          <b>{noTarget ? (g.products.length ? '✓' : '–') : percent(g.coverage)}</b>
          <span>{noTarget ? '' : '%'}</span>
        </div>
        <div className="row-text">
          <h3>{label}</h3>
          <p className="meta">
            {noTarget
              ? g.products.length
                ? `${g.products.length} ${g.products.length === 1 ? 'vare' : 'varer'}`
                : 'Intet mål – lidt smag gør maden bedre'
              : `${formatAmount(g.have, g.group)} af ${formatAmount(g.target, g.group)}`}
          </p>
          {!noTarget && short > 0 && (
            <p className={`note tone-${toneOf(g.coverage)}`}>
              Mangler {formatAmount(short, g.group)} – fx {g.examples}
            </p>
          )}
          {noTarget && !g.products.length && <p className="note">Fx {g.examples}</p>}
          {g.expiringSoon > 0 && <p className="meta">{formatAmount(g.expiringSoon, g.group)} udløber inden for 3 måneder</p>}
          {g.withoutSize.length > 0 && (
            <p className="meta">
              {g.withoutSize.length === 1 ? 'Én vare' : `${g.withoutSize.length} varer`} uden størrelse tæller ikke med
            </p>
          )}
        </div>
      </summary>
      {g.products.length > 0 && (
        <ul className="prep-products">
          {g.products.map((p) => (
            <li key={p.key}>
              <a href={productHref(p)}>{p.name}</a>
              <span>
                {p.quantity} stk{p.unit_size ? ` · ${p.unit_size}` : ' · uden størrelse'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
