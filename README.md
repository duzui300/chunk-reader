# Chunk Reader

> A Manifest V3 browser extension (Chrome / Edge) that trains your eyes to read English in meaningful **chunks** (syntactic phrases) instead of word by word.

Chunk Reader highlights one idea unit at a time using the **CSS Custom Highlight API**, so web pages keep their original DOM, event listeners, and layout. Follow phrases with your mouse, step through chunks with the keyboard, or let the natural-rhythm auto-pacer pull your eyes forward at your target WPM.

<!-- SCREENSHOT SLOT: Hero (1280x720) — Active chunk highlight + subtle next-chunk preview + floating pill on a clean English article -->
<!-- Uncomment once docs/screenshots/hero-reading.png is added:
![Chunk Reader highlighting syntactic phrases on an English article](docs/screenshots/hero-reading.png)
-->
> **[Screenshot placeholder: `docs/screenshots/hero-reading.png`]**
> Active chunk highlight + parafoveal next-chunk preview + floating control pill on an English article.

## Why Chunk Reader

- **Zero DOM mutation**: renders via `CSS.highlights`, never wrapping or splitting text nodes, so React/Vue/Next.js apps and code blocks stay intact.
- **Built for real eye movement**: highlights the active phrase and optionally previews the next phrase (`Next-chunk preview`) so your eyes leap cleanly from unit to unit.
- **Natural-rhythm auto-pacer**: adds subtle breathing pauses at commas, sentence endings, and paragraph transitions, plus gentle word-length weighting so pacing feels human instead of mechanical.
- **Light and dark page friendly**: automatically detects dark page backgrounds and adapts highlight opacity and text contrast, with both **Highlight** (soft tint) and **Underline** (minimal line) styles.
- **Offline-first with optional AI**: ships with a deterministic offline `compromise/two` + 1D dynamic-programming syntactic chunker, plus an OpenAI-compatible API engine with LRU caching and silent local fallback.
- **Stays out of your way**: starts from the paragraph currently in your viewport, pauses per-site with one click, ignores Wikipedia-style citation superscripts and ARIA chrome, and guards against accidental mouse jitter during keyboard reading.

## Screenshots

<!-- SCREENSHOT SLOT: Gallery — Uncomment each image once placed in docs/screenshots/ -->
| Dark mode + Spotlight focus | Extension Popup |
| :---: | :---: |
| <!-- ![Dark mode with Spotlight focus](docs/screenshots/dark-mode-spotlight.png) --> **[Placeholder: `docs/screenshots/dark-mode-spotlight.png`]**<br>Adaptive dark-surface highlight with Spotlight dimming | <!-- ![Chunk Reader popup settings](docs/screenshots/popup-settings.png) --> **[Placeholder: `docs/screenshots/popup-settings.png`]**<br>Per-site pause bar, engine selector, Highlight/Underline style, and swatches |

<!-- SCREENSHOT SLOT: Floating Pill (560x160)
![Floating control pill with WPM, granularity, spotlight toggle, and reading progress bar](docs/screenshots/floating-pill.png)
-->
> **[Screenshot placeholder: `docs/screenshots/floating-pill.png`]**
> Draggable floating pill with play/pause, WPM, S/M/L granularity, Spotlight toggle, engine status dot, and hairline reading progress bar.

See [docs/screenshots/README.md](docs/screenshots/README.md) for the exact screenshot checklist and dimensions.

## Quick start

**Prerequisites:** Node.js ≥ 18, npm ≥ 9, and Chrome or Edge ≥ 105.

```bash
npm install
npm run build
```

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the generated `dist/` directory.
4. Open any English article and move your mouse over a paragraph, or press `Space` to start pacing from the current viewport. Press `Alt+C` to toggle reading mode.

To test locally, open [tests/fixtures/reading-sample.html](tests/fixtures/reading-sample.html). For `file://` pages, enable **Allow access to file URLs** on the extension's details page.

## Controls

| Control | Action |
| --- | --- |
| `Alt+C` | Toggle chunk reading on/off (or resume a paused site) |
| Mouse move / Click | Highlight the phrase under the cursor; click plain text to anchor or redirect pacing |
| `ArrowRight` / `ArrowLeft` | Step to the next / previous chunk (starts from the current viewport) |
| `Shift+ArrowRight` / `Shift+ArrowLeft` | Jump to the next / previous paragraph |
| `Space` | Start or pause the auto-pacer |
| `[` / `]` (or `ArrowDown` / `ArrowUp` while pacing) | Decrease / increase reading speed by 25 WPM |
| `S` (while reading) | Toggle Spotlight focus mode |
| `Escape` | Pause the pacer and clear the highlight |

