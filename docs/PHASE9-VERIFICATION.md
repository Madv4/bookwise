# Phase 9 verification

Completed locally across 3–4 October 2026 using the existing PostgreSQL, Redis and Mailpit services. No Docker startup, external account or real payment provider. Commands below actually ran; final runs all exited 0.

## Actual output excerpts

`pnpm test`

```text
WARNING: pnpm test runs unit tests only. Database integration tests were NOT run. Run pnpm test:db against local PostgreSQL and Redis.
Test Files  19 passed (19)
     Tests  173 passed (173)
  Duration  3.59s
```

`pnpm test:db`

```text
Test Files  8 passed (8)
     Tests  130 passed (130)
  Duration  50.05s
```

`pnpm test:e2e` — Chromium, real API/worker and Mailpit:

```text
ok 1 business signup, onboarding, mobile public booking and real Mailpit email (17.8s)
ok 2 two independent browsers race for one slot: exactly one wins (4.8s)
ok 3 upgrade FREE to PRO through the local simulated checkout and signed worker event (6.7s)
ok 4 seeded dashboard pages and customer portal remain usable in dark mode and on mobile (16.9s)
4 passed (1.0m)
```

`pnpm lint`: `$ eslint .`, exit 0, no errors.

`pnpm typecheck`:

```text
Tasks:    7 successful, 7 total
Cached:   7 cached, 7 total
```

The package checks reuse valid Turbo results; the root TypeScript check for tests, Playwright configuration and seed ran afterward and exited 0. An earlier run found an unsupported ForkOptions property; it was removed before this final successful run.

`pnpm build`:

```text
Tasks:    5 successful, 5 total
Cached:   4 cached, 5 total
Time:     27.161s
```

Next.js compiled and generated the web routes. Its existing warning about the Next.js ESLint plugin not being configured remains; the build and standalone lint command both exited 0.

## Seed and browser installation

`pnpm exec playwright install` completed with the repository-local PLAYWRIGHT_BROWSERS_PATH. Chromium, Firefox, WebKit and supporting binaries were installed. Only Chromium was exercised; no Firefox/WebKit result is claimed.

`pnpm db:seed` ran successfully and was rerun to verify additive behavior. A separate read of PostgreSQL confirmed:

| Tenant         | Staff | Services | Appointments | Invoices |
| -------------- | ----: | -------: | -----------: | -------: |
| Lotus Wellness |     3 |        3 |          180 |      144 |
| Studio Indigo  |     2 |        3 |          180 |      144 |

The seed prints all demo logins and public URLs. See README.md for credentials. No duplicate fixture rows were added on rerun.

## Failures caught and fixed

- Booking conflict feedback was cleared by availability refresh. The loser now keeps the explanation while new slots load.
- Pre-hydration login could submit credentials in a GET URL. Forms now fall back to POST; login/signup controls wait for hydration.
- Sign-out changed the local IP origin to a hostname, breaking subsequent CORS requests and theme persistence. It now retains the current origin.
- Public booking treated every upstream error as a missing business. Only an actual 404 uses the not-found page; other failures reach the retryable boundary.
- The sandbox cannot enumerate process trees for Playwright's default Windows teardown. The runner now owns direct child processes and closes them over private IPC, with a bounded SIGKILL fallback. Final teardown completed automatically; ports 3100, 4100 and 4101 were checked stopped.

Full local output is retained in ignored work/phase9-unit-final.log, phase9-db.log, phase9-e2e-final.log, phase9-lint-final.log, phase9-typecheck-final.log and phase9-build-final.log. Browser screenshots of the populated dark analytics dashboard and loaded mobile customer portal were visually inspected. No CI, Docker deployment, full WCAG certification or penetration-test result is claimed. Work stops after Phase 9.
