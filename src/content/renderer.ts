const ACTIVE_HIGHLIGHT = 'chunk-reader-active';
const DIM_HIGHLIGHT = 'chunk-reader-dim';
const DEFAULT_THEME = '#ffe58f';
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Renders the active chunk with the CSS Custom Highlight API. No host DOM text
 * nodes are split, wrapped, or modified. The theme is applied through a
 * constructed stylesheet (adoptedStyleSheets), which avoids injecting nodes or
 * being blocked by strict page CSPs.
 */
export class ChunkHighlightRenderer {
  private readonly supported: boolean;
  private readonly activeHighlight: Highlight | null;
  private readonly dimHighlight: Highlight | null;
  private styleSheet: CSSStyleSheet | null = null;
  private styleElement: HTMLStyleElement | null = null;
  private themeColor = DEFAULT_THEME;
  private spotlight = false;

  constructor() {
    this.supported =
      typeof CSS !== 'undefined' &&
      typeof Highlight !== 'undefined' &&
      typeof CSS.highlights !== 'undefined';

    if (this.supported) {
      this.activeHighlight = new Highlight();
      this.dimHighlight = new Highlight();
      CSS.highlights.set(ACTIVE_HIGHLIGHT, this.activeHighlight);
      CSS.highlights.set(DIM_HIGHLIGHT, this.dimHighlight);
      this.syncStyles();
    } else {
      this.activeHighlight = null;
      this.dimHighlight = null;
    }
  }

  get isSupported(): boolean {
    return this.supported;
  }

  setThemeColor(color: string): void {
    this.themeColor = HEX_COLOR.test(color) ? color : DEFAULT_THEME;
    if (this.supported) this.syncStyles();
  }

  setSpotlight(enabled: boolean): void {
    this.spotlight = enabled;
    if (!enabled) this.dimHighlight?.clear();
  }

  render(active: Range | Range[] | null, dimRanges: Range[]): void {
    if (!this.supported) return;

    this.activeHighlight?.clear();
    this.dimHighlight?.clear();

    if (Array.isArray(active)) {
      for (const range of active) this.activeHighlight?.add(range);
    } else if (active) {
      this.activeHighlight?.add(active);
    }

    if (this.spotlight) {
      for (const range of dimRanges) this.dimHighlight?.add(range);
    }
  }

  clear(): void {
    this.activeHighlight?.clear();
    this.dimHighlight?.clear();
  }

  destroy(): void {
    this.clear();

    if (this.supported) {
      CSS.highlights.delete(ACTIVE_HIGHLIGHT);
      CSS.highlights.delete(DIM_HIGHLIGHT);
    }

    if (this.styleSheet) {
      try {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
          (sheet) => sheet !== this.styleSheet
        );
      } catch {
        // Ignore environments that do not allow mutation of adoptedStyleSheets.
      }
      this.styleSheet = null;
    }

    this.styleElement?.remove();
    this.styleElement = null;
  }

  private syncStyles(): void {
    const css = [
      `::highlight(${ACTIVE_HIGHLIGHT}) {`,
      `  background-color: ${this.themeColor} !important;`,
      '  color: #10131a !important;',
      '  text-decoration: inherit;',
      '}',
      `::highlight(${DIM_HIGHLIGHT}) {`,
      '  color: rgba(107, 114, 128, 0.42) !important;',
      '  background-color: transparent !important;',
      '}'
    ].join('\n');

    try {
      if (!this.styleSheet && 'adoptedStyleSheets' in document) {
        this.styleSheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.styleSheet];
      }
      if (this.styleSheet) {
        this.styleSheet.replaceSync(css);
        return;
      }
    } catch {
      // Fall through to a style element.
    }

    if (!this.styleElement) {
      this.styleElement = document.createElement('style');
      this.styleElement.id = 'chunk-reader-highlight-style';
      (document.head ?? document.documentElement).appendChild(this.styleElement);
    }
    this.styleElement.textContent = css;
  }
}
