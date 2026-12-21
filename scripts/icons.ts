// `node scripts/icons.ts`: the PNG icons for the home screen, from apps/web/public/icon.svg. Run it
// after changing the icon and commit the PNGs. iOS rounds the corners itself and shows transparent
// corners black, so these are full squares; the maskable one keeps its content in the middle 80 %.
import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const dir = new URL('../apps/web/public/', import.meta.url);
const svg = readFileSync(new URL('icon.svg', dir), 'utf8');
const background = /<rect width="64" height="64" rx="14" fill="([^"]+)"\/>/.exec(svg)?.[1];
if (!background) throw new Error('icon.svg: expected the 64×64 background rect first');
const square = svg.replace(/rx="14"/, 'rx="0"');
const inner = square.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${background}"/><g transform="translate(6.4 6.4) scale(0.8)">${inner}</g></svg>`;

const out = async (source: string, size: number, name: string) =>
  sharp(Buffer.from(source), { density: 72 * (size / 64) }).resize(size, size).png().toFile(new URL(name, dir).pathname);

await out(square, 180, 'apple-touch-icon.png');
await out(square, 192, 'icon-192.png');
await out(square, 512, 'icon-512.png');
await out(maskable, 512, 'icon-maskable-512.png');
console.log('icons written');
