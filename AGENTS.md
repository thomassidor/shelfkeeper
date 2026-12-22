# AGENTS.md: working on Shelfkeeper

Instructions for AI coding agents (Claude Code reads them through `CLAUDE.md`).

Shelfkeeper is a PWA for the iPhone: a household photographs food in the pantry, and the app reads
the product and the best-before or use-by date and shows what to use soon. One Node process (Fastify
and SQLite) serves the API and the built React app; it runs in Docker behind HTTPS.

## Where things are

| Folder | What |
| --- | --- |
| `packages/shared/` | Zod schemas, date logic (`dates.ts`), batches grouped into products and the countdown (`grouping.ts`), reading a photo's answer and the prompt (`extraction.ts`), the family's preparedness targets against the stock and the checklist (`preparedness.ts`, after kriseinformation.dk), what the notifications say and when (`notifications.ts`), Danish labels. Used by both apps. `@shelfkeeper/shared/web` is the zod-free entry for the browser. |
| `apps/server/` | Fastify API (`src/app.ts`), database (`src/db/`, Drizzle, migrations in `drizzle/`), sign-in (`src/auth.ts`: keeperkit's users, setup codes, signed cookies, the limit on guessing), photos (`src/photos.ts`), the background reader (`src/reader.ts`), barcode memory (`src/products.ts`), web push (`src/push.ts`), the daily and weekly notifications and the nightly backup (`src/jobs.ts`, `src/backup.ts`). |
| `apps/web/` | React + Vite app; hash routes in `src/router.ts`, screens in `src/screens/`, what they share in `src/components.tsx`, the look in `src/styles.css` (Space Grotesk in `public/fonts/`), the service worker in `src/sw.ts` (offline and push; production builds only), the guided camera for "+" in `src/camera.tsx` (and its steps and "Gemt" in `src/capture.tsx`), the offline photo queue in `src/queue.ts`. Icons: `node scripts/icons.ts` makes the PNGs from `public/icon.svg`. |
| `website/` | The project's one-page website (plain HTML and CSS, the app's look), built by `build.ts` with the screenshots in `docs/images/`; see its README. Public: no household's data in the pictures, no host in the repo. |

## Commands

```sh
npm install
npm run dev            # server on :4323 (watch) + Vite on :5173, which proxies /api
npm run check          # type-check and all tests: what CI runs
npm run build          # the web app into apps/web/dist
npm run db:generate -- --name <what>   # after changing apps/server/src/db/schema.ts
npm run user:setup-code -- <login>     # a new one-time code for a local user (forgot the password)
npm run push:keys                      # a pair of VAPID keys for web push
npm run site                           # the website on :4380 (npm run deploy:website publishes it)
npm run eval:extraction [-- <folder>]  # how well photos are read (needs ANTHROPIC_API_KEY or SHELFKEEPER_READ_WITH=claude-code; fixtures/captures/)
```

TypeScript runs from source with Node's type stripping (Node 22.18+), in Docker too: use only
erasable syntax (no enums, no parameter properties) and import with `.ts` extensions. `tsc -b` only
type-checks.

## Rules

- Build one milestone at a time; propose a short plan first and stop after it so it can be tried on
  an iPhone. Ask before adding dependencies beyond the stack in the README.
- Code, identifiers and commit messages in English. Every word in the UI in Danish.
- Date logic and the parsing of AI answers need tests: that is where the bugs hide.
- Errors leave the API as `{ error: { code, message } }` with a Danish `message`.
- Best-before dates are never "throw it out": the UI says "Overskredet bedst før – tjek varen".
- Secrets only in `.env` (never committed); every new setting gets a line in `.env.example`.
- Sign-in and LLM calls use [keeperkit](https://github.com/thomassidor/keeperkit), shared with the
  other keeper apps. Improve it there rather than working around it here.
- This repo is public: no names, addresses, domains or other details of a particular household or
  server.
