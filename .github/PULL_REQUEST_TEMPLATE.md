## Summary

Describe what changed and why. Link any related issue or defect ID.

## Checklist

- [ ] No external network calls, telemetry, or analytics added (privacy boundary preserved)
- [ ] Preview and export share the same compositor (`drawVideoFrame` / `renderImageDoc`)
- [ ] Export outputs pass re-decode verification (`verifyOutput` / `verifyImageBlob`)
- [ ] `npm run typecheck` passes (0 errors)
- [ ] `npm run lint` passes (0 errors, 0 warnings)
- [ ] `npm run test:unit` passes
- [ ] `npm run contrast` passes
- [ ] `npm run test:size` passes without modifying budget thresholds
- [ ] Updated documentation / tests where behavior changed