The draggable floating pill (persisted per tab) provides play/pause, ±25 WPM, S/M/L granularity, a 1-click Spotlight toggle, an engine status dot, a hairline reading progress bar, minimize, and turn-off controls.

In the popup, you can also pause Chunk Reader on the current site (`Pause site`), switch between **Highlight** and **Underline** styles, toggle **Next-chunk preview**, **Natural rhythm pacing**, **Hover highlight**, and **Keyboard navigation**, and pick from five color swatches (warm amber, mint green, ice blue, lavender, coral pink).

### Granularity

| Mode | Typical span | Best for |
| --- | --- | --- |
| Short | 2–4 words | Syntax repair, dense sentences |
| Standard | 4–7 words | Everyday articles and documentation |
| Long | 7–12 words / clauses | Clause-level fluency and exam reading |

## Chunking engines

### Local rule engine (default)

Runs entirely offline using `compromise/two`'s part-of-speech tags plus contextual disambiguation and 1D dynamic-programming boundary scoring for:

- determiners, hyphenated compounds, and multi-word noun phrases,
- auxiliary + verb predicates (`has been carefully examining`) and phrasal verbs,
- infinitives (`to widen`, `in order to start`) and prepositional phrases (`under reduced funding`),
- subordinating conjunctions and relative clauses (`although`, `because`, `which`, `that`, …),
- clause-ending commas, semicolons, colons, dashes, quotes, and parentheticals.

Each sentence is segmented globally toward the target granularity without crossing strong grammatical dependencies or bridging across clause-ending punctuation. It is deterministic, private, and always available.

### OpenAI-compatible AI engine

Enable **Custom AI** in the popup and provide:

- **API Base URL**: `https://api.openai.com/v1`, `https://api.deepseek.com`, `http://localhost:11434`, …
- **API Key**: optional for local servers, sent as `Authorization: Bearer …`
- **Model**: e.g. `gpt-4o-mini`, `deepseek-chat`, `llama3`
- **Request timeout (ms)**: configurable from `1000` to `30000` ms

The URL is normalized: a bare host gets `/v1/chat/completions`, an existing `/v1` path gets `/chat/completions`, and a full endpoint is used as-is. Requests are executed by the extension's background service worker (never the page), which avoids page CORS/CSP restrictions and keeps credentials isolated from content scripts. Results are mapped back to exact source offsets on word boundaries; responses with less than 80% alignment are rejected and fall back to the local engine automatically.

- **Test connection** in the popup sends a minimal request and reports the result.
- Successful chunk results are cached per block and granularity in an LRU (200 entries); concurrent requests for the same block are de-duplicated.
- Blocks longer than 6,000 characters are routed to the local engine to keep requests bounded.

### spaCy engine slot

The popup shows it as *Soon*. Selecting it falls back to the local engine with a warned status. `SpacyChunker` documents the intended integration point for a future WASM or local dependency-parse backend.

## Permissions and privacy

- `storage`: settings, per-site pause list, and the optional API key, stored in `chrome.storage.local`.
- `host_permissions: ["<all_urls>"]`: needed to inject the content script, detect the active tab's hostname for per-site pausing, and let the service worker call a user-configured API host without page CORS restrictions.

The API key is stored **unencrypted** in extension storage, is never logged, and is only sent to the endpoint you configure. There is no analytics, telemetry, or remote code.

## Development

```bash
npm install        # install dependencies
npm run dev        # rebuild dist/ on source changes (reload the extension afterwards)
npm run type-check # strict TypeScript check
npm test           # Vitest unit tests
npm run build      # type-check + production build into dist/
npm run icons      # regenerate public/icons/*.png
```

### Build layout

