#!/usr/bin/env node
/**
 * ForgeStudio — Static SEO Route Prerenderer (Phases 1 & 2).
 *
 * Emits 6 standalone, zero-JS, strict-CSP HTML landing pages into `dist/<slug>.html`
 * sharing the ForgeStudio Earthy Minimal light/dark design tokens and a unified
 * Schema.org entity graph referencing `https://www.forgegrowai.com/#organization`.
 *
 * Zero bytes are added to the Home SPA critical path (`Tier 1` / `Tier 1b`).
 * Zero external runtime network requests are issued.
 *
 * Usage: node scripts/prerender-seo.mjs  (wired into `npm run build`)
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const ORIGIN = 'https://studio.forgegrowai.com'
const ORG_ID = 'https://www.forgegrowai.com/#organization'
const SOFTWARE_ID = `${ORIGIN}/#software`
const EDGE_ADDON_URL = 'https://microsoftedge.microsoft.com/addons/detail/jekojadjbnfkpligiiddpahkdnhfooio'
const GITHUB_URL = 'https://github.com/agrahri1997/ForgeStudio'
const LICENSE_URL = `${GITHUB_URL}/blob/main/LICENSE`
const FORGEGROW_HOME = 'https://www.forgegrowai.com/'
const FORGEGROW_PRODUCTS = 'https://www.forgegrowai.com/products'
const SOCIAL_IMAGE = `${ORIGIN}/icons/social-preview.png`

const CSP_PROD =
  "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' blob: data:; worker-src 'self' blob:; base-uri 'self'; form-action 'self'; object-src 'none'"

export const SOFTWARE_ALTERNATE_NAMES = [
  'ForgeStudio',
  'Forge Studio',
  'ForgeStudio AI',
  'ForgeStudio Companion',
]

export const SOFTWARE_SAME_AS = [GITHUB_URL, EDGE_ADDON_URL]

export const SEO_ROUTES = [
  {
    slug: 'gemini-watermark-remover',
    shortLabel: 'Gemini & Veo Watermark Remover',
    title: 'Gemini & Veo Watermark Remover (Local, 0 Uploads) — ForgeStudio',
    description:
      'Clean visible Gemini and Veo corner marks on your own or authorized images and videos locally in your browser with 0 uploads using WebGL2, Canvas2D, and WebCodecs.',
    h1: 'Local Gemini & Veo Visible Watermark Remover',
    badge: 'Authorized Assets Only · 0 Uploads · MIT Open Source',
    aeoAnswer:
      'ForgeStudio removes visible Gemini and Veo corner marks from images and videos you own or are authorized to edit, running 100% locally in your browser via optical reverse alpha-blending and WebCodecs. Files never leave your device, no account is required, and invisible SynthID or C2PA provenance signals are never altered.',
    primaryCta: { label: 'Launch Watermark Studio (Free)', href: '/' },
    secondaryCta: { label: 'Install Edge Extension (v1.3.1)', href: '/extension' },
    notice: {
      title: 'Authorized Use & Provenance Scope',
      body: 'Watermark Studio is strictly designed for user-owned or authorized media cleanup of visible corner marks. It performs local pixel restoration only and never removes, bypasses, or alters invisible cryptographic or imperceptible provenance signals such as SynthID or C2PA.',
    },
    highlights: [
      {
        title: 'Optical Reverse Alpha-Blending',
        body: 'Isolates visible corner sparkle geometry pixel-by-pixel via algebraic reverse alpha-blending (star-alpha.ts) instead of smearing surrounding detail with blurry boxes.',
      },
      {
        title: '4 Cleanup Finishes + 4× Corner Loupe',
        body: 'Switch between Balanced, Optical, Textured, and Smooth finishes, inspect pixel edges with the 4× Corner Loupe, and verify with a draggable Original vs. Cleaned split slider.',
      },
      {
        title: 'Images & MP4/WebM Video Locally',
        body: 'Clean single images, batch ZIP exports, or WebCodecs MP4/WebM videos through the shared local compositor with synchronized side-by-side playback and 0 server uploads.',
      },
      {
        title: 'Honest Limits & Privacy Guard',
        body: 'Supports images up to 50 MB / 40 MP / 8192 px and streamed videos up to 2 GB under strict CSP (default-src \'self\') verified by automated zero-egress Playwright tests.',
      },
    ],
    specs: [
      ['Engine', 'star-alpha.ts reverse alpha-blending + Balanced 2px H.264 rim polish + Guided/Manual Diffusion & Patch Match'],
      ['Media Supported', 'PNG, JPEG, WebP images (up to 40 MP) and MP4/WebM videos via local WebCodecs'],
      ['Privacy Model', '0 uploads, 0 accounts, 0 third-party requests, strict CSP (default-src \'self\')'],
      ['Provenance Policy', 'Visible corner marks on user-owned or authorized assets only; invisible SynthID & C2PA untouched'],
    ],
    faqs: [
      {
        q: 'How does ForgeStudio remove visible Gemini or Veo corner marks without uploading files?',
        a: 'Open ForgeStudio in your browser, drop your image or video into Watermark Studio, confirm you own or have permission to edit the asset, let the local star-alpha solver reconstruct the visible corner region, and export locally with zero server uploads.',
      },
      {
        q: 'Does ForgeStudio remove invisible SynthID or C2PA watermarks?',
        a: 'No. ForgeStudio only cleans visible corner marks on user-owned or authorized assets. It never removes, strips, or bypasses invisible SynthID or C2PA provenance metadata.',
      },
      {
        q: 'Which browsers and file formats are supported?',
        a: 'ForgeStudio runs in modern desktop and mobile browsers (Chrome, Edge, Brave, Firefox, Safari) for PNG, JPEG, and WebP images, plus WebCodecs-accelerated MP4 and WebM video cleanup in Chromium-based browsers.',
      },
      {
        q: 'Can I clean visible watermarks with a single click from my browser toolbar?',
        a: 'Yes. The ForgeStudio Companion v1.3.1 Microsoft Edge Add-on shares the same local star-alpha engine with zero <all_urls> host permissions and zero uploads.',
      },
    ],
  },
  {
    slug: 'local-video-editor',
    shortLabel: 'Local Browser Video Editor',
    title: 'Local Browser Video Editor (WebCodecs, 0 Uploads) — ForgeStudio',
    description:
      'Edit MP4 and WebM video privately on-device in your browser with WebCodecs timeline editing, Spring Zoom keyframes, ITU-R BS.1770 loudness normalization, and 0 uploads.',
    h1: '100% On-Device Browser Video Editor',
    badge: 'WebCodecs Timeline · ITU-R BS.1770 DSP · 0 Uploads',
    aeoAnswer:
      'ForgeStudio is a free, MIT open-source browser video editor that decodes, composites, and exports MP4 and WebM timelines 100% on your device using WebCodecs and WebGL2. There are zero cloud uploads, zero export watermarks, and built-in ITU-R BS.1770 audio loudness normalization with verified re-decoded outputs.',
    primaryCta: { label: 'Open Video Studio (Free)', href: '/' },
    secondaryCta: { label: 'Explore CLI & MCP Automation', href: '/cli-mcp' },
    highlights: [
      {
        title: 'Multi-Clip Timeline & NLE Shortcuts',
        body: 'Import MP4, WebM, MOV, or M4V clips up to 2 GB streamed, trim and split clips with keyboard shortcuts (Space, J/K/L, S), and preview through the exact drawVideoFrame() export compositor.',
      },
      {
        title: 'Spring Zoom Keyframes & Captions',
        body: 'Create smooth product-demo zoom focus ramps, import or export .srt subtitles, and keep every frame synchronized between preview and final render.',
      },
      {
        title: 'Broadcast-Grade Audio DSP',
        body: 'Normalize tracks with two-pass ITU-R BS.1770 integrated loudness (-14, -16, or -23 LUFS), a 4×-oversampled -1.0 dBTP true-peak limiter, and undoable RMS silence trimming.',
      },
      {
        title: 'Pre-Export QA Gate & Disk Streaming',
        body: 'Run frozen-frame and dimension checks before export, stream large renders directly to disk via File System Access API (up to 8K / 30 min), and verify outputs with verifyOutput().',
      },
    ],
    specs: [
      ['Compositor', 'Shared WebGL2 → Canvas2D drawVideoFrame() pipeline (Preview = Export)'],
      ['Audio DSP', 'Two-pass ITU-R BS.1770 (-14 / -16 / -23 LUFS), 4× true-peak limiter (-1.0 dBTP), RMS silence trim'],
      ['Export Caps', 'Up to 8K (7680×4320), 30 min duration, disk-streamed or bounded 512 MB memory fallback'],
      ['Privacy & License', 'MIT open-source, 0 uploads, 0 accounts, 0 external network requests'],
    ],
    faqs: [
      {
        q: 'Does ForgeStudio upload my video clips to a cloud server for rendering?',
        a: 'No. All video decoding, timeline compositing, audio loudness normalization, and MP4/WebM encoding run locally in your browser using WebCodecs and Web Workers.',
      },
      {
        q: 'Does ForgeStudio add a watermark or restrict export resolution?',
        a: 'No. ForgeStudio is MIT open-source and completely free, with no watermark, no account wall, and local export support up to 8K (7680×4320) and 30 minutes.',
      },
      {
        q: 'How does ForgeStudio keep preview and exported video identical?',
        a: 'Both live preview and final export render frames through the same drawVideoFrame() compositor, and every finished export is re-decoded by verifyOutput() before download.',
      },
      {
        q: 'Are my projects saved if I close the browser tab?',
        a: 'Yes. Projects, media assets, and thumbnails are persisted locally in your browser\'s IndexedDB database with crash-recovery checkpoints, and you can wipe all local data in one click from Settings.',
      },
    ],
  },
  {
    slug: 'gif-maker',
    shortLabel: 'Local Browser GIF Maker',
    title: 'Local Browser GIF Maker & Video-to-GIF Converter — ForgeStudio',
    description:
      'Convert video clips or image sequences into crisp animated GIFs locally in your browser. Off-main-thread Web Worker encoding, Bayer dithering, and 0 uploads.',
    h1: 'Local Browser GIF Maker & Converter',
    badge: 'Off-Main-Thread Worker · Bayer Dithering · 0 Uploads',
    aeoAnswer:
      'ForgeStudio GIF Maker turns video clips or multi-image sequences into lightweight animated GIFs directly inside your browser with zero uploads. Reorder frames with touch-safe controls, tune per-frame delays, apply Bayer dithering, and encode off the main thread in a dedicated Web Worker.',
    primaryCta: { label: 'Open GIF Maker (Free)', href: '/' },
    secondaryCta: { label: 'Try Local Video Editor', href: '/local-video-editor' },
    highlights: [
      {
        title: 'Video-to-GIF & Image Sequences',
        body: 'Extract frames directly from local MP4/WebM clips or import multiple PNG, JPEG, and WebP frames to build README demos, bug reports, and UI walkthroughs.',
      },
      {
        title: 'Frame-Strip & Timing Control',
        body: 'Reorder frames safely on desktop or touch screens, set per-frame durations, configure infinite or bounded loops, and scale output dimensions cleanly.',
      },
      {
        title: 'Off-Main-Thread Worker Encoding',
        body: 'Palette quantization, Bayer dithering, and deterministic GIF encoding execute inside gif.worker.ts so your browser tab stays responsive during export.',
      },
      {
        title: 'Verified, Bounded Output',
        body: 'Enforces honest browser caps (up to 900 frames, 1280 px max side, 60 seconds) and re-decodes every encoded GIF via verifyOutput() before saving.',
      },
    ],
    specs: [
      ['Encoder', 'Deterministic gifenc palette + Bayer dithering in dedicated ES module Web Worker (gif.worker.ts)'],
      ['Input Sources', 'Multi-image import (PNG, JPEG, WebP) or frame extraction from local video clips'],
      ['Enforced Limits', 'Up to 900 frames, 1280 px max side, 60 s duration'],
      ['Privacy Model', '100% local execution, 0 uploads, 0 tracking'],
    ],
    faqs: [
      {
        q: 'Is my screen recording or product demo uploaded when converting to GIF?',
        a: 'No. Frame extraction, palette quantization, and GIF encoding run completely inside your browser with zero server uploads or external network calls.',
      },
      {
        q: 'What are the maximum GIF size and frame limits?',
        a: 'ForgeStudio enforces explicit, predictable browser limits of up to 900 frames, 1280 px maximum side length, and 60 seconds duration so exports stay fast and never crash your tab.',
      },
      {
        q: 'Can I control frame order and individual frame timing?',
        a: 'Yes. You can reorder frames in the frame strip, adjust per-frame delay in milliseconds, set loop count, and resize dimensions before encoding.',
      },
      {
        q: 'Does GIF encoding freeze my browser while running?',
        a: 'No. GIF encoding runs off the main thread in a dedicated ES module Web Worker (gif.worker.ts) and supports cancellation.',
      },
    ],
  },
  {
    slug: 'image-studio',
    shortLabel: 'On-Device Image Studio',
    title: 'On-Device Image Studio — Crop, Color, Blur & Annotations — ForgeStudio',
    description:
      'Private browser image editor for cropping, color adjustments, WebGPU/WebGL2 enhance, blur/mosaic PII redaction, and screenshot annotations. 0 uploads, up to 40 MP.',
    h1: 'On-Device Image Editor & Screenshot Annotation Studio',
    badge: 'Up to 40 MP · PII Blur Redaction · 0 Uploads',
    aeoAnswer:
      'ForgeStudio Image Studio is a zero-upload browser image editor for cropping, EXIF-safe rotation, color grading, tiled sharpen/denoise enhancement, and screenshot annotations. Redact sensitive PII with blur or mosaic layers and export verified PNG, WebP, or JPEG files up to 40 MP privately on your device.',
    primaryCta: { label: 'Open Image Studio (Free)', href: '/' },
    secondaryCta: { label: 'Try Watermark Studio', href: '/gemini-watermark-remover' },
    highlights: [
      {
        title: 'Screenshot Annotations & PII Redaction',
        body: 'Add arrows, callout shapes, crisp text labels, and irreversible blur or mosaic redaction regions to protect emails, tokens, and customer data in docs and bug reports.',
      },
      {
        title: 'Crop, 8-Orientation EXIF & Color Controls',
        body: 'Handle all 8 EXIF orientations accurately, crop with presets, rotate or flip, and tune exposure, contrast, saturation, warmth, sharpness, and vignette.',
      },
      {
        title: 'WebGPU / WebGL2 / CPU Tiled Enhance',
        body: 'Run tiled sharpen and denoise enhancement with a live Before/After split slider backed by a unified renderImageDoc() pipeline so preview always matches export.',
      },
      {
        title: 'Verified Lossless & Modern Exports',
        body: 'Export PNG, WebP, or JPEG up to 40 MP (8192 px max side, 50 MB import cap), with every output re-decoded by verifyImageBlob() before download.',
      },
    ],
    specs: [
      ['Renderer', 'Unified renderImageDoc() pipeline + WebGPU WGSL / WebGL2 / CPU tiled enhance'],
      ['Annotations', 'Layered text, arrows, shapes, image overlays, and blur/mosaic PII redaction'],
      ['Image Limits', 'Up to 50 MB import, 40 MP render output, 8192 px max side'],
      ['Output Formats', 'PNG (lossless/transparent), WebP, and JPEG verified via verifyImageBlob()'],
    ],
    faqs: [
      {
        q: 'Is ForgeStudio Image Studio safe for redacting sensitive screenshots?',
        a: 'Yes. Because 100% of image decoding, blur/mosaic redaction, and export runs locally in your browser with zero uploads and strict CSP, sensitive screenshots never leave your machine.',
      },
      {
        q: 'What image formats and resolutions are supported?',
        a: 'ForgeStudio imports PNG, JPEG, and WebP images up to 50 MB, 40 megapixels, and 8192 px per side, with accurate 8-orientation EXIF handling and verified PNG, WebP, or JPEG export.',
      },
      {
        q: 'Does Image Studio require an account or subscription?',
        a: 'No. ForgeStudio is MIT open-source and free to use in your browser with no account, watermark, or export cap.',
      },
      {
        q: 'How does the tiled WebGPU enhance feature work?',
        a: 'When your browser supports WebGPU, ForgeStudio accelerates tiled sharpen and denoise passes via WGSL compute shaders, falling back seamlessly to WebGL2 or CPU with matching output.',
      },
    ],
  },
  {
    slug: 'extension',
    shortLabel: 'Edge & Chrome Extension',
    title: 'ForgeStudio Companion v1.3.1 — Microsoft Edge Add-on & MV3 Extension',
    description:
      'Install the live ForgeStudio Companion v1.3.1 Microsoft Edge Add-on for 1-click local visible watermark cleanup and PNG/WebP/JPEG conversion. Least-privilege MV3, 0 uploads.',
    h1: 'ForgeStudio Companion — Least-Privilege Browser Extension',
    badge: 'Live on Microsoft Edge Add-ons (v1.3.1) · Manifest V3 · 0 Uploads',
    aeoAnswer:
      'ForgeStudio Companion v1.3.1 is the live Microsoft Edge Add-on for one-click local visible watermark cleanup and instant PNG, WebP, or JPEG conversion directly from your browser toolbar. Built on Manifest V3 with zero <all_urls> host permissions, it shares ForgeStudio\'s MIT star-alpha engine with zero uploads.',
    primaryCta: { label: 'Install from Microsoft Edge Add-ons', href: EDGE_ADDON_URL, external: true },
    secondaryCta: { label: 'Open ForgeStudio Web App', href: '/' },
    highlights: [
      {
        title: 'Live on Microsoft Edge Add-ons (v1.3.1)',
        body: 'Install directly from the official Microsoft Edge Add-ons store in one click, or load the open-source v2.0.0 unpacked build on Chrome, Edge, or Brave from GitHub Releases.',
      },
      {
        title: 'Least-Privilege Manifest V3 Architecture',
        body: 'Requests only contextMenus, downloads, and storage permissions — zero <all_urls> host access, zero activeTab scraping, zero remote scripts, and zero analytics.',
      },
      {
        title: 'Shared Local Watermark Cleanup Engine',
        body: 'Reuses ForgeStudio\'s exact star-alpha.ts optical reverse alpha-blending engine with Balanced, Optical, Textured, and Smooth finishes plus Cleaned/Original/Split preview for user-owned assets.',
      },
      {
        title: 'Instant Local Format Conversion & Resize',
        body: 'Convert between PNG, WebP, and JPEG and apply max-width resizing locally inside the isolated 51.2 KB extension popup with pre-decode 40 MP safety guards.',
      },
    ],
    specs: [
      ['Edge Add-ons Store', 'Live — ForgeStudio Companion v1.3.1 (ID: jekojadjbnfkpligiiddpahkdnhfooio)'],
      ['Manifest & Permissions', 'Manifest V3 · contextMenus, downloads, storage ONLY (no <all_urls>, no activeTab)'],
      ['CSP & Network', 'script-src \'self\'; object-src \'self\'; · 0 external network requests verified in Playwright'],
      ['Source & Unpacked', 'MIT open-source in extensions/chrome/ · 51.2 KB bundle · v2.0.0 ZIP on GitHub Releases'],
    ],
    faqs: [
      {
        q: 'Where can I install ForgeStudio Companion right now?',
        a: 'ForgeStudio Companion v1.3.1 is live on the Microsoft Edge Add-ons store (ID: jekojadjbnfkpligiiddpahkdnhfooio). Chrome and Brave users can also download the MIT v2.0.0 unpacked extension ZIP from GitHub Releases.',
      },
      {
        q: 'What browser permissions does ForgeStudio Companion request?',
        a: 'Only three least-privilege permissions: contextMenus (for right-click image actions), downloads (to save your cleaned or converted image), and storage (for local popup theme preference). It never requests <all_urls> or activeTab.',
      },
      {
        q: 'Does the extension send images or browsing data to any server?',
        a: 'No. Every image cleanup and format conversion runs locally inside the extension popup with zero external network requests, enforced by Manifest V3 CSP and verified by Playwright privacy tests.',
      },
      {
        q: 'How is the extension related to the ForgeStudio web app?',
        a: 'Both share the exact same MIT open-source star-alpha.ts cleanup engine and pre-decode image safety limits. Use the extension for quick 1-click image cleanup and conversion, or launch the web app for video, GIF, and multi-layer image editing.',
      },
    ],
  },
  {
    slug: 'cli-mcp',
    shortLabel: 'CLI & MCP Runtime',
    title: 'Local Creative Automation Runtime — CLI & 10-Tool MCP Server — ForgeStudio',
    description:
      'Automate local media pipelines with ForgeStudio\'s shipped Node ffmpeg CLI, hardened 10-tool stdio MCP server, and declarative .fsrecipe.json workflows — with clear shipped vs. roadmap scope.',
    h1: 'ForgeStudio Local Creative Automation Runtime (CLI & MCP)',
    badge: 'Shipped in v2.0.0 · 10-Tool Stdio MCP · Honest Scope',
    aeoAnswer:
      'ForgeStudio v2.0.0 ships a local Node.js ffmpeg CLI, a hardened 10-tool stdio MCP server confined to FORGESTUDIO_WORKSPACE, and Zod-validated declarative recipes (.fsrecipe.json, .fstemplate.json, .fsreport.html) for repeatable media automation. Every operation runs on your own machine with clear separation between shipped features and roadmap items.',
    primaryCta: { label: 'Launch ForgeStudio Web Hub', href: '/' },
    secondaryCta: { label: 'Inspect Source on GitHub', href: GITHUB_URL, external: true },
    shippedVsRoadmap: {
      shipped: [
        'Local Node.js CLI (dist-cli/forgestudio.mjs) with native async ffmpeg packs: social-vertical-pack, social-square-pack, social-landscape-pack, and saas-demo-pack',
        'Hardened 10-tool local stdio MCP server (dist-mcp/forgestudio-mcp.mjs) with FORGESTUDIO_WORKSPACE path containment, strict Zod v4 schemas, SHA-256 manifest pinning, and cancellable jobs',
        'Declarative open JSON schemas (.fstemplate.json, .fsrecipe.json, .fsprofile.json, .fsproject.json, .fsreport.json) and printable .fsreport.html Client QA Certificates',
        '1-click GitHub Actions CI template export (forgestudio-qa.yml) and forgestudio-mcp.json client config export from the web hub',
        'Browser-side Batch Runner & Cmd/Ctrl+K command palette with zero-egress CSP enforcement',
      ],
      roadmap: [
        'Published npm registry packages (`npx forgestudio` / `npx forgestudio-mcp`) — currently built from repository checkout (`npm run build:cli` & `npm run build:mcp`)',
        'Signed standalone cross-platform CLI binaries (Windows/macOS/Linux without local Node setup)',
        'Additional community recipe packs and plugin-extensible subtitle/codec presets',
        'Optional authenticated remote runner transport outside the zero-egress hosted web shell',
      ],
    },
    highlights: [
      {
        title: 'Hardened 10-Tool Stdio MCP Server',
        body: 'Exposes list_workspace, inspect_media, get_capabilities, validate_recipe, get_job_status, get_report, create_project, run_recipe, export_media, and cancel_job with readOnlyHint annotations and workspace sandboxing.',
      },
      {
        title: 'Declarative Recipes & QA Certificates',
        body: 'Define repeatable transforms in .fsrecipe.json, verify inputs/outputs with SHA-256 provenance, and emit machine-readable .fsreport.json plus printable .fsreport.html Client QA Certificates.',
      },
      {
        title: 'Native Async FFmpeg CLI',
        body: 'Build dist-cli/forgestudio.mjs from the MIT repository to execute local batch renders and social/demo export packs with AbortSignal cancellation and deterministic validation.',
      },
      {
        title: 'Zero-Egress Web Core Preserved',
        body: 'The hosted web app at studio.forgegrowai.com stays locked to connect-src \'self\' blob: data: with 0 external requests; local CLI and stdio MCP run strictly inside your developer environment.',
      },
    ],
    specs: [
      ['Shipped CLI Entry', 'dist-cli/forgestudio.mjs (`npm run build:cli` · requires Node 20+ & local ffmpeg)'],
      ['Shipped MCP Entry', 'dist-mcp/forgestudio-mcp.mjs (`npm run build:mcp` · 10 strict Zod tools over stdio)'],
      ['Security Boundary', 'FORGESTUDIO_WORKSPACE path containment, Zod v4 jitless validation, explicit overwrite confirmation'],
      ['Distribution Status', 'Shipped via MIT GitHub repo checkout; npm & standalone signed binaries are roadmap items'],
    ],
    faqs: [
      {
        q: 'Are the ForgeStudio CLI and MCP server already shipped or only planned?',
        a: 'Both are shipped in ForgeStudio v2.0.0 inside the MIT GitHub repository (buildable via `npm run build:cli` and `npm run build:mcp` with unit and security test coverage). Published npm registry packages and signed standalone binaries remain on the roadmap.',
      },
      {
        q: 'What tools does the ForgeStudio MCP server expose?',
        a: 'It exposes exactly 10 strict Zod-validated tools over stdio: list_workspace, inspect_media, get_capabilities, validate_recipe, get_job_status, get_report, create_project, run_recipe, export_media, and cancel_job.',
      },
      {
        q: 'How does the MCP server protect local files?',
        a: 'Every path argument is validated and confined to the approved FORGESTUDIO_WORKSPACE root, destructive or overwrite actions require explicit confirmation flags, and long-running jobs support cancellation.',
      },
      {
        q: 'Does using the web app at studio.forgegrowai.com require installing the CLI or MCP server?',
        a: 'No. The web studio runs 100% in your browser with zero installation. The CLI and MCP server are optional local developer tools for automated batch pipelines and AI-agent workflows.',
      },
    ],
  },
]

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Serialize JSON-LD safely for inline `<script type="application/ld+json">`
 * by escaping `<` to `\u003c` (prevents `</script>` breakouts / XSS).
 */
