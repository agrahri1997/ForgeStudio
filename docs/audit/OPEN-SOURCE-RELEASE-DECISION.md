# Open-Source Release Decision — ForgeStudio

- **Date**: 2026-12-10
- **Product**: ForgeStudio `1.0.1` (`ForgeStudio-1.0.1-Source`)
- **Owner / Licensor**: ForgeGrow AI
- **Target License**: MIT License ([LICENSE](../../LICENSE))
- **Auditor**: Agent G — Open-Source and License Compliance Engineer

---

## Final Release Decision

**`APPROVED FOR MIT RELEASE`**

---

## Conditions Resolved (C1–C4)

| Condition | Resolution Evidence | Status |
| --- | --- | --- |
| **C1 — Security Contact** | Replaced `PENDING FOUNDER ACTION` hold in [SECURITY.md](../../SECURITY.md) with GitHub Private Vulnerability Reporting (`https://github.com/agrahri1997/ForgeStudio/security/advisories/new`) and `admin@forgegrowai.com` (domain MX verified on Hostinger; Founder note added in `RELEASE-CHECKLIST.md` to confirm inbox routing). | **SATISFIED** |
| **C2 — Accurate Third-Party Notices** | Updated [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) and [LICENSE_AUDIT.md](../research/LICENSE_AUDIT.md) with all 317 lockfile packages (`zod@4.6.7`, `mediabunny@1.66.5` unmodified MPL-2.0 Larger Work without Exhibit B, `lucide-react@1.89.0` ISC + Cole Bemis Feather MIT, `tslib@2.9.1` 0BSD, and dev-only breakdown). | **SATISFIED** |
| **C3 — Executable Form Notices** | Added [`public/THIRD_PARTY_NOTICES.txt`](../../public/THIRD_PARTY_NOTICES.txt) copied verbatim into `dist/THIRD_PARTY_NOTICES.txt` (linked offline in `SettingsView`) satisfying MPL-2.0 §3.2(a) and MIT/ISC attribution in hosted static deployments. | **SATISFIED** |
| **C4 — Governance & CI Hygiene** | Added [CODE_OF_CONDUCT.md](../../CODE_OF_CONDUCT.md), [CHANGELOG.md](../../CHANGELOG.md), `.github/` issue/PR templates, CI workflow, Dependabot config, updated [CONTRIBUTING.md](../../CONTRIBUTING.md) with inbound=outbound MIT terms, and synced `package-lock.json` to `1.0.1`. | **SATISFIED** |

## Summary

All 317 installed packages (`62` runtime, `255` dev / devOptional) use verified MIT, ISC, Apache-2.0, BSD-2/3-Clause, 0BSD, BlueOak-1.0.0, CC-BY-4.0 (dev-only), or Larger-Work-compatible MPL-2.0 (`mediabunny@1.66.5`, unmodified). Zero GPL, AGPL, LGPL, proprietary, or unknown licenses remain, and first-party ownership belongs to ForgeGrow AI. Publishing the source tree publicly under MIT is legally and technically supportable.
