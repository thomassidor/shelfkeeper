// The website is served with a strict Content-Security-Policy (only its own files), so it has nothing
// inline and no script but one its host adds, every file it names is built, and every picture has
// an alt text and its size.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FILES, ROOT, render } from '../build.ts';

const html = render('https://shelfkeeper.example.com/', { name: 'Someone', url: 'https://example.com/' });
const css = fs.readFileSync(path.join(ROOT, 'website/site.css'), 'utf8');

describe('the website', () => {
  it('has no script and nothing inline', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i);
  });

  it('fills in its address and author', () => {
    expect(html).not.toContain('{{');
    expect(html).toContain('<link rel="canonical" href="https://shelfkeeper.example.com/">');
    expect(html).toContain('Made by <a href="https://example.com/">Someone</a>.');
  });

  it("puts the host's own line in the head, as it is written", () => {
    const line = '<script defer src="/counter.js" data-price="$&"></script>';
    const own = render('https://shelfkeeper.example.com/', undefined, line);
    expect(own.slice(0, own.indexOf('</head>'))).toContain(`  ${line}\n`);
    expect(own.replace(`  ${line}\n`, '')).toBe(render('https://shelfkeeper.example.com/'));
  });

  it('builds every file it names, from a file that exists', () => {
    for (const from of Object.values(FILES)) expect(fs.existsSync(path.join(ROOT, from)), from).toBe(true);
    const refs = [
      ...[...html.matchAll(/\s(?:src|href|srcset)="([^"]+)"/g)].map((m) => m[1]!),
      ...[...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]!.replace(/["']/g, '')),
    ].filter((r) => !/^(https?:|mailto:|#|\.\/$)/.test(r));
    expect(refs.length).toBeGreaterThan(5);
    for (const r of refs) expect(Object.keys(FILES), r).toContain(r);
  });

  it('gives every picture an alt text and its size', () => {
    for (const [img] of html.matchAll(/<img\b[^>]*>/g)) {
      expect(img).toMatch(/\salt="/);
      expect(img).toMatch(/\swidth="\d+"/);
      expect(img).toMatch(/\sheight="\d+"/);
    }
  });
});