export function safeJsonLd(obj) {
  return JSON.stringify(obj, null, 2).replace(/</g, '\\u003c')
}

export function buildRouteJsonLd(route) {
  const canonicalUrl = `${ORIGIN}/${route.slug}`
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareApplication',
        '@id': SOFTWARE_ID,
        name: 'ForgeStudio',
        alternateName: SOFTWARE_ALTERNATE_NAMES,
        url: `${ORIGIN}/`,
        installUrl: EDGE_ADDON_URL,
        sameAs: SOFTWARE_SAME_AS,
        applicationCategory: 'MultimediaApplication',
        operatingSystem: 'Web, Chrome, Edge, Android, iOS',
        softwareVersion: '2.0.0',
        isAccessibleForFree: true,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        license: LICENSE_URL,
        author: { '@id': ORG_ID },
        publisher: { '@id': ORG_ID },
        description: route.description,
      },
      {
        '@type': 'WebPage',
        '@id': `${canonicalUrl}#webpage`,
        url: canonicalUrl,
        name: route.title,
        description: route.description,
        isPartOf: { '@id': `${ORIGIN}/#software` },
        about: { '@id': SOFTWARE_ID },
        publisher: { '@id': ORG_ID },
        breadcrumb: { '@id': `${canonicalUrl}#breadcrumb` },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${canonicalUrl}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'ForgeGrow AI',
            item: FORGEGROW_HOME,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'ForgeStudio',
            item: `${ORIGIN}/`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: route.shortLabel,
            item: canonicalUrl,
          },
        ],
      },
      {
        '@type': 'FAQPage',
        '@id': `${canonicalUrl}#faq`,
        mainEntity: route.faqs.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
    ],
  }
}

