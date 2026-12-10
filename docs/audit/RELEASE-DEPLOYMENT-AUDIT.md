# Release & Deployment Audit — ForgeStudio 1.0.1

**Auditor:** Agent H — DevOps & Release Engineer  
**Target GitHub Repo:** `https://github.com/agrahri1997/ForgeStudio` (public, MIT)  
**Target Hosting:** Vercel Static Vite SPA (`npm run build` → `dist/`) under `agrahri1997s-projects`

---

## Executive Readiness Summary

| Domain | Baseline Status | Summary of Findings |
| --- | --- | --- |
| **1. Git Repository Readiness** | **ACTION REQUIRED** | No `.git/` exists yet. Repo root MUST be `ForgeStudio-1.0.1-Source` (not outer wrapper). `.gitignore` must add `.vercel`, `.planning`, `*.zip*`, `.env*`, `Thumbs.db`; `scripts/package-source.js` & `package-source.test.ts` must mirror exclusions. |
| **2. GitHub Publication** | **BLOCKED (Pre-Phase 4)** | Blocked on `SECURITY.md` contact (`PENDING FOUNDER ACTION`), `zod` `GHSA-mrhx-c7xc-m3w5` upgrade, and missing `.github/` CI & templates. |
| **3. Build & Packaging Reproducibility** | **FAIL (Baseline)** | **D17:** `vite.config.ts:24` `.pathname` breaks `@/` on Windows. **D22:** `scripts/package-source.js:71` writes Year-2107 DOS timestamps; `package-lock.json` version (`1.0.0`) drifts from `package.json` (`1.0.1`). |
| **4. Vercel Static SPA Deployment** | **READY WITH CONFIG** | Confirmed pure static Vite SPA (`dist/`), zero backend, zero service worker, zero analytics. Requires `vercel.json` for SPA fallback rewrites, asset caching (`immutable` vs `must-revalidate`), and HTTP security headers (`frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`). |

---

## Deployment Configuration Specification (`vercel.json`)

- **Framework:** `vite` · **Install:** `npm ci` · **Build:** `npm run build` (`tsc -b && vite build`) · **Output:** `dist`
- **No Next.js / No Serverless Backend / No Service Worker / No Vercel Analytics or Preview Toolbar** (must stay zero-egress per `AGENTS.md` and `app-shell.spec.ts` privacy checks).
- **Security & Caching Headers:**
  - `/(.*)`: `Content-Security-Policy` (`default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`.
  - `/assets/(.*)`: `Cache-Control: public, max-age=31536000, immutable`
  - `/icons/(.*)`: `Cache-Control: public, max-age=86400`
  - `/(index.html|manifest.webmanifest)?`: `Cache-Control: public, max-age=0, must-revalidate`

---

## Post-Deploy Verification & Rollback Plan

1. **Live Verification:** Check HTTP response headers via `curl -sI` / `Invoke-WebRequest`, verify `0` console errors & `0` external requests, test WebCodecs (`Settings` probe), FSA/Memory export, Workers (`hash`, `watermark`, `gif`), and IndexedDB persistence on Chromium & Firefox.
2. **Rollback:** Because there is zero Service Worker and HTML uses `must-revalidate`, `vercel rollback` / promoting the previous production deployment takes effect immediately on next load (alongside `git revert` on `main` if persistent rollback is needed). Do not roll back across future `SCHEMA_VERSION` / `DB_VERSION` bumps.
