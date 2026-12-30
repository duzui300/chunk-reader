# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-12-30

### Changed

- Upgraded the built-in Browser ONNX model to `v4/minilm_v4_pruned45k` (`39.37 MB` pruned INT8 bundle trained on Phase 4 mixed-script, bilingual, and modern-prose data) and moved Cache API persistence to `chunk-reader-onnx-v4`, automatically deleting legacy `chunk-reader-onnx-v3` caches on startup and cache clear.
- Thinned the neural DP decoder (`src/offscreen/decoder.ts`) in lockstep with Python `chunker.inference`: retired the transitional `-0.50` em/en-dash boundary bonus and `-0.65` inline list-marker lead bonus now absorbed by v4 weights, while retaining all structural legality and anti-orphan invariants (`DASH_SEPARATORS`, inline `(1)`/`(2)` anti-orphan protection, script-aware intra-word guards, unified reading-unit DP, explicit `\n` breaks, quote/closing-punct handling, and `KNOWN_ABBREVS`).
- Regenerated and expanded `tests/fixtures/onnx-parity-fixture.json` against `minilm_v4_pruned45k` from 12 to 20 cases, adding `zh+en`, `ja+en`, `ko+en`, `es+en`, `fr+en`, bilingual `en+zh` (`Wang et al. (2025)`), unspaced em-dash (`agentic—and ... persona-like—`), and pipe/dash modern prose (`|DEPLOYMENT| ... fine-tuning—for instance,`).

## [0.4.2] - 2026-12-30

### Fixed

- Hardened the built-in ONNX decoder (`src/offscreen/decoder.ts`) for bilingual and mixed-script prose:
  - Added local script-aware intra-word integrity guards forbidding mid-word splits across Latin words, internal hyphens/apostrophes/slashes/decimals (`fine-tuned`, `we’ve`, `3.14`, `and/or`), Hangul eojeols, and Latin words suffixed by Korean bound particles (`architecture의`), while allowing CJK/Kana internal and cross-script boundaries regardless of block language.
  - Made language detection (`detectLang`) dominant-script-aware (`1.8 × CJK/Kana/Hangul` vs Latin letters) so bilingual `EN + ZH` blocks classify as `en` while code-switched `zh+en`/`ja+en`/`ko+en` sentences classify as their matrix CJK/Hangul language.
  - Replaced separate word/char DP length counting with a unified script-aware reading-unit prefix calibrated to the active profile (`spaced`, `unspaced`, `ko`).
  - Applied Chinese, Japanese, Korean, Latin, and inline list marker `(1)`/`(2)` anti-orphan and bound-particle guards locally across all languages (while protecting Japanese Kanji from Chinese particle filtering).
  - Expanded `KNOWN_ABBREVS` (`al.`, `cf.`, `vol.`, `pp.`, `ph.d.`, `z.b.`, `mme.`, `p.ej.`, etc.) and added a single-letter initial guard (`J. K. Rowling`) so citations and initials never trigger false sentence breaks.
  - Treated explicit line breaks (`\n`) in multi-line blocks as hard level-2 DP segment boundaries so bilingual translations never merge across lines.
  - Added left single curly quote (`‘`) to opening punctuation, added `%`, `％`, `‰`, `°`, `℃` to closing punctuation, and fixed ASCII opening-quote detection and rewind after `：`, `—`, and `(` without breaking closing quotes.

## [0.4.1] - 2026-12-30

### Fixed

- Built-in ONNX decoder (`src/offscreen/decoder.ts`) now allows word boundaries at unspaced em/en dashes (`—`, `–`) while keeping ASCII hyphenated compounds (`mid-training`) indivisible, and counts dash-separated words individually in DP chunk-length calculation.
- Added anti-orphan protection for inline numbered list markers (`(1)`, `(2)`) in both argmax and DP decoders so markers never detach from their items, plus a moderate structural DP reward for high-confidence breaks before inline list starts.

## [0.4.0] - 2026-12-30

### Added

