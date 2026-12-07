# Onboarding — DevSecOps App

Welcome. This guide gets a new engineer productive on the codebase fast. For the
product pitch and user-facing docs, see [`README.md`](README.md); for lesson
authoring, [`content/AUTHORING.md`](content/AUTHORING.md). This file is the
"how the machine is built and operated" map.

**TL;DR of what this is:** a bilingual (FR/EN) W3Schools-style DevSecOps learning
site — **Next.js 16 App Router, static export** — that works **100% offline**
(PWA + Android), with an in-browser code playground, an **offline-first AI
assistant**, offline **read-aloud**, **file/image upload to the AI**, quizzes and
PDF certificates. **357 lessons, 0 missing** as of 2026-12-07.

---

## 1. Get running in 5 minutes

```bash
# Node.js >= 22 (Capacitor 8 needs it; Next 16 is happy on 20+ but CI uses 22)
npm install
npm run dev            # http://localhost:3000 → redirects to /fr
```

Full production build (static export into `out/`):

```bash
npm run build          # content → icons → vendor copy → next build → service worker
npx serve out
```

| Script | What it does |
|---|---|
| `npm run content` | Compile `content/**/*.yaml` → `data/lessons/*` + `public/search` + `public/assistant` indexes |
| `npm run content:check <course-slug>` | **Validate** lessons (structure, langs, quiz) — must print `✔`, writes nothing |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | `eslint .` (flat config; `serverless/` is ignored) |
| `npm run build` | Everything above + static export + `gen-sw.mjs` |

> **Windows / Git Bash gotcha:** when a leading-slash `NEXT_PUBLIC_BASE_PATH` is
> involved, prefix builds with `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL="*"` so the
> path isn't mangled into a Windows path. In **PowerShell**, `&&` is not a valid
> separator — run one command per line.

---

## 2. Architecture map

```
app/[locale]/…          Pages (App Router, SSG). layout.tsx mounts Header, Footer, Assistant.
components/             CodeBlock, Playground, Quiz, Sidebar, Search, ReadAloud, Assistant, widgets/…
data/
  curriculum.ts         SOURCE OF TRUTH: modules → courses → lessons (slugs, titles, order)
  lessons/*             GENERATED from content/ — gitignored, never edit by hand
content/<course>/<lesson>.yaml   Bilingual lesson content (spec: content/AUTHORING.md)
lib/                    i18n, progress, assistant (retrieval), answerers, llm, extract, certificate, highlight, site…
scripts/                build-content.ts (validate+compile), gen-sw.mjs (service worker), copy-vendor.mjs, gen-icons.mjs
serverless/             Cloudflare Worker AI proxy (NOT part of the Next build) + deploy scripts
android/                Capacitor Android project
.github/workflows/      ci, deploy (Pages), android (APK + OTA), codeql
public/                 icons, certificate template, pdf.worker.min.mjs (generated: search/, assistant/)
```

