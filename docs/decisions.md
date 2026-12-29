# Why it works the way it does

The choices behind Shelfkeeper that the code alone doesn't explain, so that they aren't undone by
accident. What changed in each version is in the [changelog](../CHANGELOG.md).

## Photographing

- **Three photos, one thing each: the item, its barcode, its date.** The barcode and the date are
  often on different sides of a package, and a camera that just opens doesn't say what to aim at. The
  barcode and the date can be skipped when they are on a photo already taken.
- **Several dates of one product repeat only the date step,** and each date becomes its own batch.
- **How many and where are asked after the photos,** on "Gemt", so nothing stands between "+" and the
  camera.
- **The barcode is read from a photo, not scanned live.** Safari has no barcode reader of its own, so
  scanning would take another library.

## Reading a photo

- **Reading runs in the background,** two batches at a time, so twenty cans can be photographed in a
  row. A batch is kept whatever happens: when the reading fails, or isn't set up, it goes to Tjek-kø.
- **Unsure means a person looks.** A wrong date nobody notices is the worst outcome, so a date that is
  hard to read, long past, far ahead or odd for the kind of food is flagged. The rules are in
  `packages/shared/src/dates.ts`; `npm run eval:extraction` measures them.
- **What the household knows wins over what the model reads.** A barcode saved before fills in the
  name, brand, category and size, and only the date is read. A count given for each date wins over a
  multipack on the photo; a single "1" nobody touched doesn't.
- **A barcode whose check digit doesn't fit is dropped:** one misread digit would be another product.
- **A batch can't be edited or used while its photos are read,** only discarded, because the reading
  fills in every field.
- **The answer is asked for as structured output,** not as a forced tool call, which not every model
  accepts.

## The stock

- **One row per product, placed by its oldest batch.** Batches are grouped by barcode, else by name.
  "Brug én" takes from the oldest and shows the date to look for, so that the stock is rotated.
- **The overview opens with six months, not a week,** as most dates in a pantry are months away.
- **The countdown is the largest thing on a row,** and colour is used only for time: tomato, mustard
  and sage for what has passed its date, what to use soon and what comes later.
- **The font comes with the app** and is never loaded from the network, so the app looks the same
  offline.

## Past its best before

- **The verdict is worked out from two numbers, not written by the model:** for how many days after the
  date the food is usually still good, and when most people would throw it out. Claude is asked once per
  product, and the verdict changes by itself as time passes, also for batches with other dates.
- **The rules in the question are the Danish food authority's**
  ([Vurder madens holdbarhed](https://www.foedevarestyrelsen.dk/kost-og-foedevarer/alt-om-mad/madspild-i-hjemmet/vurder-madens-holdbarhed)):
  look, smell, then taste, for food that is unopened and stored as the package says. It gives no lengths of
  time per food, so those are the model's estimate and the page says so.
- **It asks for the best estimate, not a careful one.** Asked to be careful, the model called crispbread too
  old after half a year, and good food would be thrown out. The person looks at the food in any case.
- **Never for a use-by date,** and a product with one batch past its use-by date never counts as still good,
  whatever its other batches are. Baby food, supplements and medical food aren't judged either.
- **"Nok over sit bedste" and not "throw it out":** the date alone is no reason. What is, is the list of
  signs on the product's page.

## Beredskab

- **The targets are the Danish authorities' advice,** from the calculator at
  [kriseinformation.dk](https://kriseinformation.dk/): per person for 3 days, 9 litres of water, and
  grams of each food group that depend on the diet and on warm or cold meals. Children count as whole
  persons, as they do there; their ages only add things such as nappies.
- **Each batch has a food group of its own** rather than one derived from its category, as a category
  such as tins holds both vegetables and proteins.
- **The size on the package stands in for the drained weight** the advice is given in. The drained
  weight is seldom on the photo, so the coverage of tinned food is a little too high.
- **A group may show more than 100%, the total counts each only up to its target:** plenty of one doesn't
  make up for another that is missing.
- **The fridge and the freezer don't count:** the power may be out.

## Notifications and offline

- **A timer in the server checks every minute what is due,** instead of a cron library: one dependency
  fewer. A run missed while the server was down happens later the same day.
- **The daily notification is about what is new:** batches that have reached "Brug snart" or their date
  since the last one. Nothing is remembered while no phone listens, so the first one covers everything.
- **Offline is read-only, except for photos.** Those wait on the phone and are sent when the app is open
  and online, because iOS has no background sync. The saved stock is also shown when the network works
  but the server doesn't.

## Sign-in

- **No sign-up and no password in a setting.** The first admin proves to be the owner with a one-time
  code from the log, and gives everyone else a code of their own.
- **Passwords are hashed with scrypt,** which Node has built in, so there is no native dependency for it.
- **Sessions are signed cookies, with nothing kept on the server.** Signing out therefore clears only
  that browser's cookie. A stolen one works until it expires, at most a year after signing in, or until
  the password is changed.

## Running it

- **The environment wins over what is chosen in the app,** so a setup that is kept in files stays as it
  is written there.
- **The backup is part of the app,** because a copy of the database alone would miss the photos and the
  keys. Photos never change, so the days share them as hard links and 30 days take little more room
  than one.
- **A database column goes away over two releases.** The first stops using it and leaves it there with a
  default; a later one drops it. That way the version before still runs on the database when someone has
  to go back.
