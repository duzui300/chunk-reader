# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Keyboard navigation toggle in the popup (enabled by default). When disabled, the content script leaves `ArrowLeft`/`ArrowRight` and `Space` to the browser for native scrolling and caret navigation.
- Hover highlight toggle in the popup so users can opt out of mouse-follow highlighting when using keyboard/pacer-only reading.
- Configurable OpenAI request timeout (1,000–30,000 ms) in the popup settings panel.
- Close (`×`) button on the floating pill to disable reading mode directly from the page.

### Changed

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