- **Built-in Browser ONNX Engine (`browser-onnx`)** running `onnxruntime-web` (WebAssembly) inside a Manifest V3 Offscreen Document (`src/offscreen/offscreen.html`) with true 1-click start/stop lifecycle and instant 100% RAM release via `chrome.offscreen.closeDocument()`.
- First-use streaming download of the `39.37 MB` pruned INT8 bundle (`model_int8.onnx`, `tokenizer.json`, `inference_config.json`) from Hugging Face with live percentage progress in the popup quick bar and on-page floating pill, persisted in the browser Cache API (`chunk-reader-onnx-v3`) for sub-second warm starts.
- Pure-TypeScript SentencePiece Unigram Viterbi tokenizer (`src/offscreen/tokenizer.ts`) with exact `Precompiled` Double-Array Trie normalization and UTF-16 offset alignment, plus a full TypeScript port of the 9-language detector, overlapping sliding-window stitcher, CJK fused opening-punctuation rewind, argmax post-guards, and S/M/L Neural DP decoder (`src/offscreen/decoder.ts`).
- `BrowserOnnxChunker` adapter with LRU-200 cache, in-flight deduplication, 12,000-character safety cap, and automatic fallback to `LocalRuleChunker`.
- Popup **Built-in ONNX Model (Browser)** settings panel with level mode, language selector, live runtime status, and **Clear Model Cache** control.
- Python-verified 9-language + emoji + CJK-quote + >600-token sliding-window parity fixture (`tests/fixtures/onnx-parity-fixture.json`) and deterministic plus live WASM parity tests (`tests/offscreen-decoder.test.ts`).

### Changed

- Updated 1-click **Start ONNX** / **Stop ONNX** quick bar and floating pill badge to default to the zero-setup `browser-onnx` engine while preserving `local-onnx`, `local-rule`, and `openai-compatible` intact (and remembering `local-onnx` if the user explicitly switched to the local HTTP server).
- Updated `manifest.json` with `"offscreen"` permission, `'wasm-unsafe-eval'` extension pages CSP, and `minimum_chrome_version: "109"`; configured `vite.config.ts` to ship only the minimal `ort-wasm-simd-threaded.{wasm,mjs}` files in `dist/ort/`.

## [0.3.1] - 2026-12-30

### Added

- 1-click Local ONNX enable and pause toggle directly on the on-page floating control pill engine badge, with emerald active styling, amber fallback state, immediate rechunking of the active paragraph, and automatic return to the prior non-ONNX engine (`Local rules` or `Custom AI`).
- Always-visible **Enable ONNX** / **Pause ONNX** quick control bar at the top of the extension popup, synced across popup, storage, and active tabs.

## [0.3.0] - 2026-12-30

### Added

- Local 9-language ONNX neural chunker (`LocalOnnxChunker`) for `en`, `es`, `fr`, `ja`, `ko`, `de`, `zh`, `it`, and `pt`, connecting to the companion `multilingual-idea-unit-chunker` loopback server (`127.0.0.1`, `localhost`, or `::1`).
- 3-tier `Auto (S/M/L Neural DP)` decoding plus explicit `Fine (1+2)` and `Coarse (2 only)` overrides, UTF-16 offset validation, LRU-200 caching, in-flight request deduplication, service worker proxy (`chunk-reader:onnx-chunk` and `chunk-reader:onnx-health`), and automatic fallback to `LocalRuleChunker`.
- Multilingual readable-block detection (`looksReadableBlock`) in `DomLocator` covering Latin scripts (`en`, `es`, `fr`, `de`, `it`, `pt`) and CJK or Hangul scripts (`zh`, `ja`, `ko`).
- Popup Local ONNX configuration panel with Endpoint URL, Level mode, Language selector, companion repository link, and `Test Server` health status with clear offline hints.

### Changed

- Natural-rhythm auto-pacing (`computeChunkDelayMs`) now honors neural `endLevel === 2` clause boundaries even without punctuation, and weights accented Latin, CJK (`zh`/`ja`), and Hangul (`ko`) character density smoothly.
- Kept `local-rule` as the default out-of-the-box engine so standalone users get immediate zero-config offline reading, while defaulting `Local Chunk Model (ONNX)` to `Auto (S/M/L Neural DP)` when selected.

## [0.2.1] - 2026-12-15

### Added

- MIT license. See [LICENSE](LICENSE).

### Fixed

- Pacer no longer schedules an extra tick when speed or natural-pacing settings change while a navigation is in flight, and pressing Space again cancels a pending pacer start.
- Content navigation ignores in-flight hover, rechunk, and pacer responses after keyboard lock, pause, Escape, or reading-mode disable, and paragraph jumps honor the requested direction.
- The service worker rejects full completion requests from content scripts so the API key and endpoint stay extension-only; chunker config changes no longer reuse or cache in-flight results from old settings.
- Popup saves preserve newer queued edits, and a debounced WPM change is no longer reverted by a concurrent settings save.

## [0.2.0] - 2026-12-11

### Added

