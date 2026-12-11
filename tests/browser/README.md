Three browser suites run in real Chromium. All of them start their own server on a free
loopback port, use a fresh browser context, and close only what they started. They install
nothing and change no npm dependencies.

```bash
npm run test:browser   # phase 1 regressions: engineering status, refusal paths, data preservation (not in the CI gate yet)
npm run smoke:ui       # the SaaS path: sign up, open a line, save, reload, read the value back
npm run test:offline   # the offline promises: refused saves, absence not faked, studies queued and pushed
```

`smoke:ui` and `test:offline` are what CI gates on. They match the app as it is now.

`test:browser` was rewritten for the current studio. It builds the same bundle Docker serves
(`npm run site`), starts its own API against a throwaway in-memory database, registers one
account, and seeds three lines through the API: a valid one, one whose station runs over the
customer takt, and one with a precedence cycle. It then asserts, on the screens the app ships
today, that a passing line is reported valid and never as approval, that a line over takt is
reported infeasible, that a cyclic line is reported invalid while the screen keeps working,
that an import with a bad row is refused by row number and writes nothing, that the API
refuses an invalid project body, and that a line with nothing assigned prints a dash rather
than a zero. Uncaught page errors fail the run. It is not in the CI gate yet: moving it there
is one line in `.github/workflows/ci.yml`.

Signing in through the form is covered by `smoke:ui` (sign up, then the studio); the phase 1
suite registers its account through the API and carries its session cookie, so it drives the
signed-in app without walking the form a second time.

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
