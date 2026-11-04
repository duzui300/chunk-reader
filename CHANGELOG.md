# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Keyboard navigation toggle in the popup (enabled by default). When disabled, the content script leaves `ArrowLeft`/`ArrowRight` to the browser for native scrolling and caret navigation.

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
