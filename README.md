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
  <img src="docs/images/verdict.webp" width="200" alt="Crispbread 8 months past its best before: check it well first, how long it usually keeps, and what to look, smell and taste for">
  <img src="docs/images/preparedness.webp" width="200" alt="Beredskab: the stock against the authorities' advice for 3 days">
  <img src="docs/images/inventory.webp" width="200" alt="Lager: every product, searchable">
</p>

Photograph a package and Claude reads the product and the date in the background; anything it is
unsure of lands in the review queue. For food past its best before, Claude says whether it is probably
still good, and what to look, smell and taste for. There is an overview, an inventory, a page that holds the stock
against the authorities' advice (Beredskab), offline use, push notifications, a sign-in for each person
in the household, and a nightly backup of the database and the photos.

**[Set it up](#set-it-up)**: nine steps, from an empty folder to the first photo.

## Set it up

You need:

- **a machine that is always on** and runs [Docker](https://docs.docker.com/get-started/get-docker/)
  with Docker Compose: a small rented server, or a computer at home;
- **a domain** you can add a DNS record to, such as `example.com`, because the iPhone's camera only
  works over HTTPS. Without a domain, or when you can't open ports at home, use
  [one of the other ways](docs/other-setups.md);
- **an iPhone** with iOS 16.4 or newer;
- if the photos are to be read for you, **an Anthropic API key** or a Claude plan. Without one the
  app works too, and you type in the product and the date yourself.

The app is in Danish; the words to look for are given below. Set aside half an hour.

1. **Point a name at the machine.** Where you manage your domain, add an A record such as
   `shelf.example.com` with the machine's public IP address. Ports 80 and 443 must be open to it: in
   the server's firewall, or at home as port forwarding in your router.
   *Check:* `ping shelf.example.com` shows that address. A new record can take a few minutes.

2. **Make a folder with two files** on the machine: `compose.yaml` from this project, and `.env` with
   your own name in it.

   ```sh
   mkdir shelfkeeper && cd shelfkeeper
   curl -O https://raw.githubusercontent.com/thomassidor/shelfkeeper/main/compose.yaml
   echo SHELFKEEPER_DOMAIN=shelf.example.com > .env
   ```

   (On Windows, make `.env` in Notepad instead: PowerShell may save it in a form Docker can't read.)

3. **Start it.**

   ```sh
   docker compose up -d
   ```

   This gets the app and [Caddy](https://caddyserver.com/), which takes care of HTTPS.
   *You should see* both containers `Started`.

4. **Find the setup code** in the log:

   ```sh
   docker compose logs shelfkeeper
   ```

   *You should see* this at the end:

   ```
   Shelfkeeper is running and waits for its owner.

     Open:        https://shelf.example.com
     Setup code:  xxxx-xxxx-xxxx
   ```

   Only someone with this code can take over the new installation. It works for 24 hours; `docker
   compose restart shelfkeeper` makes a new one.

5. **Open the address on the iPhone, in Safari,** and put it on the home screen before you sign in:
   the share button, **Føj til hjemmeskærm**, **Tilføj**. Then open Shelfkeeper from the home screen.
   *You should see* a field called **Engangskode**.

6. **Sign in.** Enter the setup code and tap **Fortsæt**. Choose your e-mail and a password of at
   least 10 characters, and tap **Gem og fortsæt**. You are now the admin, and the household's time
   zone is the phone's. A phone stays signed in for 90 days after it last opened the app, and at
   most a year; then you sign in again with your e-mail and password.
   *You should see* **Overblik**, with nothing in it yet.

7. **Let Claude read the photos.** On the card **Lad Claude læse billederne**, tap **Sæt aflæsning
   op**, paste a key and tap **Prøv og gem**. The app tries the key before it keeps it.
   - An API key: make one at [platform.claude.com](https://platform.claude.com/)
     ([how](https://platform.claude.com/docs/en/get-api-key)) and buy some credit there. You pay
     Anthropic for each photo that is read.
   - Or a Claude plan (Pro, Max, Team or Enterprise): run `claude setup-token` in
     [Claude Code](https://claude.com/claude-code) on a computer, and paste the token it prints. It
     lasts a year.

   *You should see* "Nøglen virker og er gemt". **Ikke nu** skips this; the key can be entered later
   in **Indstillinger** (the gear).

8. **Turn on notifications:** the gear, then **Slå notifikationer til**, and **Send en test**.

9. **Take the first photo:** **+**, and follow the camera: the front, the barcode, the date.
   *You should see* the product and its date on **Overblik** after a moment.

### When something goes wrong

| What you see | What to do |
| --- | --- |
| `required variable SHELFKEEPER_DOMAIN is missing` | `.env` isn't in the folder you are in, or doesn't have the line from step 2 |
| `port is already allocated` or `address already in use` for 80 or 443 | the machine already has a web server: let that one send the requests on, see [another proxy](docs/other-setups.md#a-reverse-proxy-you-already-have) |
| Safari can't open the address, or says the connection isn't private | `docker compose logs caddy` says why there is no certificate. Nearly always the name doesn't point at the machine yet, or port 80 or 443 is closed. Caddy keeps trying by itself; `docker compose restart caddy` makes it try now |
| It works on mobile data but not on the Wi-Fi at home | your router can't reach its own public address from inside: look for "NAT loopback" or "hairpin NAT" in it, or use [Tailscale](docs/other-setups.md#tailscale) |
| "502", or the page is empty | the app isn't running: `docker compose logs shelfkeeper`. When a setting is wrong it says "Shelfkeeper can't start", which one, and what to write instead |
| "Koden er forkert eller udløbet" | the newest code in the log is the one that works; `docker compose restart shelfkeeper` makes a new one |
| "Siden er åbnet uden HTTPS" | open the address with `https://` in front |
| "Claude afviste nøglen" or "kontoen har ingen kredit" | copy the whole key again, or buy credit at platform.claude.com |
| New photos go to Tjek-kø with "Aflæsning fejlede: Claude er ikke logget ind" | Claude no longer accepts the key. A token from `claude setup-token` ends after a year: make a new one. Enter it in **Indstillinger → Aflæsning af billeder → Skift nøgle**, or, if the key is in `.env`, change it there and run `docker compose up -d` |
| The app says that notifications need the home screen | you are in a Safari tab: open Shelfkeeper from the home screen |

### The rest of the household, and other devices

In **Indstillinger → Husstand**, tap **Tilføj person**. Each person gets a one-time code of their own:
they open the same address, put it on their home screen, tap **Jeg har en engangskode** and choose a
password. The app also works in a browser on a computer or an Android phone, with the same sign-in;
the camera guide and the notifications are made for the iPhone.

Someone who has forgotten the password gets a new code there from the admin (**Ny kode**). An admin
who has: `docker compose exec shelfkeeper node scripts/setup-code.ts you@example.com`.

### Update it

```sh
docker compose pull && docker compose up -d
```

The data stays, and the database is brought up to date at the start. What is new is in the
[changelog](CHANGELOG.md). Take a copy of the backups first (below): some versions change the database so
that an older one can't use it, and then a backup is the only way back.

### Go back to an earlier version

This works back to 0.11.0. The changelog says when a version needs a backup from before it.

1. Stop the app: `docker compose stop shelfkeeper`.
2. In `compose.yaml`, write the version in place of `latest`, such as
   `image: ghcr.io/thomassidor/shelfkeeper:0.11.0`. Do this before the next step: a newer version would
   change the backup's database too when it starts.
3. If the changelog says that it takes a backup, put back one from before the update. What was added
   since then is not in it.

   ```sh
   docker compose run --rm shelfkeeper node scripts/restore.ts              # lists the backups
   docker compose run --rm shelfkeeper node scripts/restore.ts 2026-01-31
   ```

4. Start it: `docker compose up -d`. It stays on that version until you write `latest` again.

### Back it up, and put a backup back

Every night at 03:00 the app takes a backup of the database, the keys and the photos, and keeps 30
days of them (a new installation takes the first one within minutes, or at 03:00). They are on the
same disk as the app, so copy them somewhere else now and then. They hold your keys: keep them private.

```sh
docker compose cp shelfkeeper:/data/backups ./shelfkeeper-backups
```

To put one back, stop the app and give the date. Without a date the command lists what there is.

```sh
docker compose stop shelfkeeper
docker compose run --rm shelfkeeper node scripts/restore.ts              # lists the backups
docker compose run --rm shelfkeeper node scripts/restore.ts 2026-01-31
docker compose up -d
```

Nothing is deleted: what was there before is moved to a folder that the command names.

**On a new machine,** do steps 1 to 3, then copy the backups in and put the newest one back. Users,
passwords and keys come with it, so there is no setup code to enter.

```sh
docker compose stop shelfkeeper
docker compose cp ./shelfkeeper-backups/. shelfkeeper:/data/backups
docker compose run --rm -u root shelfkeeper node scripts/restore.ts 2026-01-31
docker compose up -d
```

### More

- [Other ways to set it up](docs/other-setups.md): Tailscale, Cloudflare Tunnel, a reverse proxy you
  already have, without Docker.
- [All settings](docs/settings.md). None is needed.
- [What changed in each version](CHANGELOG.md), and
  [why it works the way it does](docs/decisions.md).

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

## Develop

```sh
npm install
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

## The website

`website/` is the project's one-page website, in the app's look, with the screenshots in
`docs/images/` (a made-up pantry). `npm run site` serves it at http://127.0.0.1:4380, and
`npm run deploy:website` builds it for its address and runs your own deploy command: see
[website/README.md](website/README.md).

## License

Apache 2.0.
