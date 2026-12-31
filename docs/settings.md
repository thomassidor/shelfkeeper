# All settings

None is needed: what is left out has a default, is made by the server, or is asked for in the app.
With Docker Compose, write them in the `.env` file next to `compose.yaml` and run
`docker compose up -d` ([.env.example](../.env.example) has them all with a comment; with
`compose.example.yaml`, take the `#` away in front of `env_file` first). When a setting can't be
used, the app doesn't start and the log says which one and what to write.

| Variable | Default | What |
| --- | --- | --- |
| `SHELFKEEPER_DOMAIN` | | with `compose.yaml`, the domain Caddy gets a certificate for; the log at the first start names it |
| `SHELFKEEPER_ADMIN` | chosen at the first sign-in | the admin's login (an email) |
| `SHELFKEEPER_READ_WITH` | whichever key is set | how photos are read: `api` (an API key) or `claude-code` (the Claude Code CLI on a Claude plan, in the image) |
| `ANTHROPIC_API_KEY` | entered in the app | for `api`. A key set here wins over the one in the app, which then can't be changed there |
| `CLAUDE_CODE_OAUTH_TOKEN` | entered in the app | for `claude-code`: a token made with `claude setup-token`. It lasts a year: [make a new one](../README.md#when-something-goes-wrong) before then |
| `SHELFKEEPER_MODEL` | `claude-sonnet-5-5` | the model that reads them, and that is asked how food keeps after its best before |
| `SHELFKEEPER_OPEN_FOOD_FACTS` | `false` | ask Open Food Facts for the name and brand of a barcode not saved before |
| `SHELFKEEPER_SECRET` | made and kept in the data folder | signs the cookies (at least 16 characters). A new one signs everybody out |
| `SHELFKEEPER_VAPID_PUBLIC_KEY`, `SHELFKEEPER_VAPID_PRIVATE_KEY` | made and kept in the data folder | web push; `npm run push:keys` makes a pair to set yourself. With new keys every phone has to turn notifications on again |
| `SHELFKEEPER_VAPID_SUBJECT` | `mailto:` + the admin's email | how push services can reach whoever runs the server |
| `TZ` | the phone's that set the app up | the household's time zone: what "today" is. Set here, it can't be changed in Indstillinger |
| `SHELFKEEPER_TRUST_PROXY` | `0` (`1` in the compose files) | `1` behind a reverse proxy (HTTPS detection, client address). Only when nobody can reach the app without it |
| `SHELFKEEPER_DATA` | `data` (`/data` in Docker) | database and photos |
| `SHELFKEEPER_BACKUP_DAYS` | `30` | nightly backups kept (at 03:00 in `TZ`); `0` for none |
| `SHELFKEEPER_BACKUP_DIR` | `<data>/backups` | where they go: a folder per day, photos hard-linked between days |
| `SHELFKEEPER_HOST`, `SHELFKEEPER_PORT` | `127.0.0.1`, `4323` | where the server listens |
| `SHELFKEEPER_WEB_DIR` | (`/app/apps/web/dist` in Docker) | the built web app the server serves; unset in development, where Vite serves it |
| `SHELFKEEPER_CLAUDE_COMMAND` | `claude` | the Claude Code CLI, for `claude-code` |
