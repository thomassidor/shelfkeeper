// npm run deploy:website [-- --dry-run]
// Builds the website for its real address and hands the folder to your own deploy command. Both are
// yours, so they live outside the repository: in the environment or in website/local.env (gitignored;
// SHELFKEEPER_LOCAL_ENV names another file), for example
//
//   SHELFKEEPER_WEBSITE_URL=https://shelfkeeper.example.com/
//   SHELFKEEPER_WEBSITE_DEPLOY=rsync -a --delete {dir}/ www@example.com:/srv/shelfkeeper/
//
// {dir} becomes the built folder. SHELFKEEPER_WEBSITE_AUTHOR_NAME and _AUTHOR_URL, if both are set,
// put who made the site in the footer. SHELFKEEPER_WEBSITE_HEAD is a line of HTML for the page's head,
// such as a visit counter's script tag. --dry-run builds it and prints the command.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildSite, ROOT } from './build.ts';

const localEnv = process.env.SHELFKEEPER_LOCAL_ENV || path.join(ROOT, 'website', 'local.env');
// KEY=value lines; # comments; values may be quoted.
const file: Record<string, string> = {};
if (fs.existsSync(localEnv)) {
  for (const line of fs.readFileSync(localEnv, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#')) file[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, '$2');
  }
}
const optional = (name: string) => process.env[name] ?? file[name];
const setting = (name: string) => {
  const v = optional(name);
  if (!v) { console.error(`Needs ${name} in the environment or in ${localEnv}.`); process.exit(2); }
  return v;
};

const url = new URL(setting('SHELFKEEPER_WEBSITE_URL')).href;
const template = setting('SHELFKEEPER_WEBSITE_DEPLOY');
if (!template.includes('{dir}')) { console.error('SHELFKEEPER_WEBSITE_DEPLOY needs {dir} where the folder goes.'); process.exit(2); }
const name = optional('SHELFKEEPER_WEBSITE_AUTHOR_NAME');
const authorUrl = optional('SHELFKEEPER_WEBSITE_AUTHOR_URL');
const dir = buildSite(url, name && authorUrl ? { name, url: new URL(authorUrl).href } : undefined, optional('SHELFKEEPER_WEBSITE_HEAD'));
const command = template.replaceAll('{dir}', `"${dir}"`);
console.log(`Built the website for ${url}`);
if (process.argv.includes('--dry-run')) { console.log(`Would run: ${command}`); process.exit(0); }
const { status, error } = spawnSync(command, { shell: true, stdio: 'inherit' });
if (error) throw error;
if (status !== 0) process.exit(status ?? 1);
console.log(`The website is at ${url}`);
