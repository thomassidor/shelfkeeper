// The website, built into website/_site: the page, its CSS and the files it uses from the repo (the
// screenshots, the mark, the app's font), with its address filled in. No generator: index.html is the page.
//   node website/build.ts            build for http://127.0.0.1:4380/
//   npm run site                     build and serve it there, rebuilt on every reload
// deploy.ts builds it for the real address.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'website');
const OUT = path.join(SITE, '_site');

/** Where each file the page uses comes from. Add a line when the page uses a new one. */
export const FILES: Record<string, string> = {
  'site.css': 'website/site.css',
  'mark.svg': 'apps/web/public/icon.svg',
  'fonts/SpaceGrotesk-Latin.woff2': 'apps/web/public/fonts/SpaceGrotesk-Latin.woff2',
  'fonts/OFL.txt': 'apps/web/public/fonts/OFL.txt',
  'images/overview.webp': 'docs/images/overview.webp',
  'images/product.webp': 'docs/images/product.webp',
  'images/preparedness.webp': 'docs/images/preparedness.webp',
  'images/inventory.webp': 'docs/images/inventory.webp',
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export type Author = { name: string; url: string };

/**
 * url: the site's address, ending in /. author: who made it, for the footer, or nothing. head: a line
 * of HTML of your own for the page's head, such as a visit counter's script tag, or nothing.
 */
export function render(url: string, author?: Author, head?: string): string {
  if (!/^https?:\/\/.+\/$/.test(url)) throw new Error(`The address must be http(s) and end in "/": ${url}`);
  const by = author ? ` Made by <a href="${esc(author.url)}">${esc(author.name)}</a>.` : '';
  return fs.readFileSync(path.join(SITE, 'index.html'), 'utf8')
    .replaceAll('{{URL}}', () => esc(url))
    .replaceAll('{{AUTHOR}}', () => by)
    .replaceAll('{{HEAD}}', () => (head ? `  ${head}\n` : ''));
}

export function buildSite(url: string, author?: Author, head?: string): string {
  const html = render(url, author, head);
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'index.html'), html);
  for (const [to, from] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(OUT, to)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, from), path.join(OUT, to));
  }
  fs.writeFileSync(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${url}sitemap.xml\n`);
  fs.writeFileSync(
    path.join(OUT, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${esc(url)}</loc></url></urlset>\n`,
  );
  return OUT;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4380;
  const url = `http://127.0.0.1:${port}/`;
  buildSite(url);
  if (process.argv.includes('--serve')) {
    http
      .createServer((req, res) => {
        const p = decodeURIComponent((req.url ?? '/').split('?')[0]!);
        if (p === '/' || p === '/index.html') buildSite(url);
        const file = path.normalize(path.join(OUT, p.endsWith('/') ? p + 'index.html' : p));
        if (!file.startsWith(OUT) || !fs.existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
      })
      .listen(port, '127.0.0.1', () => console.log(`The website at ${url}`));
  } else console.log(`Built ${OUT}`);
}
