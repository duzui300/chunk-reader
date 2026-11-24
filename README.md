# Chunk Reader 📖

> A Manifest V3 browser extension (Chrome / Edge) that trains your eyes to read English in meaningful **chunks** — syntactic phrases — instead of word by word.

Chunk Reader highlights one idea unit at a time with the **CSS Custom Highlight API**, so pages keep their original DOM, event listeners, and layout. Follow the highlight with your mouse, step through phrases with the arrow keys, or let the auto-pacer pull your eyes forward at a fixed WPM.

---

## Status

Version `0.1.0`, implemented from [docs/PROJECT_CONTRACT.md](docs/PROJECT_CONTRACT.md) and [chunk_reader_implementation_plan.md](chunk_reader_implementation_plan.md).

- Extensible `IChunkerEngine` architecture with a registry and automatic fallback.
- **Local rule engine** (default): offline `compromise.js` POS tagging plus deterministic phrase boundaries.
- **OpenAI-compatible AI engine**: any `/chat/completions` endpoint (OpenAI, DeepSeek, Ollama, LM Studio, SiliconFlow, …), with LRU caching, request de-duplication, and silent fallback when the network or endpoint fails.
- **spaCy engine slot**: interface stub reserved for a future WASM/sidecar dependency parser.
- Short / standard / long granularity, mouse-follow highlight, arrow-key stepping, auto-pacer, spotlight focus, five highlight colors, popup settings, and a draggable on-page pill.

## Quick start

**Prerequisites:** Node.js ≥ 18, npm ≥ 9, and Chrome or Edge ≥ 105.

```bash
npm install
npm run build
```

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the generated `dist/` directory.
4. Open any English article and move the mouse over a paragraph. Press `Alt+C` to toggle reading mode.

To test locally, open [tests/fixtures/reading-sample.html](tests/fixtures/reading-sample.html). For `file://` pages, enable **Allow access to file URLs** on the extension's details page.

## Using it

| Control | Action |
| --- | --- |
| `Alt+C` | Toggle chunk reading on/off |
| Mouse move | Highlight the phrase under the cursor |
| `ArrowRight` / `ArrowLeft` | Step to the next / previous chunk (can be disabled in settings) |
| `Space` | Start or pause the auto-pacer |
| `Escape` | Pause the pacer and clear the highlight |

The floating pill (bottom-right, draggable via its grip) offers play/pause, ±25 WPM, S/M/L granularity, an engine status dot, a minimize button, and a turn-off button. All settings can also be changed in the extension popup, which is the canonical place for engine and theme configuration. The popup's **Hover highlight** switch (on by default) toggles mouse-follow highlighting, and **Keyboard navigation** (on by default) controls whether `ArrowRight`/`ArrowLeft` and `Space` control chunk reading; when it is off, those keys keep their native browser scrolling and caret behavior.

### Granularity

| Mode | Typical span | Best for |
| --- | --- | --- |
| Short | 2–4 words | Syntax repair, dense sentences |
| Standard | 4–7 words | Everyday articles and documentation |
| Long | 7–12 words / clauses | Clause-level fluency and exam reading |

### Highlight colors

Warm amber (default), mint green, ice blue, lavender, and coral pink. **Spotlight focus** dims the rest of the active paragraph with a second CSS highlight.

## Chunking engines

### Local rule engine (default)

Runs entirely offline using `compromise/two`'s part-of-speech tags plus contextual disambiguation and 1D dynamic-programming boundary scoring for:

- determiners, hyphenated compounds, and multi-word noun phrases,
- auxiliary + verb predicates (`has been carefully examining`) and phrasal verbs,
- infinitives (`to widen`, `in order to start`) and prepositional phrases (`under reduced funding`),
- subordinating conjunctions and relative clauses (`although`, `because`, `which`, `that`, …),
- commas, semicolons, colons, dashes, quotes, and parentheticals.

Each sentence is segmented globally toward the target granularity without crossing strong grammatical dependencies. It is deterministic, private, and always available.

### OpenAI-compatible AI engine

Enable **Custom AI** in the popup and provide:

- **API Base URL** — `https://api.openai.com/v1`, `https://api.deepseek.com`, `http://localhost:11434`, …
- **API Key** — optional for local servers, sent as `Authorization: Bearer …`
- **Model** — e.g. `gpt-4o-mini`, `deepseek-chat`, `llama3`

The URL is normalized: a bare host gets `/v1/chat/completions`, an existing `/v1` path gets `/chat/completions`, and a full endpoint is used as-is. Requests are executed by the extension's background service worker (not the page), which avoids page CORS/CSP restrictions. Results are mapped back to exact source offsets; responses that do not align well are rejected.