- Parafoveal **Next-chunk preview** (`::highlight(chunk-reader-next)`) to subtly guide eye movement to the upcoming phrase, with explicit `Highlight.priority` layering (`dim: 1`, `next: 2`, `active: 3`).
- Automatic **dark-surface highlight adaptation** (`isDarkCssColor`) so highlights switch to low-glare translucent tints on dark-mode sites.
- **Highlight style** selector in the popup (`Highlight` soft tint vs `Underline` minimal line).
- **Natural rhythm pacing** (`computeChunkDelayMs`) adding subtle breathing pauses at commas, sentence endings, and paragraph breaks plus gentle word-length weighting (toggleable in the popup).
- **Per-site pause** (`disabledHosts`) in the popup so users can mute Chunk Reader on specific hostnames without toggling it off globally; pressing `Alt+C` on a paused site resumes it immediately.
- **Viewport-aware start** (`DomLocator.findViewportBlockIndex`), **click-to-anchor** on plain readable text, **hover jitter guard** after keyboard navigation, paragraph jumping (`Shift+ArrowRight`/`Shift+ArrowLeft`), live WPM shortcuts (`[`/`]`, plus `ArrowUp`/`ArrowDown` while pacing), and Spotlight shortcut (`S` while reading).
- Floating pill upgrades: Trusted-Types-safe inline SVG icons, 1-click Spotlight toggle, hairline 2px reading progress bar, and per-tab layout persistence in `sessionStorage`.
- Keyboard navigation toggle in the popup (enabled by default). When disabled, the content script leaves `ArrowLeft`/`ArrowRight` and `Space` to the browser for native scrolling and caret navigation.
- Hover highlight toggle in the popup so users can opt out of mouse-follow highlighting when using keyboard/pacer-only reading.
- Configurable OpenAI request timeout (1,000–30,000 ms) in the popup settings panel.
- Close (`×`) button on the floating pill to disable reading mode directly from the page.

### Changed

- Added prefix-summed internal punctuation crossing penalties to `LocalRuleChunker`'s 1D DP pass so chunks break cleanly at clause-ending commas instead of bridging across clauses.
- Expanded `DomLocator` exclusions to skip Wikipedia-style citation superscripts (`sup.reference`, `sup[id^="cite"]`) and ARIA chrome landmarks (`navigation`, `banner`, `contentinfo`, `complementary`, `menu`, `toolbar`).
- Calibrated auto-scroll comfort zone to `18%–72%` of the viewport, scrolling smoothly to `34%` from the top for calmer long-form pacing.
- Overhauled `LocalRuleChunker` to use `compromise/two` (reducing `content.js` bundle size), merge contraction verb/punctuation metadata, preserve leading opening quotes/brackets and hyphenated compounds, disambiguate infinitive `to`/prepositions/relative `that`/multi-word connectors, and segment phrases via 1D dynamic programming boundary scoring.
- Updated `countWords` so decimals, comma-grouped numbers, dotted acronyms, hyphenated compounds, and URLs each count as one reading unit.
- Updated `DomLocator` and `ChunkHighlightRenderer` to emit separate DOM `Range`s around skipped inline elements (`<code>`, `<kbd>`, `<samp>`, `<br>`) and avoid highlighting hidden/1px screen-reader-only nodes.
- Isolated AI endpoint credentials to the service worker: content script proxy requests no longer transmit `apiKey` or `baseUrl` over runtime messaging, and `OpenAICompatibleChunker` now requires word-boundary matches and ≥80% source coverage.
- Fixed modifier-key conflicts (`Alt+ArrowLeft/Right`, `Shift+Space`), disabled-state eager DOM scanning, transient AI fallback caching, tall-block auto-scrolling, floating pill viewport clamping on resize, and concurrent `saveSettings` writes.

## [0.1.0] - 2026-11-04

### Added

- Manifest V3 extension with popup settings, background command handling, and a draggable on-page control pill.
- Extensible `IChunkerEngine` interface, engine registry, and automatic local fallback.
- Offline compromise.js local chunker with deterministic phrase boundaries and short/standard/long granularity.
- OpenAI-compatible chunker with configurable base URL/key/model, LRU caching, in-flight de-duplication, response validation, and AI requests proxied through the service worker.
- Reserved spaCy adapter stub.
- Zero-DOM-mutation highlighting through the CSS Custom Highlight API, five color themes, and spotlight focus mode.
- Mouse-follow highlighting, arrow-key stepping, and a WPM auto-pacer with smooth scrolling.
- Validated settings storage, connection testing, extension icons, unit tests, a manual test article, and project documentation.