**Content pipeline:** `curriculum.ts` declares every lesson; a matching YAML must
exist under `content/`. `scripts/build-content.ts` validates them and emits
`data/lessons/*` (the app's data), `public/search/<locale>.json` (Ctrl+K) and
`public/assistant/<locale>.json` (the AI corpus). All three generated dirs are
gitignored and rebuilt in CI.

**basePath:** GitHub Pages serves under `/DevSecOps-App`; Android serves at root.
`NEXT_PUBLIC_BASE_PATH` drives this. Use `asset()` from `lib/site.ts` for any
`fetch()`/asset URL so it gets the right prefix on both.

---

## 3. Key subsystems (the parts you'll most likely touch)

### 3.1 The AI assistant (`components/Assistant.tsx`, `lib/assistant.ts`, `lib/answerers.ts`, `lib/llm.ts`)
- **Offline-first.** With no network it answers from the course corpus:
  - `lib/answerers.ts` returns **exact computed answers** first for deterministic
    questions (binary/hex ↔ decimal).
  - `lib/assistant.ts` does on-device **retrieval** over `public/assistant/*.json`
    (TF + IDF weighting so a rare term like "rockyou" outranks "linux"), returning
    the best sentences + the source lessons.
- **Online (optional).** `lib/llm.ts` calls an LLM for a written answer, web search
  (where supported), and image vision. Providers: **Anthropic, Gemini, OpenAI**.
- **Memory.** The conversation is persisted in `localStorage` (survives reload /
  offline) and prior turns are sent to the LLM for multi-turn context.
- **File/image upload.** `lib/extract.ts` extracts text **in the browser** (PDF via
  `pdfjs-dist`, docx/xlsx/pptx via `fflate` unzip, code/text read directly) — so
  documents work **offline**; the text feeds retrieval (offline) or the LLM
  (online). Images need the vision model (online only).

### 3.2 The AI proxy (`serverless/ai-proxy.js`) — read this before touching the assistant's online path
- A **Cloudflare Worker** holds the API key as a **server-side secret**. The site
  calls the Worker; **no key is ever in the client or the repo** (the public static
  site + GitHub push protection make hardcoding a key both unsafe and impossible).
- The Worker URL (not a secret) is baked in via `DEFAULT_PROXY_URL` in `lib/llm.ts`
  and the repo variable `AI_PROXY_URL` → `NEXT_PUBLIC_AI_PROXY_URL` in the deploy/
  android workflows, so **one key works on the site AND the app with no entry**.
- It is **hardened**: server-side Origin allowlist (403 for others), payload size
  cap, text-field bounds, `max_tokens` cap on every provider, generic errors.
- **Deploying/updating the Worker** (needs the owner's Cloudflare auth, done on
  their machine): run `serverless/deploy.ps1` (Windows) — it copies
  `serverless/ai-proxy.js`, sets the key secret once, and `wrangler deploy`s. **Any
  change to `ai-proxy.js` requires a redeploy.**

### 3.3 Offline / PWA (`scripts/gen-sw.mjs`, `components/ServiceWorkerRegister.tsx`)
- The service worker precaches the **critical shell** (`_next`, icons, search,
  **assistant corpus**, **pdf worker**, both locale homes) on install, so the app —
  including the offline AI — works immediately.
- The **full-site precache** runs in the background on activate but is **guarded by
  `storage.estimate()` + `persist()`** so it never evicts the shell on low-storage
  phones (the Madagascar power/network-cut use case).
- Navigations are **offline-first** (serve cache instantly, refresh in background);
  fallback is localized (fr/en). The update toast / `SKIP_WAITING` flow lives in
  `ServiceWorkerRegister.tsx`.

### 3.4 The playground (`components/Playground.tsx`, `lib/runners.ts`)
- Python (Pyodide), SQLite (sql.js), JS/TS run **in a sandboxed Web Worker** with
  network/storage globals stripped; HTML preview uses an `<iframe sandbox>` without
  `allow-same-origin`. Monaco is **CDN-loaded** (never bundled) and only pulled in
  when the playground opens.

### 3.5 Voice (`components/ReadAloud.tsx`)
- Offline male-voice read-aloud of a lesson via the Web Speech API (device voices).
  Honors `prefers-reduced-motion`.

---

## 4. Common tasks

- **Add/edit a lesson:** declare it in `data/curriculum.ts` (if new), write
  `content/<course>/<lesson>.yaml` per `content/AUTHORING.md`, then
  `npm run content:check <course>` until `✔`. Titles live in curriculum, not the YAML.
- **Turn a source document (PDF/PPTX) into lessons:** read it, add the course/lesson
  entries to `curriculum.ts`, then write the YAML. For scale, fan out one subagent
  per lesson (each reads the source + a sibling reference + AUTHORING.md and
  self-validates with `--check`). **Use the AWS-allowlisted `AKIAIOSFODNN7EXAMPLE`
  and non-real placeholders for secrets** (see §6); offensive material must be
  framed for an authorised lab, and OSINT on real companies/people must be reframed
  to `example.com` + fictional names.
- **Work on the assistant:** edit the `lib/{assistant,answerers,llm,extract}.ts` +
  `components/Assistant.tsx`. If you change `serverless/ai-proxy.js`, redeploy the
  Worker (§3.2).

---

## 5. Deploy & CI/CD

| Workflow | Trigger | Role |
|---|---|---|
| `ci.yml` | push / PR | content validate + typecheck + lint + build + Gitleaks + Trivy |
| `codeql.yml` | push / PR / weekly | CodeQL SAST |
| `deploy.yml` | push `main` | static build → **GitHub Pages** + writes `app-version.json` (OTA pointer) |
| `android.yml` | push `main` | APK + `web-bundle.zip` → GitHub Release (installed app OTA-updates) |

- One-time: **Settings → Pages → Source = GitHub Actions**. Repo is public; site at
  `https://sergiohazary.github.io/DevSecOps-App/`.
- **Flaky-connection pushes** (Madagascar): `git config http.version HTTP/1.1` and a
  smaller/squashed commit push reliably where HTTP/2 gives `RPC failed HTTP 408`.

---

## 6. Rules & gotchas (don't get burned)

- **Never commit a real secret.** The site is public; GitHub push protection blocks
  it. API keys live only in the Worker's `wrangler secret`. Example secrets in
  lessons must be obviously fake (`AKIAIOSFODNN7EXAMPLE`, `sk_live_REDACTED_EXAMPLE_ONLY`).
  If protection ever blocks a push, the secret must be purged from **history**
  (squash/rewrite), not just the latest commit.
- **Don't `git add -A` blindly.** The repo intentionally ignores large/private
  folders (`Doc StackNova/`, `Cybersécurité Tuto/` videos, `data/lessons`, generated
  `public/search` + `public/assistant`, `public/pdf.worker.min.mjs`). `-A` has also
  caught stray working-tree deletions in this project — check `git status` and avoid
  committing an unexpected `D content/...`.
- **`data/lessons`, `public/search`, `public/assistant`, `public/pdf.worker.min.mjs`
  are generated** — never hand-edit; CI rebuilds them.
- **Static export limits:** no server runtime. Anything "online" (the LLM) is a
  direct browser call or goes through the Worker. SEO metadata (canonical,
  hreflang, sitemap) resolves against `NEXT_PUBLIC_SITE_URL` — confirm CI sets it,
  or local builds show `localhost` URLs.
- **`next lint` was removed in Next 16** → lint is `eslint .` with a flat config
  that imports `eslint-config-next/core-web-vitals` + `/typescript` directly
  (FlatCompat breaks with a circular-structure error).
- **Security posture is confirmed good** (no Markdown XSS — react-markdown without
  `rehype-raw`; escaped certificate SVG; server-only Shiki over build-time content;
  sandboxed playground; no bundled key; lazy heavy libs). Keep it that way.

---

## 7. Where things live when you're stuck

- Product overview / install / Android / module-8 ethics disclaimer → `README.md`
- Lesson format, allowed languages, quiz rules → `content/AUTHORING.md`
- The canonical reference lesson → `content/what-is-devsecops/definition.yaml`
- AI proxy deploy → `serverless/README.md` + `serverless/deploy.ps1`

Module 8 (ethical hacking) and all offensive material is **educational/defensive
only** — authorised lab or written permission, never third-party targets. See the
disclaimer in `README.md` §7.
