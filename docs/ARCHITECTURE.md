# Architecture Notes

This document records the non-obvious implementation decisions behind Chunk Reader. Product requirements live in [PROJECT_CONTRACT.md](PROJECT_CONTRACT.md).

## System overview

```text
Popup (settings) ──chrome.storage.local──▶ Content controller
                                              │
                    ┌─────────────────────────┼───────────────────────┐
                    ▼                         ▼                       ▼
              DomLocator              ChunkerRegistry           Pacer + FloatWidget
          (blocks + TextMap)                │                          │
                    │  ┌───────────┬────────┼──────┬────────┐          │
                    ▼  ▼           ▼        ▼      ▼        ▼          ▼
            CSS Highlight  BrowserOnnx LocalOnnx LocalRule OpenAI  CSS range rendering
              Renderer       engine     engine    engine   engine
                               │          │         │        │
                               └──────────┴─────────┼──msg──▶ Service worker
                                                    │           ├── MV3 Offscreen (ORT-Web WASM + Cache API)
                                                    │           ├── fetch local ONNX (loopback)
                                                    │           └── fetch AI endpoint
                                                    └── local fallback
```

## Decisions

### 1. Engine abstraction and fallback

`IChunkerEngine` stays small (`id`, `name`, `description`, `chunk`). `ChunkerRegistry` owns engine selection and the only cross-engine policy: if the selected engine rejects, `LocalRuleChunker` answers and the result reports `fallbackFrom` plus the error. Adding an engine requires registering it rather than branching in the content script.

`DEFAULT_SETTINGS.engine` stays `'local-rule'` so standalone extension installs work offline immediately without requiring a local model server. When a user selects `local-onnx`, `DEFAULT_SETTINGS.localOnnxConfig` defaults to `levelMode: 'auto'` (`Auto (S/M/L Neural DP)`) and `lang: 'auto'`.

Trade-off: the registry is per document and cheap to recreate; recreating it on settings changes drops in-memory engine caches. This is acceptable because users rarely switch engines mid-article, while stale configuration is worse.

### 2. Built-in Browser ONNX runtime (MV3 Offscreen + ORT-Web WASM)

`BrowserOnnxChunker` runs the `39.37 MB` pruned INT8 Multilingual-MiniLM model directly inside Chrome/Edge with zero external setup while keeping model memory strictly opt-in:

- **MV3 Offscreen Document lifecycle.** The service worker owns a mutex-guarded Offscreen Document (`src/offscreen/offscreen.html`, reason `WORKERS`) and tracks runtime state (`stopped`, `downloading`, `loading`, `ready`, `error`) with a lifecycle epoch counter to avoid start/stop races. Whenever `settings.enabled` becomes `false`, the engine switches away from `browser-onnx`, or the user clicks **Stop ONNX**, the service worker calls `chrome.offscreen.closeDocument()`, immediately terminating the WebAssembly heap and releasing 100% of model RAM.
- **Cache API persistence and streaming progress.** On first activation, `offscreen.ts` streams `model_int8.onnx` with `ReadableStream` to broadcast live percentage progress (`chunk-reader:browser-onnx-state`) to the popup and active tabs, and caches the full bundle (`model_int8.onnx`, `tokenizer.json`, `inference_config.json`) in `chunk-reader-onnx-v4` only after complete download (while deleting any legacy `chunk-reader-onnx-v3` cache). Subsequent starts warm up from cache in under a second.
- **Pure-TypeScript tokenizer and decoder.** `src/offscreen/tokenizer.ts` implements the SentencePiece `Precompiled` Double-Array Trie normalizer (`nmt_nfkc`), `WhitespaceSplit` + `Metaspace`, and code-point-safe Unigram Viterbi decoding with exact UTF-16 offsets. `src/offscreen/decoder.ts` ports 9-language detection, overlapping sliding windows (`512` / `256` / `64`), CJK fused opening-punctuation rewind, argmax post-guards, and S/M/L Neural DP decoding.
- **Minimal WASM packaging.** Production builds alias `onnxruntime-web/wasm` to `ort.wasm.min.mjs` and copy only `ort-wasm-simd-threaded.wasm` and `ort-wasm-simd-threaded.mjs` into `dist/ort/`, avoiding duplicate `.wasm` assets and WebGL/WebGPU/JSEP bundles.

