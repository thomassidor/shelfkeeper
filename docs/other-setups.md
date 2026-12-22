# Other ways to set it up

The [README](../README.md#set-it-up) puts Shelfkeeper on a domain of your own, with Caddy for HTTPS.
Here the app runs on its own, on `http://localhost:4323` for that machine only, and HTTPS comes from
something else. The iPhone needs HTTPS: without it there is no camera, no offline use and no
notifications.

**First start the app,** in place of steps 1 to 3 in the README:

```sh
mkdir shelfkeeper && cd shelfkeeper
curl -o compose.yaml https://raw.githubusercontent.com/thomassidor/shelfkeeper/main/compose.example.yaml
docker compose up -d
```

*Check:* `curl http://localhost:4323/api/health` answers `{"ok":true}`.

**Then choose one of these,** and go on with step 4 in the README, with the address you get here. The
rest is the same: updating, backups, putting one back.

## Tailscale

No domain and no open ports; the app can't be reached from the internet. Every phone needs the
Tailscale app, signed in to your Tailscale network, so everyone in the household needs a place in it
([pricing](https://tailscale.com/pricing): there is a free plan for personal use).

1. Install [Tailscale](https://tailscale.com/download) on the machine and on the phones, and sign in.
2. Turn on MagicDNS and HTTPS certificates, on the DNS page of Tailscale's admin console
   ([how](https://tailscale.com/kb/1153/enabling-https)). The machine's name becomes public in the
   certificate logs, so give it one that says nothing about you.
3. On the machine: `tailscale serve --bg 4323` (on Linux perhaps with `sudo`). It goes on after a
   restart; `tailscale serve status` shows the address, `https://<machine>.<your network>.ts.net`.

## Cloudflare Tunnel

No open ports, but a domain on Cloudflare. The traffic passes through Cloudflare, and the sign-in
page is on the internet, as it is with a domain and Caddy.

Make a tunnel in Cloudflare's dashboard
([how](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)), run its
connector on the machine itself (not in a container of its own, which can't reach `localhost`), and
give the tunnel a public hostname with the service `http://localhost:4323`.

## A reverse proxy you already have

Send a name of its own (not a path under another site) to `http://127.0.0.1:4323`. The proxy must pass
on the `Host` header and set `X-Forwarded-Proto` and `X-Forwarded-For`; photos are up to 15 MB each.

Caddy, in the Caddyfile, needs nothing more than:

```
shelf.example.com {
	reverse_proxy 127.0.0.1:4323
}
```

nginx, in a `server` block that has its certificate:

```nginx
client_max_body_size 200m;
location / {
    proxy_pass http://127.0.0.1:4323;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

A proxy that runs in a container can't reach `127.0.0.1` on the machine: put both in the same Docker
network, and send the requests to `shelfkeeper:4323`.

If the proxy sends a `Permissions-Policy` header, it must allow `camera=(self)`.

## Without Docker

With [Node](https://nodejs.org/) 22.18 or newer, on Linux, macOS or Windows:

```sh
git clone https://github.com/thomassidor/shelfkeeper && cd shelfkeeper
npm ci && npm run build
SHELFKEEPER_DATA="$PWD/data" SHELFKEEPER_WEB_DIR="$PWD/apps/web/dist" SHELFKEEPER_TRUST_PROXY=1 npm start
```

The setup code is at the end of what it prints. Have your system start it (a systemd service, for
example), and put one of the ways above in front of it. To update: `git pull`, `npm ci`,
`npm run build`, and start it again. To put a backup back: stop it, then
`SHELFKEEPER_DATA="$PWD/data" npm run restore -- 2026-01-31`. Reading photos on a Claude plan needs the
`claude` command on the same machine.
