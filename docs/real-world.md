# Real-world checks

Five public GitHub repositories were cloned at the revisions below and scanned locally with Node.js. The counts are raw scanner findings, not claims that every flagged variable is a repository bug. Missing and unused counts are distinct keys; dynamic counts are distinct file/line locations.

| Repo (revision) | Scan directory | Example | Missing | Unused | Dynamic |
| --- | --- | --- | ---: | ---: | ---: |
| [nextjs/saas-starter](https://github.com/nextjs/saas-starter/tree/6e33e58b1e553a41fe22e6b941a7229a002de361) | root | .env.example | 0 | 0 | 0 |
| [calcom/cal.com](https://github.com/calcom/cal.com/tree/ae027bb70e694e2d2c44569f398d6cbcee0389b1) | root, excluding `.yarn/**` | .env.example | 130 | 37 | 5 |
| [open-webui/open-webui](https://github.com/open-webui/open-webui/tree/926f826eaef6179c092a936eede6c7363e425975) | root | .env.example | 946 | 3 | 2 |
| [langgenius/dify](https://github.com/langgenius/dify/tree/3358a6858e1220c50809f8bfbf4b85fbd01cb500) | api | .env.example | 64 | 520 | 7 |
| [gofiber/recipes](https://github.com/gofiber/recipes/tree/02c60ad24244acdecf5cde2c25384c2823a0e37a) | auth-jwt | .env.sample | 0 | 6 | 1 |

To reproduce, check out the linked commit and run `node /path/to/env-drift/bin/env-drift.js /path/to/scan-directory --fail-on none --format json`. For Cal.com, also pass `--ignore '.yarn/**'` to exclude its checked-in Yarn runtime. The Go recipe uses automatic example-file fallback.

## Spot checks

- **SaaS Starter:** `BASE_URL` is documented and read inside template interpolations at `lib/payments/stripe.ts:36` and `:37`. An initial scan incorrectly reported it as unused; scanning interpolation expressions fixed that finding. The same fix resolved Cal.com's `ALLOWED_HOSTNAMES` read in `packages/lib/constants.ts:138`.
- **Cal.com:** `ANALYZE` is read by `apps/web/next.config.ts:132` and absent from the root example. `API_PORT` is read at `apps/api/v2/src/config/app.ts:9` and documented in that service's own example, so its root-level finding is due to scan scope. The dynamic warning at `apps/api/v2/src/env.ts:49` is a real `process.env[key]` call site.
- **Open WebUI:** `AIOHTTP_CLIENT_ALLOW_REDIRECTS` is read at `backend/open_webui/env.py:627` but is not in the example; the code supplies a default, so this is not evidence of broken startup. `DO_NOT_TRACK` is reported as unused in scanned source, but the Dockerfile references it.
- **Dify API:** `ALIYUN_SLS_CHECK_CONNECTIVITY_TIMEOUT` is read at `extensions/ext_logstore.py:92` with a fallback. The unused `ACCESS_TOKEN_EXPIRE_MINUTES` finding is a limitation: the settings model declares it in `configs/feature/__init__.py:1135` and `libs/token.py:120` consumes it through the settings object.
- **Fiber auth-jwt:** `SECRET` is documented and read directly at `router/router.go:26`. The DB keys are used indirectly: `database/database.go:25` calls `config.Config("DB_HOST")`, which reads `os.Getenv(key)` at `config/config.go:8`. The scanner identifies the dynamic location but does not trace the wrapper, so the six unused DB findings should not be treated as dead configuration.

The manual review also found environment writes being counted as reads. The shipped scan excludes plain assignments and delete operations, so setting an undocumented key no longer produces a missing-key finding.
