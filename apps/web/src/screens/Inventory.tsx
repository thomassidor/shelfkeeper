import { useCallback, useEffect, useMemo, useState } from 'react';
import { CATEGORIES, CATEGORY_LABELS, groupForList, LOCATIONS, LOCATION_LABELS, type Item, type Settings } from '@shelfkeeper/shared/web';
import { api } from '../api.ts';
import { useCapture } from '../capture.tsx';
import { ErrorBox, Logo, ProductRow, SettingsLink } from '../components.tsx';
import { useRefresh } from '../refresh.ts';

export function Inventory() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [today, setToday] = useState('');
  const [settings, setSettings] = useState<Settings | undefined>();
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [location, setLocation] = useState('');
  const [sort, setSort] = useState<'date' | 'name'>('date');

  const load = useCallback(() => {
    Promise.all([api.items({ category, location }), api.settings()]).then(
      ([r, s]) => {
        setItems(r.items);
        setToday(r.today);
        setSettings(s.settings);
        setError('');
      },
      (e: Error) => setError(e.message),
    );
  }, [category, location]);
  const { version } = useCapture();
  useEffect(load, [load, version]);
  useRefresh(load);

  const shown = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase('da');
    const list = (items ?? []).filter(
      (i) => !needle || i.name.toLocaleLowerCase('da').includes(needle) || (i.brand ?? '').toLocaleLowerCase('da').includes(needle),
    );
    const products = groupForList(list);
    return sort === 'date' ? products : products.sort((a, b) => a.name.localeCompare(b.name, 'da'));
  }, [items, q, sort]);

  const units = shown.reduce((n, p) => n + p.quantity, 0);

  return (
    <>
      <header className="top">
        <Logo />
        <h1>Lager</h1>
        <SettingsLink />
      </header>
      <div className="filters">
        <input type="search" placeholder="Søg efter vare eller mærke" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Søg" />
        <div className="filter-row">
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Kategori">
            <option value="">Alle kategorier</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
          <select value={location} onChange={(e) => setLocation(e.target.value)} aria-label="Placering">
            <option value="">Alle placeringer</option>
            {LOCATIONS.map((l) => (
              <option key={l} value={l}>
                {LOCATION_LABELS[l]}
              </option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as 'date' | 'name')} aria-label="Sortering">
            <option value="date">Efter dato</option>
            <option value="name">Efter navn</option>
          </select>
        </div>
      </div>
      {error && <ErrorBox error={error} retry={load} />}
      {items && (
        <p className="summary">
          {shown.length} {shown.length === 1 ? 'vare' : 'varer'} · {units} stk
        </p>
      )}
      <div className="bleed">
        {shown.map((product) => (
          <ProductRow key={product.key + product.batches[0]!.id} product={product} today={today} settings={settings} />
        ))}
      </div>
    </>
  );
}
