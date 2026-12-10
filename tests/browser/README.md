Three browser suites run in real Chromium. All of them start their own server on a free
loopback port, use a fresh browser context, and close only what they started. They install
nothing and change no npm dependencies.

```bash
npm run test:browser   # phase 1 regressions: the studio, the report, storage recovery (not in the CI gate)
npm run smoke:ui       # the SaaS path: sign up, open a line, save, reload, read the value back
npm run test:offline   # the offline promises: refused saves, absence not faked, studies queued and pushed
```

`smoke:ui` and `test:offline` are what CI gates on. They match the app as it is now.

`test:browser` runs the app in demo mode (`VITE_DEMO=1`), so the studio opens without a
sign-in and every request is answered by the in-browser mock, and it seeds its fixture project
into that mock's store. It still drives the screens from before the SaaS rewrite (`Edit Params`,
`Precedence Network`, `Export / Reports`, the old local-storage recovery keys), so it is being
rewritten for the current studio and is not a gate until that lands. Run it by hand to see how
far it gets.

Signing in for real is not covered by any browser suite today: that would need a seeded account
and a running API.

The environment must provide Python's `playwright` package and a Chromium. Either let Playwright
provision its own (`python -m playwright install chromium`, which is what CI does), or point
`CHROMIUM_EXECUTABLE` at an installed browser for the phase 1 suite. The two newer suites try
Playwright's bundled Chromium first and fall back to an installed Chrome.

`test:offline` drives the network offline in the middle of a session, so it is the suite that
notices if a write starts being queued silently, if an absent worker is pretended to be saved,
or if a study recorded with no connection is lost instead of pushed when the connection returns.

The phase 1 suite asserts real DOM behavior, serialized local project preservation, report status
and assumptions, native dialog keyboard behavior, and measured chart pixel geometry. Uncaught page
errors fail each test. Synthetic fixtures contain no credentials or production data.