- **Test connection** in the popup sends a minimal request and reports the result.
- Successful chunk results are cached per block and granularity in an LRU (200 entries); concurrent requests for the same block are de-duplicated.
- If the endpoint fails, times out, returns malformed chunks, or is not configured, the registry falls back to the local engine and reports `Fallback` on the pill status dot. Reading never stalls.
- Blocks longer than 6,000 characters are routed to the local engine to keep requests bounded.

### spaCy engine slot

The popup shows it as *Soon*. Selecting it (only possible if set manually in storage) falls back to the local engine with a warned status. The `SpacyChunker` class documents the intended integration point.

## Permissions and privacy

- `storage` — settings and the optional API key, stored in `chrome.storage.local`.
- `host_permissions: ["<all_urls>"]` — needed to inject the content script and to let the service worker call a user-configured API host without page CORS restrictions.

The API key is stored **unencrypted** in extension storage, is never logged, and is only sent to the endpoint you configure. There is no analytics, telemetry, or remote code. All matching runs against local bundled code.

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

Manifest V3 content scripts are classic scripts, so they cannot contain ES module imports. Vite builds the popup page, while `esbuild` bundles `src/content/content.ts` and `src/background/service-worker.ts` separately as IIFEs. `vite.config.ts` copies `manifest.json`, `content.css`, and (via Vite's `public/`) the icons into `dist/`.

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
│   └── ARCHITECTURE.md               # implementation decisions and trade-offs
├── src/
│   ├── background/service-worker.ts  # commands, badge, AI request proxy
│   ├── chunker/
│   │   ├── types.ts                  # settings, chunk, granularity types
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
│   │   ├── content.ts                # controller: settings, mouse, keys, pacer
│   │   ├── content.css               # baseline highlight pseudo styles
│   │   ├── dom-locator.ts            # block scan + text-node offset map
│   │   ├── renderer.ts               # CSS Custom Highlight + theme
│   │   ├── pacer.ts                  # WPM timer
│   │   └── float-widget.ts           # draggable shadow-DOM pill
│   ├── popup/
│   │   ├── popup.html, popup.ts, popup.css
│   └── utils/
│       ├── storage.ts                # validated settings read/write
│       └── throttle.ts               # rAF throttle, debounce, log throttle
└── tests/
    ├── chunker.test.ts               # engine, registry, cache, URL, hashing tests
    └── fixtures/reading-sample.html  # manual verification article
```

### Manual verification checklist

1. Build and load `dist/` as an unpacked extension.
2. Open `tests/fixtures/reading-sample.html` (allow file URLs) or a normal article.
3. Confirm mouse-follow highlight lands on sensible phrases and the page layout is unchanged.
4. Step with `ArrowRight` / `ArrowLeft`; use `Space` to pace and pause; toggle with `Alt+C`.
5. Switch S/M/L in the pill and popup; check that chunks grow from 2–4 to 7–12 words.
6. Enable spotlight and change the highlight color in the popup.
7. Configure an AI endpoint, run **Test connection**, then verify the pill shows `AI`; break the key/URL and verify it switches to `Fallback` while reading continues.
8. Confirm inline `<code>` and `<pre>` blocks are not highlighted.

## Known limitations

- **Chrome / Edge 105+** are required for the CSS Custom Highlight API. Other browsers are untested.
- Only the **top frame** is processed; text in iframes and inside page shadow roots is not scanned.
- Block detection is heuristic: navigation, buttons, forms, `pre`/`code`, and mostly non-Latin text are skipped by design. Very short blocks (fewer than ~20 Latin letters) are ignored.
- The AI engine supports OpenAI-compatible `/chat/completions` APIs only (Azure's `api-version` deployment URLs are not handled) and caps each block at 6,000 characters.
- Settings live in a single `chrome.storage.local` object; simultaneous writes from two extension views can theoretically race (last write wins).
- The API key is not encrypted at rest; anyone with access to the browser profile can read extension storage.
- Browser automation isn't part of this repository; the UI checklist above is manual. Automated tests cover the chunking engines, fallback, cache, and URL/response parsing.
- The spaCy engine is an architectural placeholder and intentionally throws, triggering local fallback.

## Troubleshooting

- **Nothing highlights:** reload the page after installing/reloading the extension; press `Alt+C`; confirm Chrome ≥ 105. Chrome Web Store and `chrome://` pages don't allow content scripts.
- **AI status shows `Fallback`:** open the popup, use **Test connection**, and check the base URL/model/key. The pill's status dot tooltip contains the last error.
- **No highlight in a `<p>` on a local file:** enable *Allow access to file URLs* for the extension.
- **Shortcut does nothing:** another extension may own `Alt+C`; change it at `chrome://extensions/shortcuts`.

## Further reading

- [docs/PROJECT_CONTRACT.md](docs/PROJECT_CONTRACT.md) — goals, capabilities, acceptance criteria.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — key design decisions and trade-offs.
- [chunk_reader_implementation_plan.md](chunk_reader_implementation_plan.md) — the original implementation plan.

No license has been selected for this repository.
