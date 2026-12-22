# Shelfkeeper

A pantry app for the iPhone, without the App Store: photograph a can, and Shelfkeeper reads the
product and the date and tells you what to use soon. Built for a household that keeps a few days of
food and water in reserve and wants it rotated, so nothing goes to waste.

- **A PWA**: add it to the home screen from Safari. No Apple developer account.
- **Self-hosted**: one Docker container with SQLite; your photos and data stay on your server.
- **Danish UI**, Danish and Nordic date formats ("Bedst før", "Mindst holdbar til", "Sidste
  anvendelsesdato", "Bäst före", dot-matrix prints).

<p>
  <img src="docs/images/overview.webp" width="200" alt="Overblik: this month and the next five, then what has passed its date and what to use soon, each with a countdown">
  <img src="docs/images/product.webp" width="200" alt="A product with two batches, oldest first, and Brug én">
  <img src="docs/images/preparedness.webp" width="200" alt="Beredskab: the stock against the authorities' advice for 3 days">
  <img src="docs/images/inventory.webp" width="200" alt="Lager: every product, searchable">
</p>

Status: all four milestones. Photograph a package and Claude reads the product and the date in the
background; anything it is unsure of lands in the review queue. Sign-in (with a one-time code to
choose a password the first time), the overview, the inventory, Beredskab, the home screen app
with offline use and push notifications, and a nightly backup of the database and the photos
(30 days, in the data folder; see `apps/server/src/backup.ts` for what is in it and how to put
it back).

## Screens

- **+**: a guided camera in the app, three steps with a frame to aim at: the front, the barcode,
  the date (the last two can be skipped when they are on a photo already taken). Several of the
  same product with different dates: "+ Endnu en dato" repeats the date step, and each date
  becomes its own batch. Then **Gemt**: how many of each and where they stand, and "Tag den næste
  vare". The card shows "Aflæser …" while Claude reads it. A barcode it has seen before fills in
  the product, so only the date is read. Where the camera can't open in the page, the shutter
  uses the phone's own camera; a short intro explains the steps the first time.
- **Tjek-kø**: what needs a person, one at a time: the photo large, what was read, the date to
  fix, **Godkend**.
- **Overblik**: this month and the next five on top (how many batches run out in each; tap a month
  to see them), then the products in bands: to check, expired, use soon, the next six months and the rest.
  One row per product, however many batches: the big number is the days (or months) its oldest
  batch has left.
- **Varen**: one product with all its batches, oldest first, and its photos. **Brug én** takes
  from the oldest; when there are several batches it first shows the date to look for ("Tag den
  ældste"), and "Jeg tog en anden" takes from the one you did take. **Kassér én** asks which one.
  Both can be undone for 5 s.
- **Lager**: every product, searchable, filtered by category and place, sorted by date or name.
- **Partiet** ("Rediger"): every field of one batch, "Kopiér parti" and "Kassér hele partiet".
- **Beredskab** (from Overblik): the stock against the authorities' advice for the family
  ([kriseinformation.dk](https://kriseinformation.dk/hvad-kan-du-goere-inden-en-krise/opbyg-dit-hjemmeberedskab/)):
  per person for 3 days, 9 L of water and grams of grain, bread, pasta, proteins, vegetables and
  snacks. Each group shows its coverage, what is missing and what to buy. Only what keeps outside
  the fridge and the freezer counts. Each batch has a group, which the photo reader picks and the
  batch's page can change; products without one are sorted on the page. The rest of the advice
  (medicine, radio, torch, cash, nappies by the children's ages, …) is a list to tick off.
- **Familien** (in Indstillinger): adults, children by birth month, pets, warm or cold meals,
  diet and the number of days. The targets are worked out from it.
- **On the home screen** (Safari → Del → Føj til hjemmeskærm; Overblik shows how until it's done):
  the app opens without a network (or with the server down) and shows the last stock it saw, read-only, with "Offline – viser
  data fra kl. 14:32". Photos taken offline wait on the phone and are sent when the network is
  back. Notifications (Indstillinger → Slå notifikationer til, then "Send en test"): one each
  morning (08:00 by default) when something has newly reached "Brug snart" or its date, and an
  overview on Sundays at 10. iOS sends push only to an app on the home screen (iOS 16.4+).
- **Indstillinger**: when "Brug snart" starts (3 days before a use-by date, 60 before best-before,
  by default) and where new things go.

## Stack

TypeScript throughout. React and Vite, with Space Grotesk (SIL Open Font License, served by the app
itself); Node 22 and Fastify; SQLite (better-sqlite3) with Drizzle
migrations; zod schemas shared by the API and the web app. Users, sign-in and setup codes come from
[keeperkit](https://github.com/thomassidor/keeperkit). Photos are read by Claude through keeperkit (the Anthropic API, or the Claude Code CLI on a Claude plan) and shrunk with `sharp`; uploads use
`@fastify/multipart`. Notifications use `web-push`, scheduled on a timer in the server (no cron
library); the home screen app and offline use come from `vite-plugin-pwa` and Workbox.

## Run it

```sh
docker run -d --name shelfkeeper -p 127.0.0.1:4323:4323 -v shelfkeeper-data:/data \
  -e TZ=Europe/Oslo -e SHELFKEEPER_TRUST_PROXY=1 -e SHELFKEEPER_ADMIN=you@example.com \
  ghcr.io/thomassidor/shelfkeeper:latest
docker logs shelfkeeper    # "First sign-in for you@example.com: setup code xxxx-xxxx-xxxx"
```

There's no sign-up page and no password to put in a config file. Until the admin has a password,
every start logs a one-time setup code (valid 24 hours). Open the app, tap **Jeg har en
engangskode**, enter it and choose the password. In **Indstillinger → Husstand** the admin adds
everyone else, and each new person gets a code of their own to hand over. Wrong passwords slow down
the address they come from and the account they are for, which is never locked; a phone that signed
in before isn't held up by other people's guesses. See also
[compose.example.yaml](compose.example.yaml) and [.env.example](.env.example).

Put it behind HTTPS. The iPhone's camera, service worker and push only work over HTTPS.

## Develop

```sh
npm install
cp .env.example .env
npm run dev                # http://127.0.0.1:5173; the setup code is in the server's output
npm run check              # types and tests
```

Works the same on Windows, macOS and Linux (Node 22.18 or newer).

### On the iPhone during development

The phone needs HTTPS. Two ways:

- **Cloudflare Tunnel** (no certificates to install): `cloudflared tunnel --url http://localhost:5173`
  prints an `https://….trycloudflare.com` address; open it on the phone.
- **mkcert on the local network**: `mkcert -install && mkcert <your-pc's-LAN-name-or-IP>`, install
  mkcert's root certificate on the phone (Settings → General → About → Certificate Trust Settings),
  then serve Vite with the certificate (`server.https` in `apps/web/vite.config.ts`) and
  `SHELFKEEPER_DEV_HOST=0.0.0.0`.

## How well it reads

`npm run eval:extraction` runs the photos in `fixtures/captures/` (see its README) through the
same reading as the app and prints how many dates were right, how many were wrong but flagged
for review, and how many were wrong without a flag (the one number that must be 0).

## Settings

| Variable | Default | What |
| --- | --- | --- |
| `SHELFKEEPER_ADMIN` | `admin` | the admin's login (an email); a setup code is logged until it has a password |
| `SHELFKEEPER_READ_WITH` | `api` | how photos are read: `api` (an API key) or `claude-code` (the Claude Code CLI on a Claude plan, in the image) |
| `ANTHROPIC_API_KEY` | | for `api`; without it every photo waits for a person |
| `CLAUDE_CODE_OAUTH_TOKEN` | | for `claude-code`: a token made with `claude setup-token` |
| `SHELFKEEPER_MODEL` | `claude-sonnet-5-5` | the model that reads them |
| `SHELFKEEPER_OPEN_FOOD_FACTS` | `false` | ask Open Food Facts for the name and brand of a barcode not saved before |
| `SHELFKEEPER_SECRET` | made and kept in the data folder | signs the cookies (at least 16 characters) |
| `SHELFKEEPER_VAPID_PUBLIC_KEY`, `SHELFKEEPER_VAPID_PRIVATE_KEY` | | web push; `npm run push:keys` makes a pair. Without them push is off |
| `SHELFKEEPER_VAPID_SUBJECT` | `mailto:` + the admin's login | how push services can reach whoever runs the server |
| `TZ` | the system's | the household's time zone: what "today" is |
| `SHELFKEEPER_TRUST_PROXY` | `0` | `1` behind a reverse proxy (HTTPS detection, client address) |
| `SHELFKEEPER_DATA` | `data` (`/data` in Docker) | database and photos |
| `SHELFKEEPER_BACKUP_DAYS` | `30` | nightly backups kept (at 03:00 in `TZ`); `0` for none |
| `SHELFKEEPER_BACKUP_DIR` | `<data>/backups` | where they go: a folder per day, photos hard-linked between days |
| `SHELFKEEPER_HOST`, `SHELFKEEPER_PORT` | `127.0.0.1`, `4323` | where the server listens |
| `SHELFKEEPER_WEB_DIR` | (`/app/apps/web/dist` in Docker) | the built web app the server serves; unset in development, where Vite serves it |
| `SHELFKEEPER_CLAUDE_COMMAND` | `claude` | the Claude Code CLI, for `claude-code` |

## The website

`website/` is the project's one-page website, in the app's look, with the screenshots in
`docs/images/` (a made-up pantry). `npm run site` serves it at http://127.0.0.1:4380, and
`npm run deploy:website` builds it for its address and runs your own deploy command: see
[website/README.md](website/README.md).

## License

Apache 2.0.
