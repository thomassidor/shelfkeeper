# Shelfkeeper

A pantry app for the iPhone, without the App Store: photograph a can, and Shelfkeeper reads the
product and the date and tells you what to use soon. Built for a household that keeps a few days of
food and water in reserve and wants it rotated, so nothing goes to waste.

- **A PWA**: add it to the home screen from Safari. No Apple developer account.
- **Self-hosted**: one Docker container with SQLite; your photos and data stay on your server.
- **Danish UI**, Danish and Nordic date formats ("Bedst før", "Mindst holdbar til", "Sidste
  anvendelsesdato", "Bäst före", dot-matrix prints).

Status: milestone 1 of 4. Sign-in (with a one-time code to choose a password the first time), adding batches by hand, the overview and the inventory work.
Reading photos with Claude (M2), offline use and push notifications (M3), and backups, CSV export
and a print page (M4) come next.

## Screens

- **Overblik**: what needs a look, what has expired, what to use soon, the next six months and the
  rest. "Brugt én" takes one from the batch, "Kasseret" throws it out; both can be undone for 5 s.
- **Lager**: everything, searchable, filtered by category and place, sorted by date or name.
- **Varedetalje**: every field, "Kopiér parti" and the actions.
- **Indstillinger**: when "Brug snart" starts (3 days before a use-by date, 60 before best-before,
  by default) and where new things go.

## Stack

TypeScript throughout. React and Vite; Node 22 and Fastify; SQLite (better-sqlite3) with Drizzle
migrations; zod schemas shared by the API and the web app. Users, sign-in and setup codes come from
[keeperkit](https://github.com/thomassidor/keeperkit). Later milestones add the Anthropic SDK,
`sharp`, `web-push`, `node-cron` and `vite-plugin-pwa`.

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
everyone else, and each new person gets a code of their own to hand over. See also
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

## Settings

| Variable | Default | What |
| --- | --- | --- |
| `SHELFKEEPER_ADMIN` | `admin` | the admin's login (an email); a setup code is logged until it has a password |
| `SHELFKEEPER_SECRET` | made and kept in the data folder | signs the session cookies |
| `TZ` | the system's | the household's time zone: what "today" is |
| `SHELFKEEPER_TRUST_PROXY` | `0` | `1` behind a reverse proxy (HTTPS detection, client address) |
| `SHELFKEEPER_DATA` | `data` (`/data` in Docker) | database and photos |
| `SHELFKEEPER_HOST`, `SHELFKEEPER_PORT` | `127.0.0.1`, `4323` | where the server listens |

## License

Apache 2.0.
