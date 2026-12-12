# Security Policy

ForgeStudio is a local-first creative workspace owned and maintained by **ForgeGrow AI** under the MIT License. All media decoding, editing, rendering, hashing, and encoding run strictly inside the user's browser with zero backend servers, zero accounts, zero analytics, and zero external network uploads.

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.3.x` (`main`) | Yes |
| `1.0.x – 1.2.x` | Security fixes only (`upgrade to 1.3.x recommended`) |
| `< 1.0.0` | No |

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities in public GitHub issues or pull requests.

1. **Preferred — GitHub Private Vulnerability Reporting:**  
   Submit a confidential advisory directly at:  
   <https://github.com/agrahri1997/ForgeStudio/security/advisories/new>
2. **Direct Maintainer Email:**  
   Send encrypted or plaintext details to **admin@forgegrowai.com** with `[ForgeStudio Security]` in the subject line.

### What to Include

- Vulnerability class and affected file/module (e.g., ZIP archive parser, media header preflight, project manifest import, worker protocol, CSP/HTTP headers).
- Minimal reproduction steps or sample malformed input (without confidential third-party media).
- Observed vs. expected security impact (e.g., browser hang/OOM, quota bypass, path traversal, script execution, unintended network egress).

### Response Commitments

- **Acknowledgement:** Within **48 hours** of receipt.
- **Initial triage & severity assessment:** Within **5 business days**.
- **Fix & coordinated disclosure:** Maintainers will target remediations for critical/high issues prior to advisory publication and credit reporters unless anonymity is requested.

## Security Scope

In-scope security surfaces include:
- Untrusted local media imports (`image/*`, `video/*`, `audio/*`, renamed SVG/HTML payloads).
- Untrusted `.forgestudio.zip` / `.json` project bundle imports (`src/engine/zip/hardened.ts`, `src/engine/projects/io.ts`, `src/engine/projects/schema.ts`).
- Strict local-first privacy guarantees (`connect-src 'self' blob: data:`, zero external requests).
- Static hosting HTTP security headers (`vercel.json`) and browser CSP (`vite.config.ts`).
- Worker isolation and cancellation / resource exhaustion defenses.
