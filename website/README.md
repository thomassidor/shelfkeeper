# The website

Shelfkeeper's one-page website: what it is, the guided camera, the countdown, Beredskab, the home
screen app, self-hosting and how to run it. In the app's own look (Space Grotesk, ink on paper, the
bands in tomato, mustard and sage), light or dark as the visitor's system is.

```sh
npm run site                          # http://127.0.0.1:4380, rebuilt on every reload
npm run deploy:website -- --dry-run   # build for the real address and show the deploy command
```

- `index.html` and `site.css` are the site; there is no generator. The screenshots
  (`docs/images/`), the mark (the app's `icon.svg`) and the font stay where the repo keeps them;
  [build.ts](build.ts) lists where each comes from: add a line when the page uses a new file.
- The screenshots are a made-up pantry on a phone-sized screen (390 × 844 at 3×), as WebP 780 wide.
  Take new ones the same way when a screen changes: never of a real household's stock.
- It loads nothing from other sites and has nothing inline, so it can be served with a strict
  Content-Security-Policy (`default-src 'self'`). It has no script, unless you add a visit counter of
  your own with `SHELFKEEPER_WEBSITE_HEAD` (below); your policy must allow what that loads.
- `test/site.test.ts` (part of `npm run check`) checks that every file it names is built, that it has
  no script and no inline style, and that every picture has an alt text and a size.
- `npm run deploy:website` builds it for its real address and runs your own deploy command on the
  folder. Both are yours, so they go in `website/local.env` (gitignored; `SHELFKEEPER_LOCAL_ENV`
  names another file) or the environment:

  ```sh
  SHELFKEEPER_WEBSITE_URL=https://shelfkeeper.example.com/
  SHELFKEEPER_WEBSITE_DEPLOY=rsync -a --delete {dir}/ www@example.com:/srv/shelfkeeper/
  # optional: who made it, for the footer
  SHELFKEEPER_WEBSITE_AUTHOR_NAME=Your Name
  SHELFKEEPER_WEBSITE_AUTHOR_URL=https://you.example.com/
  # optional: a line of HTML for the page's head, such as a visit counter
  SHELFKEEPER_WEBSITE_HEAD=<script defer src="/counter.js"></script>
  ```

  `{dir}` becomes the built folder (`website/_site`). The address goes where the page needs it
  absolute: the canonical link, the link preview, `robots.txt` and `sitemap.xml`. Any host that
  serves static files will do.
