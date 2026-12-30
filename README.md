# Chunk Reader

A Manifest V3 browser extension for Chrome and Edge that highlights reading text in meaningful idea units (chunks) across 9 languages (`en`, `es`, `fr`, `ja`, `ko`, `de`, `zh`, `it`, `pt`).

Chunk Reader renders highlights through the CSS Custom Highlight API, so web pages keep their original DOM, event listeners, and layout. It works offline out of the box for English via local phrase rules, and unlocks zero-setup 9-language neural chunking directly inside the browser via WebAssembly (Chrome MV3 Offscreen Document + `onnxruntime-web`) with true 1-click start/stop memory release — or optionally connects to the companion [multilingual-idea-unit-chunker](https://github.com/duzui300/multilingual-idea-unit-chunker) local ONNX HTTP server or an OpenAI-compatible API endpoint.

![Chunk Reader highlighting syntactic phrases on an English article](docs/screenshots/hero-reading.png)

## Capabilities

- **Zero DOM mutation.** Renders highlights via `CSS.highlights` without wrapping or splitting text nodes, keeping React, Vue, Next.js pages, and inline code blocks intact.
- **9-language reading support.** Detects readable blocks across Latin scripts (`en`, `es`, `fr`, `de`, `it`, `pt`, minimum 20 letters) and CJK or Hangul scripts (`zh`, `ja`, `ko`, minimum 12 characters).
- **Four chunking engines with automatic fallback.** Starts immediately offline with the English rule engine, upgrades with 1 click to the **Built-in ONNX Model (Browser)** running a 39.4 MB pruned INT8 model in WebAssembly (cached in browser Cache API, frees 100% of model RAM when stopped), optionally connects to the [multilingual-idea-unit-chunker](https://github.com/duzui300/multilingual-idea-unit-chunker) local ONNX HTTP server, or calls any OpenAI-compatible API.
- **Parafoveal preview and natural-rhythm pacer.** Highlights the active unit, previews the next unit, weights Latin, CJK, and Hangul character density, and adds subtle pauses at neural clause boundaries (`endLevel === 2`), punctuation, and paragraph breaks.
- **Light and dark page adaptation.** Detects dark page backgrounds and adjusts highlight opacity and contrast automatically, supporting both **Highlight** and **Underline** styles plus **Spotlight** dimming.
- **Viewport-aware navigation.** Starts reading from the paragraph in your current viewport, pauses per site with one click, skips citation superscripts and ARIA chrome, and ignores accidental mouse jitter during keyboard reading.

## Screenshots

### Dark mode and Spotlight focus

Adaptive dark-surface highlight with next-chunk preview and Spotlight paragraph dimming:

![Dark mode with Spotlight focus and adaptive highlight](docs/screenshots/dark-mode-spotlight.png)

### Floating control pill

Draggable pill with play and pause, +/-25 WPM, S/M/L granularity, Spotlight toggle, 1-click Local ONNX enable/pause badge, and hairline reading progress bar:

<p align="center">
  <img src="docs/screenshots/floating-pill.png" alt="Floating control pill with WPM, granularity, spotlight toggle, and reading progress bar" width="420" />
</p>

### Extension popup

Per-site pause bar, 1-click **Start ONNX** / **Stop ONNX** quick bar with live download progress and instant RAM release, chunking engine selector, granularity, natural-rhythm pacing, Highlight and Underline styles, and five color swatches:

<p align="center">
  <img src="docs/screenshots/popup-settings.png" alt="Chunk Reader popup settings" width="680" />
</p>

## Quick start

Prerequisites: Node.js 18+, npm 9+, and Chrome or Edge 109+.

```bash
npm install
npm run build
```

1. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select `dist/`.
3. Open any English article and move your mouse over a paragraph, or press `Space` to start pacing from the current viewport. Press `Alt+C` to toggle reading mode.
4. For zero-setup 9-language neural chunking, click **Start ONNX** in the popup quick bar (or click the engine badge on the floating pill). The first start downloads and caches the `39.37 MB` INT8 model bundle once; subsequent starts warm up from browser cache in under a second, and clicking **Stop ONNX** closes the Offscreen Document to release 100% of model memory immediately.

To test on a local HTML page, open [tests/fixtures/reading-sample.html](tests/fixtures/reading-sample.html) after turning on **Allow access to file URLs** on the extension details page.

## Controls

| Control | Action |
| :--- | :--- |
| `Alt+C` | Toggle chunk reading on or off, or resume a paused site |
| Mouse move or click | Highlight the phrase under the cursor; click plain text to anchor or redirect pacing |
| `ArrowRight` / `ArrowLeft` | Step to the next or previous chunk starting from the current viewport |
| `Shift+ArrowRight` / `Shift+ArrowLeft` | Jump to the next or previous paragraph |
| `Space` | Start or pause the auto-pacer |
| `[` / `]` (or `ArrowDown` / `ArrowUp` while pacing) | Decrease or increase speed by 25 WPM |
| `S` (while reading) | Toggle Spotlight focus mode |
| `Escape` | Pause the pacer and clear the highlight |

The draggable floating pill persists its position per tab and provides play and pause, +/-25 WPM, **S** / **M** / **L** granularity, a Spotlight toggle, a clickable engine badge to enable or pause the Local ONNX model in one click, a hairline reading progress bar, minimize, and close controls.

In the popup, you can pause Chunk Reader on the current hostname (**Pause site**), start or stop the built-in ONNX model from the top quick bar (**Start ONNX** / **Stop ONNX**), switch between **Highlight** and **Underline** styles, toggle **Next-chunk preview**, **Natural rhythm pacing**, **Hover highlight**, and **Keyboard navigation**, and pick from five color swatches.

### Granularity

| Mode | Rule engine target | Local ONNX (`Auto (S/M/L Neural DP)`) | Best for |
| :--- | :--- | :--- | :--- |
| Short (`S`) | 2 to 4 units | Short neural DP tier | Dense sentences and careful syntax reading |
| Standard (`M`) | 4 to 7 units | Standard neural DP tier | Everyday articles and documentation |
| Long (`L`) | 7 to 12 units | Long neural DP tier | Clause-level fluency and fast scanning |

## Chunking engines

### Built-in ONNX Model (Browser · Zero Setup · 9 Languages)

Runs the `39.37 MB` pruned INT8 Multilingual-MiniLM model (`minilm_v4_pruned45k`) directly inside Chrome/Edge via an MV3 Offscreen Document (`src/offscreen/offscreen.html`) powered by `onnxruntime-web` (WebAssembly).

- **1-click start & true memory release.** Click **Start ONNX** in the popup or click the floating pill engine badge to launch the Offscreen Document. Click **Stop ONNX** (or switch engines or turn off Chunk Reader) to call `chrome.offscreen.closeDocument()`, immediately terminating the WASM runtime and freeing 100% of model RAM.
- **Download once, cache persistently.** On first start, downloads `model_int8.onnx`, `tokenizer.json`, and `inference_config.json` from [Hugging Face (`duzui9039/multilingual-idea-unit-chunker`)](https://huggingface.co/duzui9039/multilingual-idea-unit-chunker) with live progress updates and stores them in the browser Cache API (`chunk-reader-onnx-v4`, automatically pruning stale `chunk-reader-onnx-v3` caches). Subsequent starts load from cache in ~0.5 s. Use **Clear Model Cache** in the popup to remove cached weights at any time.
- **Pure-TypeScript tokenizer & mixed-script neural DP.** Uses a pure-TS SentencePiece Unigram Viterbi tokenizer (with exact `Precompiled` normalizer and UTF-16 offset alignment), overlapping sliding windows (`512` window / `256` stride / `64` margin), and 3-tier `Auto (S/M/L Neural DP)` plus `Fine (1+2)` and `Coarse (2 only)` modes across `en`, `es`, `fr`, `ja`, `ko`, `de`, `zh`, `it`, and `pt`. Built-in local script-aware intra-word guards, unified reading-unit DP weighting, unspaced em/en dash handling, and academic citation/list-marker rules keep both monolingual articles and bilingual translated paragraphs (such as side-by-side or inline translation overlays) cleanly segmented.

### Local ONNX Server (HTTP · Fastest CPU)

Powered by the companion [multilingual-idea-unit-chunker](https://github.com/duzui300/multilingual-idea-unit-chunker) local ONNX Runtime HTTP server for `en`, `es`, `fr`, `ja`, `ko`, `de`, `zh`, `it`, and `pt`.

- **Compact INT8 model.** Runs a 39 MB INT8 ONNX model (`model_int8.onnx`) locally on CPU with `0.00%` structural violations across the 9 supported languages.
- **3-tier neural DP decoding.** **Auto (S/M/L Neural DP)** passes the active `short`, `standard`, or `long` granularity directly to the server's neural DP decoder. You can also force **Fine (1+2)** or **Coarse (2 only)** boundary modes.
- **Loopback-only privacy.** Only accepts loopback endpoints (`127.0.0.1`, `localhost`, or `::1`) and rejects remote URLs. All requests stay on your machine and run through the background service worker.
- **Caching and automatic offline fallback.** Caches up to 200 block results in an LRU cache, deduplicates in-flight requests, caps input blocks at 12,000 characters, validates UTF-16 chunk offsets, and falls back to **Local rules** automatically if the local server is stopped or times out.

Quick 2-step setup:

1. Clone [multilingual-idea-unit-chunker](https://github.com/duzui300/multilingual-idea-unit-chunker), download the `39.37 MB` INT8 bundle (`v4/minilm_v4_pruned45k/`) from [Hugging Face (`duzui9039/multilingual-idea-unit-chunker`)](https://huggingface.co/duzui9039/multilingual-idea-unit-chunker), and start the local server with `python scripts/run_server.py --model-dir hf_bundle/v4/minilm_v4_pruned45k` (or `scripts/start_server.ps1` on Windows).
2. Open the Chunk Reader popup, select **Local ONNX Server (HTTP)** (defaults to `http://127.0.0.1:8765`, **Auto (S/M/L Neural DP)**, and **Auto Detect** language), and click **Test Server**. Once selected, the top **Start ONNX** / **Stop ONNX** bar and floating pill badge remember and toggle this engine in one click.

### Local rules (default offline engine)

Selected out of the box so standalone users get immediate zero-config offline reading. Runs inside the browser using `compromise/two` part-of-speech tags, contextual disambiguation, and 1D dynamic-programming boundary scoring for English prose. It handles determiners, hyphenated compounds, verb phrases, infinitives, prepositional phrases, subordinators, relative clauses, and clause punctuation.

### Custom AI (OpenAI-compatible)

Select **Custom AI** in the popup and configure:

- **API Base URL.** For example `https://api.openai.com/v1`, `https://api.deepseek.com`, or `http://localhost:11434`.
- **API Key.** Optional for local servers; sent as `Authorization: Bearer <key>`.
- **Model.** For example `gpt-4o-mini`, `deepseek-chat`, or `llama3`.
- **Request timeout (ms).** Configurable from `1000` to `30000` ms.

The background service worker executes all API requests so credentials stay isolated from content scripts and page CORS rules do not block requests. Returned chunks are aligned back to source offsets on word boundaries. Responses below 80% word alignment fall back to the local rule engine automatically. Blocks longer than 6,000 characters route to the local rule engine.

### spaCy syntax slot

Shown as **Soon** in the popup. `SpacyChunker` reserves the adapter interface for a future WASM or local dependency-parse backend.

## Permissions and privacy

- `storage`: stores settings, per-site pause list, and optional API key in `chrome.storage.local`.
- `offscreen`: creates and closes the MV3 Offscreen Document (`src/offscreen/offscreen.html`) that hosts the built-in `onnxruntime-web` WASM model, allowing true 1-click memory release on stop.
- `host_permissions: ["<all_urls>"]`: injects the content script, reads the active tab hostname for per-site pausing, and lets the service worker or offscreen runtime fetch the Hugging Face model bundle (on first start), the optional local ONNX server, or a configured API host without page CORS restrictions.

The optional API key is stored unencrypted in `chrome.storage.local`, is never logged, and is sent only to the API endpoint you configure. Chunk Reader includes no analytics, telemetry, or remote code.

## Development

```bash
npm install        # install dependencies
npm run dev        # rebuild dist/ on source changes
npm run type-check # strict TypeScript check
npm test           # Vitest unit tests (97 deterministic tests + optional live WASM parity)
npm run build      # type-check and production build into dist/
npm run icons      # regenerate public/icons/*.png
```

### Build layout

Manifest V3 content scripts are classic scripts and cannot contain static ES module imports. Vite builds the popup and offscreen pages while `esbuild` bundles `src/content/content.ts` and `src/background/service-worker.ts` as IIFEs. `vite.config.ts` copies `manifest.json`, `content.css`, `public/icons/`, and only the minimal `onnxruntime-web` WASM runtime files (`ort-wasm-simd-threaded.wasm` and `ort-wasm-simd-threaded.mjs`) into `dist/`.

```text
dist/
├── manifest.json
├── content.js                    # classic content script bundle
├── content.css                   # baseline highlight styles
├── service-worker.js             # background bundle
├── icons/                        # 16, 32, 48, 128 px icons
├── ort/                          # minimal onnxruntime-web WASM runtime (2 files)
├── src/
│   ├── offscreen/offscreen.html  # MV3 offscreen ONNX runtime page
│   └── popup/popup.html          # settings page
└── assets/                       # hashed popup and offscreen JS/CSS
```

Reload the extension on `chrome://extensions` after each build, then reload the target tab.

### Project structure

```text
├── manifest.json                     # MV3 manifest, CSP, commands, icons, permissions
├── vite.config.ts                    # popup/offscreen build, ORT WASM copy, esbuild scripts
├── scripts/generate-icons.mjs        # dependency-free PNG icon generator
├── public/icons/                     # generated extension icons
├── docs/
│   ├── PROJECT_CONTRACT.md           # product goals and acceptance criteria
│   ├── ARCHITECTURE.md               # design decisions and trade-offs
│   └── screenshots/                  # README visual assets
├── src/
│   ├── background/service-worker.ts  # commands, badge, offscreen lifecycle, ONNX & AI proxy
│   ├── offscreen/
│   │   ├── offscreen.html, offscreen.ts # MV3 offscreen ORT-Web WASM runtime & Cache API
│   │   ├── tokenizer.ts              # pure-TS SentencePiece Unigram + Precompiled normalizer
│   │   └── decoder.ts                # 9-language detect, sliding windows, argmax & S/M/L DP
│   ├── chunker/
│   │   ├── types.ts                  # settings, chunk, granularity, ONNX and style types
│   │   ├── base.ts                   # IChunkerEngine interface
│   │   ├── registry.ts               # engine registry and fallback policy
│   │   ├── engines/
│   │   │   ├── browser-onnx-chunker.ts # built-in browser WASM ONNX adapter
│   │   │   ├── local-onnx-chunker.ts # local 9-language ONNX HTTP adapter
│   │   │   ├── local-rule-chunker.ts # offline compromise/two + 1D DP engine
│   │   │   ├── openai-compatible-chunker.ts
│   │   │   ├── openai-transport.ts   # fetch, timeout, and response parsing
│   │   │   └── spacy-chunker.ts      # reserved adapter stub
│   │   └── utils/
│   │       ├── lru-cache.ts          # LRU cache and deterministic hash
│   │       └── text.ts               # word counting and 9-language block detection
│   ├── content/
│   │   ├── content.ts                # settings, mouse, click, keyboard, and pacer controller
│   │   ├── content.css               # baseline highlight pseudo styles
│   │   ├── dom-locator.ts            # block scan, viewport finder, and text-node map
│   │   ├── renderer.ts               # CSS Custom Highlight and dark-surface adaptation
│   │   ├── pacer.ts                  # WPM timer and natural-rhythm delay model
│   │   └── float-widget.ts           # draggable shadow-DOM pill with SVG icons
│   ├── popup/
│   │   ├── popup.html, popup.ts, popup.css
│   └── utils/
│       ├── storage.ts                # validated settings storage and per-site pause
│       └── throttle.ts               # rAF throttle, debounce, and log throttle
└── tests/
    ├── chunker.test.ts               # engine, pacer, renderer, locator, and storage tests
    ├── content.test.ts               # controller and navigation tests
    ├── offscreen-decoder.test.ts     # 9-language tokenizer, decoder & optional live WASM parity
    ├── popup.test.ts                 # popup settings and ONNX controls tests
    ├── service-worker.test.ts        # background proxy, offscreen lifecycle, and badge tests
    └── fixtures/
        ├── onnx-parity-fixture.json  # Python-verified 9-language + mixed-script + modern-prose fixture
        └── reading-sample.html       # manual verification article
```

## Known limitations

- Requires Chrome or Edge 109+ for the CSS Custom Highlight API and MV3 Offscreen Documents. Other browsers are untested.
- Scans only the top document frame. Text inside iframes and open page shadow roots is not scanned.
- Block detection skips navigation, buttons, forms, `pre` and `code`, citation superscripts, math containers, and short UI labels (fewer than 20 Latin letters or 12 CJK/Hangul characters).
- The offline **Local rules** engine targets English syntax. For the other 8 languages (`es`, `fr`, `ja`, `ko`, `de`, `zh`, `it`, `pt`), run the [multilingual-idea-unit-chunker](https://github.com/duzui300/multilingual-idea-unit-chunker) local ONNX server or configure **Custom AI**.
- Settings live in a single `chrome.storage.local` object, so concurrent writes across views resolve as last write wins.

## Troubleshooting

- **Nothing highlights.** Reload the tab after installing or reloading the extension, check whether the site is paused in the popup, press `Alt+C`, and verify Chrome or Edge 105+. Content scripts cannot run on `chrome://` pages or the Chrome Web Store.
- **Status dot shows `Fallback`.** Start the local server from [multilingual-idea-unit-chunker](https://github.com/duzui300/multilingual-idea-unit-chunker) (`scripts/start_server.ps1` or `python scripts/run_server.py`) for Local ONNX, or verify your **Custom AI** endpoint using the popup test button. Hover the pill status dot to see the last error.
- **No highlight on a local `file://` page.** Turn on **Allow access to file URLs** on the extension details page.
- **Shortcut does nothing.** Check `chrome://extensions/shortcuts` for conflicts on `Alt+C`.

## Further reading

- [docs/PROJECT_CONTRACT.md](docs/PROJECT_CONTRACT.md): product goals and acceptance criteria.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): design decisions and trade-offs.
- [CHANGELOG.md](CHANGELOG.md): version history.

## License

MIT. See [LICENSE](LICENSE).