const SHARED_CSS = `
:root {
  --topbar-bg: #14281d;
  --topbar-fg: #faf7f1;
  --topbar-muted: #b6c7bc;
  --topbar-border: rgba(255, 255, 255, 0.14);
  --bg: #faf7f1;
  --surface: #ffffff;
  --surface-muted: #f3ede3;
  --fg: #26201a;
  --heading: #14281d;
  --muted: #5c5347;
  --border: #e6ddd0;
  --primary: #c7401a;
  --primary-hover: #a83514;
  --primary-fg: #fff8f4;
  --accent-link: #a83514;
  --sage: #2f5233;
  --sage-soft: #e8f0e4;
  --warn-bg: #fbf1df;
  --warn-fg: #6b3105;
  --warn-border: #d9a45b;
}
@media (prefers-color-scheme: dark) {
  :root {
    --topbar-bg: #0f1f17;
    --topbar-fg: #f3ede4;
    --topbar-muted: #9cb2a4;
    --topbar-border: rgba(255, 255, 255, 0.12);
    --bg: #171310;
    --surface: #231e19;
    --surface-muted: #1f1a15;
    --fg: #f3ede4;
    --heading: #faf6f0;
    --muted: #b5aa9a;
    --border: #38312a;
    --primary: #ff6b3d;
    --primary-hover: #ff8259;
    --primary-fg: #171310;
    --accent-link: #ffa07d;
    --sage: #86c896;
    --sage-soft: #1a2d21;
    --warn-bg: #2c2114;
    --warn-fg: #ffd29d;
    --warn-border: #7a5220;
  }
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  line-height: 1.6;
}
a { color: var(--accent-link); text-underline-offset: 2px; }
a:focus-visible, summary:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
  border-radius: 4px;
}
.topbar {
  background: var(--topbar-bg);
  color: var(--topbar-fg);
  border-bottom: 1px solid var(--topbar-border);
}
.topbar-inner {
  max-width: 1040px;
  margin: 0 auto;
  padding: 0.75rem 1.25rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 0.625rem;
  color: var(--topbar-fg);
  text-decoration: none;
  font-weight: 700;
  font-size: 1rem;
}
.brand img { border-radius: 8px; display: block; }
.brand-sub {
  color: var(--topbar-muted);
  font-size: 0.8rem;
  font-weight: 500;
  text-decoration: none;
}
.brand-sub:hover { color: var(--topbar-fg); text-decoration: underline; }
.topbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; }
.wrap {
  max-width: 1040px;
  margin: 0 auto;
  padding: 1.75rem 1.25rem 3rem;
}
.breadcrumbs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.84rem;
  color: var(--muted);
  margin: 0 0 1.25rem;
  padding: 0;
  list-style: none;
}
.breadcrumbs li + li::before { content: "/"; margin-right: 0.4rem; opacity: 0.7; }
.hero {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 1.75rem;
  margin-bottom: 1.5rem;
}
.badge {
  display: inline-block;
  background: var(--sage-soft);
  color: var(--sage);
  font-size: 0.78rem;
  font-weight: 600;
  padding: 0.25rem 0.65rem;
  border-radius: 999px;
  margin-bottom: 0.75rem;
}
h1 {
  margin: 0 0 0.85rem;
  color: var(--heading);
  font-size: clamp(1.55rem, 3.2vw, 2.2rem);
  line-height: 1.2;
  letter-spacing: -0.015em;
}
.aeo-answer {
  margin: 0 0 1.25rem;
  font-size: 1.02rem;
  color: var(--fg);
  max-width: 72ch;
}
.cta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: center;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  padding: 0.65rem 1.15rem;
  border-radius: 9px;
  font-size: 0.92rem;
  font-weight: 600;
  text-decoration: none;
  border: 1px solid transparent;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.btn-primary {
  background: var(--primary);
  color: var(--primary-fg);
}
.btn-primary:hover { background: var(--primary-hover); }
.btn-outline {
  background: transparent;
  color: var(--heading);
  border-color: var(--border);
}
.btn-outline:hover { background: var(--surface-muted); }
.btn-topbar {
  background: var(--primary);
  color: var(--primary-fg);
  padding: 0.45rem 0.9rem;
  font-size: 0.84rem;
}
.btn-topbar:hover { background: var(--primary-hover); }
.notice {
  background: var(--warn-bg);
  color: var(--warn-fg);
  border: 1px solid var(--warn-border);
  border-radius: 12px;
  padding: 1rem 1.25rem;
  margin-bottom: 1.5rem;
  font-size: 0.92rem;
}
.notice strong { display: block; margin-bottom: 0.25rem; }
h2 {
  color: var(--heading);
  font-size: 1.25rem;
  margin: 2rem 0 0.85rem;
  line-height: 1.3;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 1rem;
}
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 1.15rem;
}
.card h3 {
  margin: 0 0 0.4rem;
  color: var(--heading);
  font-size: 1rem;
}
.card p { margin: 0; font-size: 0.91rem; color: var(--muted); }
.split-status {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 1rem;
  margin-top: 0.5rem;
}
.status-list {
  margin: 0.5rem 0 0;
  padding-left: 1.15rem;
  font-size: 0.91rem;
  color: var(--fg);
}
.status-list li { margin-bottom: 0.45rem; }
.specs {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
  font-size: 0.91rem;
}
.specs th, .specs td {
  text-align: left;
  padding: 0.75rem 1rem;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.card, .hero, .faq-item, .notice {
  overflow-wrap: anywhere;
}
.specs tr:last-child th, .specs tr:last-child td { border-bottom: none; }
.specs th {
  width: 30%;
  color: var(--heading);
  background: var(--surface-muted);
  font-weight: 600;
}
.faq-list { display: flex; flex-direction: column; gap: 0.75rem; }
.faq-item {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 0.95rem 1.15rem;
}
.faq-item summary {
  cursor: pointer;
  font-weight: 600;
  color: var(--heading);
  font-size: 0.96rem;
}
.faq-item p { margin: 0.6rem 0 0; font-size: 0.92rem; color: var(--fg); }
.crosslinks {
  margin-top: 2.25rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--border);
}
.link-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
  list-style: none;
  padding: 0;
  margin: 0.75rem 0 0;
}
.link-pills a {
  display: inline-block;
  padding: 0.4rem 0.75rem;
  border-radius: 8px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: 0.85rem;
  font-weight: 500;
  text-decoration: none;
  color: var(--heading);
}
.link-pills a:hover { background: var(--surface-muted); border-color: var(--primary); }
footer {
  margin-top: 2rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--border);
  font-size: 0.84rem;
  color: var(--muted);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
}
footer nav { display: flex; flex-wrap: wrap; gap: 1rem; }
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; animation: none !important; }
}
`.trim()

