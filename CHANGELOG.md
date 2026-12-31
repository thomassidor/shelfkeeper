# Changelog

What changed in each version, newest first. While at 0.x, a minor version may change how things work.
The database is brought up to date when a new version starts. How to update, and how to go back, is in
the [README](README.md#update-it); where going back takes more than starting the older version, it says
so here.

## Unreleased

- The app doesn't change. The project's website (`website/`) no longer loads a visit counter by itself:
  whoever publishes it adds their own with `SHELFKEEPER_WEBSITE_HEAD`.

## [0.12.0] - 2026-12-29

- **Food past its best before gets a verdict:** "Sandsynligvis stadig god", "Tjek den godt først" or "Nok
  over sit bedste – tjek den grundigt". The product's page says about how long that kind of food keeps
  after its date, and what to look, smell and taste for. It is Claude's estimate, as guidance: the app
  doesn't know whether a package is opened or how it was stored.
- What is probably still good has a band of its own on Overblik, "Over datoen, nok gode endnu", so the one
  above it holds what needs a look.
- A use-by date ("Sidste anvendelsesdato") never gets a verdict. It still says to throw the food out.
- Claude is asked once per product, when its first batch passes the date, with the key that reads the
  photos. It is sent the product's name, brand, category and size, and whether it is in the freezer. A
  question costs about a cent. Without a key, or when Claude doesn't answer, the app says "Overskredet
  bedst før – tjek varen" as before.
- Going back to 0.11.5 takes no backup.

## [0.11.5] - 2026-12-27

- When a batch has been checked and approved, the app goes back to where you were, usually Overblik. From
  Tjek-kø it goes on to the next one, and back after the last.

## [0.11.4] - 2026-12-27

- A date can be typed, and there is one field for it: `17.05.2027`, `170527`, `05.2027` or just `2027`.
  How precise it is follows from what is written, so a date that was read as a month can get its day
  without changing a setting first. The calendar is behind the button beside it.
- Saving a batch that needs checking also approves it: one button, "Gem og godkend", instead of two.
- Beredskab shows more than 100% for a group with more than the target. The total still counts each group
  only up to its target, so plenty of one doesn't hide that another is missing.

## [0.11.3] - 2026-12-23

- A login ends a year after signing in, also one that is used every day. Before, a cookie kept in use
  never ended, a stolen one included. A phone that isn't used is still signed out after 90 days. The
  update signs nobody out.
- Going back to 0.11.2 signs out everyone who has used the app since the update.

## [0.11.2] - 2026-12-23

- The database loses a column that nothing used (the photos' path).
- **0.11.0 and older can't run on the database after this.** Going back to one of them takes a backup
  from before the update. 0.11.1 runs on it as it is.

## [0.11.1] - 2026-12-22

- Back from Tjek-kø goes to where you were, not always to Overblik.
- The app no longer uses the photos' path in the database. 0.11.0 can still run on it.
- `GET /api/captures/:itemId`, and `q` and `status` on `GET /api/items`, are gone: the app didn't use
  them.

## [0.11.0] - 2026-12-22

- **Setting it up takes nine steps instead of thirteen.** `compose.yaml` brings Caddy, which gets the
  HTTPS certificate, and needs only your domain. The app alone is in `compose.example.yaml`.
- A new installation asks for the setup code from the log, then for the admin's e-mail and password, and
  takes the time zone from the phone.
- The key that reads the photos can be entered in the app, which tries it first. The server makes its own
  keys for notifications.
- A wrong setting is explained in the log instead of failing later.
- A command puts a nightly backup back.
- Existing installations need no change: every setting still works, and wins over the app.

## [0.10.4] - 2026-12-22

- Guessing passwords is limited by account too, not only by address. An account is slowed down, never
  locked, and a browser that signed in before isn't held up by other people's guesses.
- Passwords are hashed with more work, each at that person's next sign-in.

## [0.10.3] - 2026-12-22

- Every answer has a Content-Security-Policy and the headers `X-Content-Type-Options` and
  `Referrer-Policy`.

## [0.10.2] - 2026-12-22

- keeperkit 0.9.1.

## [0.10.1] - 2026-12-22

- The old password no longer gets in at the moment it is changed, and a new setup code ends a session
  that began with the one before.
- With Claude Code, letters such as æ, ø and å stay whole in long answers, and a reading that takes too
  long is stopped on time.

## [0.10.0] - 2026-12-22

- Reading: a count given for each date wins over a multipack on the photo, a barcode needs a check digit
  that fits, and "Tilføj én mere" keeps the product and reads only the date.
- A batch can't be edited or used while its photos are read, and nothing is approved without a date
  unless it has none.
- Photos stay on the phone until the server has them, and one sent twice is saved once.
- The saved stock is also shown when the server is down, not only without a network.
- Screens refresh when the app comes back.

## [0.9.4] - 2026-12-22

- **Security: update if you run an older version.** The API and the photos could be reached without
  signing in, through an address written in an unusual way. The session check now follows the route that
  answers the request.
- Password checks take turns, so many at once can't take the server down.

## [0.9.3] - 2026-12-21

- Overblik's title fits beside the Beredskab chip on an iPhone.

## [0.9.2] - 2026-12-21

- A batch approved after a failed reading is back on its product page and in the notifications.
- Tjek-kø no longer goes blank after the last batch.
- A photo that can't be read goes to Tjek-kø instead of staying at "Aflæser …".
- Photos waiting on the phone are kept when the server fails.
- Search finds "Økologisk" for "øko".

## [0.9.1] - 2026-12-21

- "Brug først" is on every batch with the oldest date, not only on one.
- The time field for the notifications fits on an iPhone.

## [0.9.0] - 2026-12-21

- When a date needs checking, its photo is beside the date field, and a tap shows it at full size.

## [0.8.0] - 2026-12-21

- A backup every night at 03:00 of the database, the session key and the photos. 30 days are kept
  (`SHELFKEEPER_BACKUP_DAYS`).

## [0.7.0] - 2026-12-21

- "+" opens a guided camera: the item, its barcode, its date. Several dates of one product each become a
  batch.
- How many and where are asked after the photos.

## [0.6.0] - 2026-12-21

- Shelfkeeper goes on the home screen and shows the stock without a network. Photos taken offline are
  sent later.
- Notifications: one in the morning when something newly needs using, and an overview on Sundays.

## [0.5.0] - 2026-12-21

- **Beredskab:** the stock against the Danish authorities' advice for the family, with what is missing
  and a list of the rest to tick off.
- **Familien:** adults, children, pets, meals, diet and the number of days.

## [0.4.0] - 2026-12-21

- A new look, with the days left as the largest thing on each row.
- One row per product. Its page has every batch, oldest first, and "Brug én" takes from the oldest.
- This month and the next five on top of Overblik.
- Behind a proxy, a visitor can't get round the limit on guessing with a made-up address.
- A session in use is renewed, so it lasts 90 days from the last visit.

## [0.3.1] - 2026-12-21

- Photos can be read with the Claude Code CLI on a Claude plan (`SHELFKEEPER_READ_WITH=claude-code`).
- Renamed: `OFF_ENABLED` is `SHELFKEEPER_OPEN_FOOD_FACTS`, and `ANTHROPIC_MODEL` is `SHELFKEEPER_MODEL`.

## [0.3.0] - 2026-12-21

- Photograph an item, and Claude reads the product and the date in the background. What it is unsure of
  goes to Tjek-kø.
- A barcode saved before fills in the product.

## [0.2.0] - 2026-12-21

- The admin chooses a password with a one-time code from the log, and adds the household in the app.
- `SHELFKEEPER_USERS` and the commands `user:create` and `user:hash` are gone; `SHELFKEEPER_ADMIN` names
  the admin.

## [0.1.1] - 2026-12-21

- The first version with an image: 0.1.0's couldn't be built.

## [0.1.0] - 2026-12-21

- Sign-in, batches added by hand, Overblik, Lager and the settings.

[0.12.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.11.5...v0.12.0
[0.11.5]: https://github.com/thomassidor/shelfkeeper/compare/v0.11.4...v0.11.5
[0.11.4]: https://github.com/thomassidor/shelfkeeper/compare/v0.11.3...v0.11.4
[0.11.3]: https://github.com/thomassidor/shelfkeeper/compare/v0.11.2...v0.11.3
[0.11.2]: https://github.com/thomassidor/shelfkeeper/compare/v0.11.1...v0.11.2
[0.11.1]: https://github.com/thomassidor/shelfkeeper/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.10.4...v0.11.0
[0.10.4]: https://github.com/thomassidor/shelfkeeper/compare/v0.10.3...v0.10.4
[0.10.3]: https://github.com/thomassidor/shelfkeeper/compare/v0.10.2...v0.10.3
[0.10.2]: https://github.com/thomassidor/shelfkeeper/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/thomassidor/shelfkeeper/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.9.4...v0.10.0
[0.9.4]: https://github.com/thomassidor/shelfkeeper/compare/v0.9.3...v0.9.4
[0.9.3]: https://github.com/thomassidor/shelfkeeper/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/thomassidor/shelfkeeper/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/thomassidor/shelfkeeper/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/thomassidor/shelfkeeper/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/thomassidor/shelfkeeper/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/thomassidor/shelfkeeper/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/thomassidor/shelfkeeper/releases/tag/v0.1.0
