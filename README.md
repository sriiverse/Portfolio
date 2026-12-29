# SRIIVERSEAI

Portfolio of Sudhanshu Sinha — Python backend engineer and applied AI developer.

The public site is a build-free Workbench homepage with three shipped systems: QueryForgeAI, Placement Pro+, and RepoRadarAI. SRIIVERSE AI is a client-side assistant grounded in the portfolio record.

This repository is **not ready for public deployment** until the live domain, host, HTTPS, and public-file allowlist are confirmed. Do not invent `SITE_ORIGIN`.

---

## Local preview

ES modules need HTTP. Do not open `index.html` as a `file://` URL.

```bash
node scripts/serve.mjs
# http://127.0.0.1:5500/
```

`scripts/serve.mjs` serves only approved public files, binds to loopback by default, and sends the production security headers. Do not use `python -m http.server` or any server that publishes the whole repository.

Windows helper: `.\serve.ps1`

Optional environment for the local server:

```bash
HOST=127.0.0.1 PORT=5500 node scripts/serve.mjs
```

Leave `SITE_ORIGIN` empty until the real https domain is confirmed.

---

## What ships

| Surface | Role |
|---|---|
| Workbench homepage | Desk, notebook, project index, identity card, stack, teaching diagram, journey, contact |
| Project pages | `/projects/queryforgeai/`, `/projects/placement-pro/`, `/projects/reporadarai/` |
| SRIIVERSE AI | Offline portfolio assistant |
| Digital Brain API | Separate service in `server/`. The homepage does not call it. |

The approved Workbench appearance uses prepared workshop plates in `assets/workbench/workshop-*.webp`. Original `0.webp` / `1.webp` / `2.webp` remain for `?bake=1` and decode fallback.

There is no resume PDF in this repository. The assistant will not start a download while `assets/resume.pdf` is missing.

---

## Tests

```bash
node --test tests/production_readiness.test.mjs
node --test tests/vercel_deploy.test.mjs
node --test tests/answer_aspect.test.mjs
node --test tests/digital_brain_engine.test.mjs
node --test tests/*.test.mjs
node --test server/test/*.test.mjs
node tests/digital_brain_tune_smoke.mjs
```

---

## Repository layout

```
index.html                 Workbench homepage
404.html                   Not-found page
projects/                  Crawlable project notes
src/                       Browser ES modules and CSS
src/content.js             Profile, projects, stack, journey
src/workbench/             Desk, book, plates, colours
src/assistant/             Client assistant
assets/workbench/          Desk and book artwork
scripts/serve.mjs          Production-equivalent static server
scripts/vercel-static.mjs  Allowlisted Vercel static build
scripts/prepare-workbench-art.mjs
                           Offline workshop plate bake
vercel.json                Vercel build, output directory, and headers
.vercelignore              Extra exclusion of private and backend paths
server/                    Digital Brain API, not part of the static site
tests/                     Regression suites
docs/                      Historical assistant and design notes
private/                   Local audit and release reports; do not publish
prototypes/                Unused visual studies; do not publish
```

---

## Customise

Most public copy lives in `src/content.js`.

| Item | Where |
|---|---|
| Name, role, email, socials | `PROFILE` |
| Project facts | `PROJECTS` |
| Resume PDF | Add `assets/resume.pdf` only when the real file exists |
| Live origin | Set `SITE_ORIGIN` only after the domain is verified |

---

## Hosting

Vercel Git deployments use `vercel.json`:

- Build command: `node scripts/vercel-static.mjs`
- Output directory: `dist`
- Framework preset: Other

The build copies an explicit public-file allowlist into a clean `dist/` directory. Vercel serves only that output. `.vercelignore` is extra defense; it is not the public-file boundary.

Preview builds set `VERCEL_ENV=preview`. That build writes `Disallow: /` in `robots.txt` and `noindex, nofollow` in the copied HTML. Production builds keep the committed crawlable robots directives. Vercel Authentication continues to protect Preview URLs.

The static site does not need Digital Brain environment variables. The homepage assistant uses the local provider.

Production builds consume `SITE_ORIGIN`. If it is unset, the build uses the verified alias `https://sriiverseai.vercel.app`. Preview builds still write `noindex` and `Disallow: /`.

```bash
node scripts/vercel-static.mjs
# writes the production-like public output to dist/
```

- Frontend: Vercel static hosting of `dist/`, with the security headers in `vercel.json` and `404.html` for unknown paths
- Backend: optional separate Node host for `server/`, documented in `server/RENDER_DEPLOYMENT_GUIDE.md`
- Private reports, tests, prototypes, server source, and env files must stay off the public host

Set `SITE_ORIGIN=https://sriiverseai.vercel.app` for production. Do not use a Preview URL, localhost, or a placeholder host.

See `private/DEPLOYMENT_CHECKLIST.md` and `private/ROLLBACK_GUIDE.md`.

---

## License

Personal portfolio project. © Sudhanshu Sinha / SRIIVERSEAI.
