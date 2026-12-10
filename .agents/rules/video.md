---
trigger: glob
globs: "src/engine/video/**, src/features/video-editor/**, tests/e2e/video-workflow.spec.ts"
description: "Video pipeline rules: timeline math, the single compositor, bounded export, post-export verification."
---

# Video rules

## The single compositor

`drawVideoFrame()` in `src/engine/video/video-frame.ts` is THE renderer. Both
the preview canvas and the export encoder call it with the same document
state; that is what makes preview WYSIWYG for export. Never add a second
render path for export, preview thumbnails or anywhere else — if a new feature
needs different rendering, it is a parameter to `drawVideoFrame()`, not a new
function.

## Timeline math is pure and unit-tested

`src/engine/video/timeline-model.ts` holds the pure math: clip resolution,
segment splitting, overlap calculations. It has no DOM, canvas or codec
dependencies, and `tests/unit/timeline-model.test.ts` pins it down. Any change
to timeline semantics goes here first, with updated unit tests, before any UI
or export code is touched. Keep it that way: bugs found here are cheap, the
same bugs in the compositor are expensive.

## Export is bounded, cancellable, verified

`src/engine/video/export.ts` enforces: 8K resolution limit, 30-minute
duration limit, 512 MB in-memory cap for the in-browser path (the
disk-streamed path via `showSaveFilePicker` is uncapped — it never buffers the
whole output). Audio is mixed in windows; it is never silently dropped. Every
export ends with `verifyOutput()` (src/engine/video/verify.ts) re-decoding the
produced file; a failed verification discards the output. Never bypass
verification, and never deliver a partial file when the user cancels — the
cancel path must discard, not save.

## Codecs are probed, not assumed

`src/engine/capabilities/index.ts` probes real encoder/decoder support via
mediabunny configuration checks. The export dialog only offers targets the
browser actually supports. AAC is unavailable in Chromium/Firefox WebCodecs;
MP4 audio is Opus, and the dialog discloses this before export. Do not add
encode targets to `ENCODE_TARGETS` without a matching capability probe, and do
not promise Safari support — it is untested.

## E2E expectations

`tests/e2e/video-workflow.spec.ts` runs the real 21-step workflow on real
ffmpeg-generated media: import MP4+WebM, metadata, native-element play/pause,
seek, trim, split, reorder, title, captions, audio, volume, preview zone
checks, MP4 disk-streamed export, WebM memory export, mid-run cancel (partial
discarded), re-export; outputs verified with ffprobe/ffmpeg/PIL. If you change
export behavior, this spec is the referee — update spec and code together.
