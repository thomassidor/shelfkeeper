# Capture fixtures

Photos of real packages and the dates on them, for `npm run eval:extraction`. Add a photo (or the
photos as the app takes them: the item, its barcode, its date) and a line in `expected.json`:

```json
[
  { "files": ["tomater.jpg"], "expiry_date": "2028-03-12", "name": "tomat", "category": "konserves" },
  { "files": ["mælk-front.jpg", "mælk-dato.jpg"], "expiry_date": "2027-01-04", "category": "køl" },
  { "files": ["bønner.jpg", "bønner-stregkode.jpg", "bønner-dato.jpg"], "expiry_date": "2028-09-30" },
  { "files": ["ris.jpg", "ris-stregkode.jpg"], "kinds": ["front", "barcode"], "expiry_date": "2027-11-30" },
  { "files": ["salt.jpg"], "expiry_date": null }
]
```

`expiry_date` is the date as the app should store it: month-only and year-only dates are the last
day of the month or year. `null` means the package has no date. Mix the hard ones in: dot-matrix
prints, two-digit years, month-only dates, a production date next to the best-before date.

Photos from home may show more than the package; you can keep them elsewhere and run
`npm run eval:extraction -- <folder>`.
