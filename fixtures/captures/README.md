# Capture fixtures

Photos of real packages and the dates on them, for `npm run eval:extraction`. Add a photo (or a
front and a date photo) and a line in `expected.json`:

```json
[
  { "files": ["tomater.jpg"], "expiry_date": "2028-03-12", "name": "tomat", "category": "konserves" },
  { "files": ["mælk-front.jpg", "mælk-dato.jpg"], "expiry_date": "2027-01-04", "category": "køl" },
  { "files": ["salt.jpg"], "expiry_date": null }
]
```

`expiry_date` is the date as the app should store it: month-only and year-only dates are the last
day of the month or year. `null` means the package has no date. Mix the hard ones in: dot-matrix
prints, two-digit years, month-only dates, a production date next to the best-before date.

Photos from home may show more than the package; you can keep them elsewhere and run
`npm run eval:extraction -- <folder>`.