Manifest V3 content scripts are classic scripts and cannot contain static ES module imports. Vite builds the popup page, while `esbuild` bundles `src/content/content.ts` and `src/background/service-worker.ts` separately as IIFEs. `vite.config.ts` copies `manifest.json`, `content.css`, and (via Vite's `public/`) the icons into `dist/`.

```text
dist/
├── manifest.json
├── content.js              # classic content script bundle
├── content.css             # baseline highlight styles
├── service-worker.js       # background bundle
├── icons/                  # 16/32/48/128 px icons
├── src/popup/popup.html    # settings page (path referenced by manifest)
└── assets/                 # hashed popup JS/CSS
```

Reload the extension on `chrome://extensions` after each build, then reload the page under test.

### Project structure

```text
├── manifest.json                     # MV3 manifest, commands, icons, permissions
├── vite.config.ts                    # popup build + esbuild script bundling
├── scripts/generate-icons.mjs        # dependency-free PNG icon generator
├── public/icons/                     # generated extension icons
├── docs/
│   ├── PROJECT_CONTRACT.md           # product contract and acceptance criteria
│   ├── ARCHITECTURE.md               # implementation decisions and trade-offs
│   └── screenshots/                  # README screenshot assets & checklist
├── src/
│   ├── background/service-worker.ts  # commands, badge, AI request proxy
│   ├── chunker/
│   │   ├── types.ts                  # settings, chunk, granularity, style types
│   │   ├── base.ts                   # IChunkerEngine interface
│   │   ├── registry.ts               # engine registry + fallback
│   │   ├── engines/
│   │   │   ├── local-rule-chunker.ts
│   │   │   ├── openai-compatible-chunker.ts
│   │   │   ├── openai-transport.ts   # fetch/timeout/parsing transport
│   │   │   └── spacy-chunker.ts      # reserved adapter stub
│   │   └── utils/
│   │       ├── lru-cache.ts          # LRU + deterministic hash
│   │       └── text.ts               # word counting / English detection
│   ├── content/
│   │   ├── content.ts                # controller: settings, mouse, click, keys, pacer
│   │   ├── content.css               # baseline highlight pseudo styles
│   │   ├── dom-locator.ts            # block scan, viewport finder, text-node map
│   │   ├── renderer.ts               # CSS Custom Highlight, dark adaptation, styles
│   │   ├── pacer.ts                  # WPM timer + natural rhythm delay model
│   │   └── float-widget.ts           # draggable shadow-DOM pill with SVG icons
│   ├── popup/
│   │   ├── popup.html, popup.ts, popup.css
│   └── utils/
│       ├── storage.ts                # validated settings read/write + host pause
│       └── throttle.ts               # rAF throttle, debounce, log throttle
└── tests/
    ├── chunker.test.ts               # engine, pacer, renderer, locator, storage tests
    └── fixtures/reading-sample.html  # manual verification article
```

### Manual verification checklist

1. Build and load `dist/` as an unpacked extension.
2. Open `tests/fixtures/reading-sample.html` (allow file URLs) or a real article (e.g. Wikipedia or a dark-mode docs page).
3. Confirm mouse-follow highlight lands on natural phrases, next-chunk preview appears softly ahead, and page layout is unchanged.
4. Scroll halfway down and press `Space` or `ArrowRight`; confirm reading starts in the current viewport rather than jumping to the top.
5. Test `Shift+ArrowRight`/`Shift+ArrowLeft` (paragraph jump), `[`/`]` and `ArrowUp`/`ArrowDown` while pacing (WPM), `S` (Spotlight), and clicking plain text to anchor.
6. Switch Highlight vs Underline style, Spotlight focus, and S/M/L granularity in the popup and floating pill.
7. Click **Pause site** in the popup and verify reading pauses only on that hostname; press `Alt+C` to resume it.
8. Confirm inline `<code>`, `<pre>`, and Wikipedia citation superscripts (`[1]`) are not highlighted.

## Known limitations

- **Chrome / Edge 105+** are required for the CSS Custom Highlight API. Other browsers are untested.
- Only the **top frame** is processed; text in iframes and inside page shadow roots is not scanned.
- Block detection is heuristic: navigation, buttons, forms, `pre`/`code`, citation superscripts, and mostly non-Latin text are skipped by design. Very short blocks (fewer than 20 Latin letters) are ignored.
- The AI engine supports OpenAI-compatible `/chat/completions` APIs only (Azure's `api-version` deployment URLs are not handled) and caps each block at 6,000 characters.
- Settings live in a single `chrome.storage.local` object; simultaneous writes across different browser views can race (last write wins).
- The API key is not encrypted at rest; anyone with access to the browser profile can read extension storage.

## Troubleshooting

- **Nothing highlights:** reload the page after installing/reloading the extension; check if the current site is paused in the popup; press `Alt+C`; confirm Chrome ≥ 105. Chrome Web Store and `chrome://` pages do not allow content scripts.
- **AI status shows `Fallback`:** open the popup, use **Test connection**, and check the base URL/model/key. The pill's status dot tooltip contains the last error.
- **No highlight in a `<p>` on a local file:** enable *Allow access to file URLs* for the extension.
- **Shortcut does nothing:** another extension may own `Alt+C`; change it at `chrome://extensions/shortcuts`.

## Further reading

- [docs/PROJECT_CONTRACT.md](docs/PROJECT_CONTRACT.md): product goals, capabilities, and acceptance criteria.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): key design decisions and trade-offs.
- [CHANGELOG.md](CHANGELOG.md): version history and unreleased changes.

No license has been selected for this repository yet.
