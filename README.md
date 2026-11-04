# Chunk Reader 📖

> A modern browser extension (Manifest V3) that trains your eyes to read English in meaningful "chunks" (syntactic phrases) rather than word-by-word.

---

## Features

- 🧠 **Extensible Chunking Architecture**:
  - **Local Rule Chunker** (Default): Built-in NLP parser (Compromise.js) running 100% locally with zero latency, zero API costs, and full privacy.
  - **OpenAI-Compatible AI Chunker**: Connect your own LLM endpoint (DeepSeek, OpenAI, Ollama, LM Studio, etc.) with automatic LRU caching and graceful offline fallback.
  - **Modular Registry**: Standard `IChunkerEngine` interface ready for future engines like spaCy.
- 🎯 **Chunk Granularity**: Switch between **Short** (2–4 words), **Standard** (4–7 words), and **Long** (clauses).
- 🛡️ **Zero-DOM Mutation Highlighting**: Powered by the modern **CSS Custom Highlight API** (`CSS.highlights`). Never breaks website layouts, event listeners, or Single Page Apps (React/Vue).
- 🔦 **Spotlight Mode**: Optional visual dimming of the rest of the paragraph to sharpen focus on the active phrase.
- 🖱️ **Mouse Follow**: Instantly highlights the phrase directly under your mouse cursor.
- ⌨️ **Keyboard Stepping**: Use `ArrowLeft` and `ArrowRight` to step through chunks without touching the mouse.
- ⏱️ **Auto-Pacer**: Automatic teleprompter-style chunk progression at your target WPM (Words Per Minute) to eliminate regression and boost reading speed.
- 💊 **Floating Pill Widget**: Draggable, collapsible page overlay for quick speed and granularity adjustments.

---

## Project Structure

```text
├── docs/
│   └── PROJECT_CONTRACT.md              # Core specifications and requirements
├── manifest.json                        # Manifest V3 extension configuration
├── src/
│   ├── background/
│   │   └── service-worker.ts            # Extension background worker & shortcut handler
│   ├── chunker/                         # Extensible Chunking Core
│   │   ├── types.ts                     # Types & configuration models
│   │   ├── base.ts                      # IChunkerEngine interface
│   │   ├── registry.ts                  # Engine registry & factory
│   │   ├── engines/
│   │   │   ├── local-rule-chunker.ts    # Compromise.js local syntactic chunker
│   │   │   ├── openai-compatible-chunker.ts # OpenAI / DeepSeek / Ollama adapter
│   │   │   └── spacy-chunker.ts         # Reserved spaCy adapter stub
│   │   └── utils/
│   │       └── lru-cache.ts             # Chunk query cache
│   ├── content/
│   │   ├── content.ts                   # Content script orchestrator
│   │   ├── content.css                  # Highlight & floating widget styles
│   │   ├── dom-locator.ts               # Cursor-to-chunk text range resolver
│   │   ├── renderer.ts                  # CSS Custom Highlight manager
│   │   ├── pacer.ts                     # WPM-based auto-stepping controller
│   │   └── float-widget.ts              # Floating on-page capsule UI
│   ├── popup/
│   │   ├── popup.html                   # Settings page
│   │   ├── popup.ts                     # Settings logic & API test
│   │   └── popup.css                    # Settings UI styles
│   └── utils/
│       ├── storage.ts                   # chrome.storage helper & defaults
│       └── throttle.ts                  # RequestAnimationFrame / debounce utilities
└── tests/
    └── chunker.test.ts                  # Chunker engine unit tests
```

---

## Development & Build

### Prerequisites
- Node.js >= 18.0.0
- npm >= 9.0.0

### Install Dependencies
```bash
npm install
```

### Build Extension
```bash
npm run build
```
The compiled extension will be output to the `dist/` directory.

### Run Tests
```bash
npm test
```

### Type Check
```bash
npm run type-check
```

---

## Loading in Browser

1. Open Chrome / Edge and navigate to `chrome://extensions`.
2. Toggle on **Developer mode** in the top right corner.
3. Click **Load unpacked** and select the `dist/` directory inside this repository.
4. Pin the **Chunk Reader** extension to your toolbar.
5. Open any English article (e.g. Wikipedia, BBC, Medium), press `Alt+C` or click the extension icon to begin reading in chunks!