function renderRouteHtml(route) {
  const canonicalUrl = `${ORIGIN}/${route.slug}`
  const jsonLd = safeJsonLd(buildRouteJsonLd(route))
  const otherRoutes = SEO_ROUTES.filter((r) => r.slug !== route.slug)

  const secondaryCtaHtml = route.secondaryCta
    ? `<a class="btn btn-outline" href="${escapeHtml(route.secondaryCta.href)}"${
        route.secondaryCta.external ? ' target="_blank" rel="noopener noreferrer"' : ''
      }>${escapeHtml(route.secondaryCta.label)}</a>`
    : ''

  const noticeHtml = route.notice
    ? `<aside class="notice" aria-label="${escapeHtml(route.notice.title)}">
        <strong>${escapeHtml(route.notice.title)}</strong>
        <span>${escapeHtml(route.notice.body)}</span>
      </aside>`
    : ''

  const shippedVsRoadmapHtml = route.shippedVsRoadmap
    ? `<section aria-labelledby="scope-heading">
        <h2 id="scope-heading">Shipped in v2.0.0 vs. Roadmap</h2>
        <div class="split-status">
          <div class="card">
            <h3>Shipped Today (v2.0.0 — MIT Repo)</h3>
            <ul class="status-list">
              ${route.shippedVsRoadmap.shipped.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n              ')}
            </ul>
          </div>
          <div class="card">
            <h3>Planned Roadmap (Not Yet Shipped)</h3>
            <ul class="status-list">
              ${route.shippedVsRoadmap.roadmap.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n              ')}
            </ul>
          </div>
        </div>
      </section>`
    : ''

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${CSP_PROD}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png?v=2" />
    <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-180.png?v=2" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
    <meta name="msvalidate.01" content="F111EC2F23ABFE006723F0CE03D2631C" />
    <meta name="theme-color" content="#14281D" />
    <meta name="description" content="${escapeHtml(route.description)}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
    <meta property="og:title" content="${escapeHtml(route.title)}" />
    <meta property="og:description" content="${escapeHtml(route.description)}" />
    <meta property="og:image" content="${SOCIAL_IMAGE}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(route.title)}" />
    <meta name="twitter:description" content="${escapeHtml(route.description)}" />
    <meta name="twitter:image" content="${SOCIAL_IMAGE}" />
    <title>${escapeHtml(route.title)}</title>
    <script type="application/ld+json">
${jsonLd}
    </script>
    <style>
${SHARED_CSS}
    </style>
  </head>
  <body>
    <header class="topbar">
      <div class="topbar-inner">
        <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;">
          <a class="brand" href="/">
            <img src="/icons/brand-mark-64.png?v=2" width="28" height="28" alt="" aria-hidden="true" />
            <span>ForgeStudio</span>
          </a>
          <a class="brand-sub" href="${FORGEGROW_HOME}" target="_blank" rel="noopener noreferrer">by ForgeGrow AI</a>
        </div>
        <div class="topbar-actions">
          <a class="btn btn-topbar" href="/">Launch Local Studio &rarr;</a>
        </div>
      </div>
    </header>

    <main class="wrap">
      <nav aria-label="Breadcrumb">
        <ol class="breadcrumbs">
          <li><a href="${FORGEGROW_HOME}" target="_blank" rel="noopener noreferrer">ForgeGrow AI</a></li>
          <li><a href="/">ForgeStudio</a></li>
          <li aria-current="page">${escapeHtml(route.shortLabel)}</li>
        </ol>
      </nav>

      <section class="hero">
        <span class="badge">${escapeHtml(route.badge)}</span>
        <h1>${escapeHtml(route.h1)}</h1>
        <p class="aeo-answer">${escapeHtml(route.aeoAnswer)}</p>
        <div class="cta-row">
          <a class="btn btn-primary" href="${escapeHtml(route.primaryCta.href)}"${
            route.primaryCta.external ? ' target="_blank" rel="noopener noreferrer"' : ''
          }>${escapeHtml(route.primaryCta.label)}</a>
          ${secondaryCtaHtml}
        </div>
      </section>

      ${noticeHtml}

      <section aria-labelledby="capabilities-heading">
        <h2 id="capabilities-heading">Key Capabilities</h2>
        <div class="grid">
          ${route.highlights
            .map(
              (h) => `<article class="card">
            <h3>${escapeHtml(h.title)}</h3>
            <p>${escapeHtml(h.body)}</p>
          </article>`,
            )
            .join('\n          ')}
        </div>
      </section>

      ${shippedVsRoadmapHtml}

      <section aria-labelledby="specs-heading">
        <h2 id="specs-heading">Technical Architecture &amp; Honest Limits</h2>
        <table class="specs">
          <tbody>
            ${route.specs
              .map(
                ([k, v]) => `<tr>
              <th scope="row">${escapeHtml(k)}</th>
              <td>${escapeHtml(v)}</td>
            </tr>`,
              )
              .join('\n            ')}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="faq-heading">
        <h2 id="faq-heading">Frequently Asked Questions</h2>
        <div class="faq-list">
          ${route.faqs
            .map(
              (item, idx) => `<details class="faq-item"${idx === 0 ? ' open' : ''}>
            <summary>${escapeHtml(item.q)}</summary>
            <p>${escapeHtml(item.a)}</p>
          </details>`,
            )
            .join('\n          ')}
        </div>
      </section>

      <section class="crosslinks" aria-labelledby="explore-heading">
        <h2 id="explore-heading" style="margin-top:0;">Explore All ForgeStudio Studios &amp; Tools</h2>
        <ul class="link-pills">
          <li><a href="/">ForgeStudio App Hub</a></li>
          ${otherRoutes
            .map((r) => `<li><a href="/${escapeHtml(r.slug)}">${escapeHtml(r.shortLabel)}</a></li>`)
            .join('\n          ')}
        </ul>
      </section>

      <footer>
        <span>ForgeStudio v2.0.0 &middot; MIT Open Source by <a href="${FORGEGROW_HOME}" target="_blank" rel="noopener noreferrer">ForgeGrow AI</a></span>
        <nav aria-label="Footer links">
          <a href="${FORGEGROW_HOME}" target="_blank" rel="noopener noreferrer">ForgeGrow AI</a>
          <a href="${FORGEGROW_PRODUCTS}" target="_blank" rel="noopener noreferrer">ForgeGrow Products</a>
          <a href="${EDGE_ADDON_URL}" target="_blank" rel="noopener noreferrer">Edge Add-on</a>
          <a href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">GitHub</a>
          <a href="/privacy.html">Privacy Policy</a>
        </nav>
      </footer>
    </main>
  </body>
</html>
`
}

export function prerenderSeoRoutes(distDir = join(ROOT, 'dist')) {
  if (!existsSync(distDir)) {
    mkdirSync(distDir, { recursive: true })
  }
  const written = []
  for (const route of SEO_ROUTES) {
    const outPath = join(distDir, `${route.slug}.html`)
    writeFileSync(outPath, renderRouteHtml(route), 'utf8')
    written.push(outPath)
  }
  return written
}

const isCliEntry = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isCliEntry) {
  const files = prerenderSeoRoutes()
  console.log(`Prerendered ${files.length} ForgeStudio SEO routes into dist/:`)
  for (const f of files) console.log(`  - ${f}`)
}
