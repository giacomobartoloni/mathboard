# SEO sidecar pages

Static HTML pages generated after `vite build` by `tools/build-seo.mjs`.

- Page definitions: `seo/pages/*.mjs` (hand-written copy, not generated)
- Shared layout/components: `seo/lib/`
- Static site presentation: `public/seo/site.css` (shared CSS; not SEO metadata)
- Static page behavior: `public/seo/seo.js` (CTA analytics, download click intent, copy buttons)
- KaTeX CSS/fonts are copied into `dist/seo/katex/` at SEO build time
- Desktop download pages use a reviewed release snapshot in `seo/data/desktop-release.mjs`; see `docs/desktop/DOWNLOAD_PAGES.md`

`/` remains the Vue app. Do not add marketing copy to the board shell for SEO.

Sitemap dates are **opt-in**: set `lastmod: 'YYYY-MM-DD'` on a page definition only after a significant content/structured-data change. Do not use build dates or add dates for untouched pages. The homepage deliberately has no `lastmod` until an authoritative update source is defined.


## International math whiteboard landing pages

- English source: `/math-whiteboard/` (`seo/pages/math-whiteboard.mjs`).
- Localized pages and reciprocal language registry: `seo/pages/localized-math-whiteboards.mjs`.
- Every localized page has its own canonical URL, `<html lang>`, localized copy, visible language links, and reciprocal `hreflang` including `x-default`.
- `/ar/math-whiteboard/` and `/ur/math-whiteboard/` use `dir="rtl"`; keep equations isolated as left-to-right runs.
- The application itself and linked documentation remain in English. Localized landing pages must state this plainly.
- Update the registry, content, page metadata and locale regression tests together. All registered pages are included automatically in the existing generated sitemap.
- Do not publish new translations without native-speaker review for search terminology, accessibility, mobile layout and factual product claims; no fabricated search-volume claims.
- Run `npm run test:unit`, `npm run lint`, and `npm run build` plus manual HTML/hreflang and RTL checks before merging.

## Interactive classroom landing pages

- English: `/interactive-whiteboard/`; Italian: `/it/lim-matematica/`; Spanish: `/es/pizarra-digital-interactiva-matematicas/`.
- `seo/pages/interactive-whiteboards.mjs` owns a separate reciprocal alternate group; `x-default` resolves to its English page, not the generic math whiteboard.
- All three use a real existing linear-function board capture, which is not physical-display compatibility evidence. Keep projection and direct touch/pen input distinct; no device-specific support claim without recorded device/browser tests.
- Require native-language review, actual classroom input validation, responsive visual QA and owner release selection before publication. No changes to the board or new telemetry.

## Classroom activity pilot

`/examples/spot-the-wrong-slope/` is one shared E016/E023 lesson, not a separate classroom catalogue. The original, clearly labeled illustrative SVGs and three editable `.mathboard` files are versioned in `public/seo/examples/wrong-slope/` under the repository license. The challenge and solution use semantic v2 Graph objects; the practice file is v1 and has no plotted answer. Native details elements separate teacher answers from the prompt. The primary actions use three owner-selected production Board Share URLs; keep the versioned downloads as independent fallback. Never publish preview links, destructive stamp bootstraps or expiring shares as permanent teaching-material URLs. Before merging a production release, verify all three encrypted objects under permanent/ in the production bucket, the deployed fallback, and recipient import with the correct board title. The public educational links are intentionally disclosed in the page; never copy private share keys into source or operational logs. The pilot has no app runtime changes. Before release, review the rendered page, actual imported board views and readability in supported themes, educator suitability, independent import, live file responses, and classroom display behavior; original diagrams are not app screenshots.