### 3. Local ONNX HTTP server (optional companion)

`LocalOnnxChunker` talks to the companion [multilingual-idea-unit-chunker](https://github.com/duzui300/multilingual-idea-unit-chunker) local ONNX Runtime HTTP server for `en`, `es`, `fr`, `ja`, `ko`, `de`, `zh`, `it`, and `pt`.

- **Loopback enforcement.** `buildLocalOnnxUrl` accepts only `http:` or `https:` URLs targeting `127.0.0.1`, `localhost`, or `::1`, rejecting remote hosts before any fetch runs.
- **Service worker proxy.** Content scripts send validated `chunk-reader:onnx-chunk` runtime messages (never including `baseUrl`). The service worker reads `localOnnxConfig` from `chrome.storage.local` and executes `POST /chunk` with an `AbortController` timeout. Popup health checks use `chunk-reader:onnx-health` (`GET /health`) and allow a custom `baseUrl` override only from extension pages (`!sender.tab`).
- **3-tier neural DP.** In `auto` level mode, the engine sends `level_mode: 'auto'` alongside the active `granularity` (`short`, `standard`, or `long`) so the server runs its 3-tier neural DP decoder. Explicit `fine` and `coarse` modes override the decoder directly.
- **Validation and caching.** Returned chunks are validated for strictly non-overlapping, in-bounds UTF-16 offsets sliced against the source block and preserve optional `endLevel` metadata for natural-rhythm pacing. An LRU-200 cache and in-flight map deduplicate requests per `(lang, levelMode, granularity, textHash)`, input blocks above 12,000 characters reject to trigger fallback, and transient fallback responses are never cached in the content controller.

### 4. Local English rule chunking algorithm

`LocalRuleChunker` uses `compromise/two` for sentence segmentation and baseline POS/offset data, followed by a deterministic linguistic enrichment and 1D dynamic-programming segmentation pass:

1. Merge zero-length contraction suffix terms so verb/negation tags and trailing punctuation stay attached, preserve leading quotes and parentheses, and keep hyphenated compounds intact.
2. Disambiguate infinitive `to`, prepositions, relative or complementizer `that`, phrasal particles, multi-word connectors (`in order to`, `instead of`, `rather than`), and contextually mis-tagged finite verbs.
3. Score every inter-token boundary, penalizing splits inside tight phrases (determiner+noun, auxiliary+verb, `to`+infinitive, short pronoun subjects) and rewarding clause punctuation, parenthetical edges, subordinators, prepositions, and major subject-predicate boundaries.
4. Solve optimal chunk spans within `[minWords, maxWords]` via 1D dynamic programming.

Offsets come from compromise's term offsets (adjusted for opening quotes, brackets, and trailing punctuation) and are validated by slicing the source text. Using `compromise/two` keeps `content.js` small while remaining fast and offline; the `SpacyChunker` slot remains reserved for full dependency parsing.

### 5. Zero-DOM-mutation rendering

The active chunk, optional parafoveal next-chunk preview, and Spotlight dim regions are `Range`s stored in three `Highlight`s registered on `CSS.highlights` with explicit `priority` ordering (`dim: 1`, `next: 2`, `active: 3`). Nothing is wrapped, split, or inserted into host text. Theme rules live in a constructed stylesheet assigned to `document.adoptedStyleSheets`, which avoids injecting a `<style>` element and is not blocked by most page CSPs.

`ChunkHighlightRenderer` supports both `background` and `underline` highlight styles and inspects the active block's effective background luminance (`isDarkCssColor`) to switch between pastel light-page fills and low-glare translucent dark-page fills automatically.

Trade-off: Chrome/Edge 105+ only. There is no `<mark>` fallback because a fallback would violate the zero-mutation requirement.

### 6. AI requests run in the service worker

Since Chrome 85, content scripts are subject to the page's CORS rules, and a content-script `fetch` can also be affected by page CSP. Arbitrary user endpoints (Ollama, LM Studio, DeepSeek, OpenAI) would therefore be unreliable from the page.

The content script sends a validated proxy `chunk-reader:completion` runtime message containing only prompt messages and parameters (never `baseUrl` or `apiKey`). The service worker resolves `openAIConfig` directly from `chrome.storage.local`, calls `fetchChatCompletion` (with `host_permissions` for cross-origin access), enforces a timeout with `AbortController`, and returns a discriminated result. The API key never leaves extension contexts. The popup can call the same transport directly because extension pages bypass CORS with host permissions.

The engine's LRU-200 cache and in-flight map sit in front of the transport, while the content script avoids caching transient fallback responses so endpoint recovery restores AI chunking. Returned chunks are trimmed, matched back to the source on word boundaries with case-insensitive and quote/whitespace-flexible fallbacks, and rejected if less than 80% of the source words align. This converts model formatting drift into a local fallback rather than a broken highlight.

### 7. Block discovery and offset mapping

`DomLocator` walks text and element nodes once, groups accepted text nodes by the nearest paragraph-like ancestor, tracks contiguous `groupId` boundaries and virtual space separators around `<br>` and skipped inline nodes (`<code>`, `<kbd>`, `<samp>`, citation superscripts, math formulas), filters hidden, navigation, ARIA landmark, code, and 1px offscreen regions, and validates readability with `looksReadableBlock` (accepting Latin blocks with at least 20 letters and CJK or Hangul blocks with at least 12 characters). Chunk offsets translate to one or more DOM `Range`s (`toRanges`) so excluded inline elements inside a paragraph are never highlighted; mouse positions translate back through `caretPositionFromPoint` or `caretRangeFromPoint`. `findViewportBlockIndex` locates the first visible readable block so keyboard stepping and auto-pacing start where the reader is looking rather than jumping to the top of the page.

Trade-off: open shadow roots and iframes are not traversed. Supporting them requires injecting per-frame and recursive shadow-root walking, which is deferred.

### 8. Build layout

MV3 content scripts are classic scripts and cannot contain static imports. A normal Vite multi-entry build would hoist shared modules into an imported chunk. The config therefore builds the popup and offscreen HTML pages with Vite, aliases `onnxruntime-web/wasm` to `ort.wasm.min.mjs` during builds, copies `ort-wasm-simd-threaded.{wasm,mjs}` into `dist/ort/`, and bundles `content.ts` and `service-worker.ts` with esbuild in IIFE format after each Vite build. `buildStart` registers every source file as a Rollup watch file so `vite build --watch` also rebuilds the esbuild outputs.

Trade-off: two bundlers. The alternative (a dedicated extension plugin) adds a dependency, and content scripts cannot use the module graph anyway.

### 9. Pacing and navigation

`Pacer` is a stateless WPM timer that schedules the next tick and reports running state. Dwell timing is computed by `computeChunkDelayMs`, supporting both exact linear WPM timing and natural-rhythm pacing. Natural-rhythm pacing blends word count with script-aware character density across Latin/digits, CJK Han/Kana (`zh`, `ja`), and Hangul (`ko`), and adds breathing pauses at sentence punctuation, clause punctuation, neural `endLevel === 2` clause boundaries (even without commas), and paragraph transitions. The content controller serializes all chunk and paragraph navigation through a promise chain, guards against accidental mouse jitter after keyboard stepping, supports click-to-anchor on plain readable text, honors per-site pause entries (`disabledHosts`), and prefetches the following block to hide engine latency.

## Known residual risks

- Heuristic English chunking can produce awkward boundaries on unusual syntax; the local ONNX model and Custom AI engines provide semantic alternatives.
- External model output is untrusted input: ONNX responses are checked for strict UTF-16 offset bounds and non-overlap, and AI responses are checked for shape and source alignment, though a malicious endpoint could still return arbitrary chunk boundaries within the existing text (no text is ever injected into the page).
- Settings are a single storage object; simultaneous writers across views can race (last write wins).
- The optional OpenAI-compatible API key is stored unencrypted in `chrome.storage.local`.
