import { clampWpm, type Granularity } from '../chunker/types';

export type WidgetTone = 'ok' | 'warn' | 'error';

export interface FloatWidgetCallbacks {
  onTogglePacer: () => void;
  onWpmChange: (wpm: number) => void;
  onGranularityChange: (granularity: Granularity) => void;
  onDisable?: () => void;
}

export interface FloatWidgetState {
  playing: boolean;
  wpm: number;
  granularity: Granularity;
  collapsed: boolean;
  engineLabel: string;
  engineTone: WidgetTone;
}

const HOST_STYLES = [
  'position: fixed',
  'right: 18px',
  'bottom: 18px',
  'z-index: 2147483647',
  'display: none',
  'width: max-content',
  'max-width: calc(100vw - 24px)',
  'font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
].join('; ');

const SHADOW_STYLES = `
  :host { all: initial; }
  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  .shell { display: inline-flex; align-items: center; }
  .pill {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 9px 7px 8px;
    border-radius: 999px;
    background: rgba(19, 22, 30, 0.9);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.32), 0 2px 6px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    backdrop-filter: blur(14px) saturate(150%);
    color: #f3f5fa;
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 12px;
    line-height: 1;
    user-select: none;
    -webkit-user-select: none;
  }
  .pill.is-playing {
    border-color: rgba(255, 209, 102, 0.45);
    box-shadow: 0 10px 32px rgba(0, 0, 0, 0.34), 0 0 0 1px rgba(255, 209, 102, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  }
  button {
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    padding: 0;
    margin: 0;
    cursor: pointer;
  }
  button:focus-visible { outline: 2px solid #ffd166; outline-offset: 2px; }
  .grip {
    width: 9px;
    height: 20px;
    border-radius: 4px;
    cursor: grab;
    background-image: radial-gradient(circle, rgba(255, 255, 255, 0.42) 1px, transparent 1.3px);
    background-size: 4px 4px;
    background-position: center;
    opacity: 0.7;
    flex: 0 0 auto;
  }
  .grip:active { cursor: grabbing; }
  .icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    transition: background-color 0.15s ease, color 0.15s ease;
    flex: 0 0 auto;
  }
  .icon:hover { background: rgba(255, 255, 255, 0.12); }
  .play { background: rgba(255, 209, 102, 0.16); color: #ffd166; }
  .play:hover { background: rgba(255, 209, 102, 0.26); }
  .play-icon { font-size: 11px; letter-spacing: 0.5px; transform: translateX(0.5px); }
  .pill.is-playing .play { background: #ffd166; color: #191b22; }
  .speed {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 2px;
    border-left: 1px solid rgba(255, 255, 255, 0.09);
    border-right: 1px solid rgba(255, 255, 255, 0.09);
  }
  .mini {
    width: 18px;
    height: 24px;
    border-radius: 6px;
    color: rgba(255, 255, 255, 0.62);
    font-size: 13px;
  }
  .mini:hover { color: #fff; background: rgba(255, 255, 255, 0.1); }
  .wpm-value {
    min-width: 28px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    font-size: 11.5px;
    color: #f3f5fa;
  }
  .gran { display: flex; align-items: center; gap: 2px; }
  .gran-btn {
    width: 22px;
    height: 22px;
    border-radius: 7px;
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.3px;
    color: rgba(255, 255, 255, 0.48);
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .gran-btn:hover { color: #fff; background: rgba(255, 255, 255, 0.1); }
  .gran-btn.active { color: #191b22; background: #ffd166; }
  .engine { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 72px; }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #34d399;
    flex: 0 0 auto;
    box-shadow: 0 0 0 2px rgba(52, 211, 153, 0.15);
  }
  .dot.tone-warn { background: #fbbf24; box-shadow: 0 0 0 2px rgba(251, 191, 36, 0.15); }
  .dot.tone-error { background: #f87171; box-shadow: 0 0 0 2px rgba(248, 113, 113, 0.15); }
  .engine-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 9.5px;
    font-weight: 600;
    letter-spacing: 0.35px;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.6);
  }
  .collapse, .close { color: rgba(255, 255, 255, 0.45); font-size: 14px; }
  .collapse:hover, .close:hover { color: #fff; }
  .close { font-size: 13px; width: 22px; height: 22px; }
  .mini-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 38px;
    padding: 0 12px;
    border-radius: 999px;
    background: rgba(19, 22, 30, 0.9);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
    backdrop-filter: blur(14px);
    color: #f3f5fa;
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    user-select: none;
    -webkit-user-select: none;
  }
  .mini-badge.is-playing { border-color: rgba(255, 209, 102, 0.55); }
  .badge-mark { font-size: 11px; font-weight: 800; letter-spacing: 0.5px; color: #ffd166; }
  @media (prefers-reduced-motion: reduce) {
    .icon, .gran-btn { transition: none; }
  }
`;

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function createButton(
  className: string,
  ariaLabel: string,
  title?: string,
  data?: Record<string, string>
): HTMLButtonElement {
  const button = createElement('button', className);
  button.type = 'button';
  button.setAttribute('aria-label', ariaLabel);
  if (title) button.title = title;
  if (data) {
    for (const [key, value] of Object.entries(data)) button.dataset[key] = value;
  }
  return button;
}

function attachShadowStyles(root: ShadowRoot, css: string): void {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = css;
    root.appendChild(style);
  }
}

function isGranularity(value: string | undefined): value is Granularity {
  return value === 'short' || value === 'standard' || value === 'long';
}

/**
 * Draggable, collapsible control pill rendered in a shadow root so page styles
 * cannot leak in and our styles cannot leak out. Markup is built with DOM APIs
 * (no innerHTML) to stay compatible with Trusted Types policies.
 */
export class FloatWidget {
  readonly host: HTMLElement;

  private readonly root: ShadowRoot;
  private readonly callbacks: FloatWidgetCallbacks;
  private state: FloatWidgetState;
  private pill: HTMLElement | null = null;
  private miniBadge: HTMLElement | null = null;
  private playButton: HTMLElement | null = null;
  private playIcon: HTMLElement | null = null;
  private wpmValue: HTMLElement | null = null;
  private engineElement: HTMLElement | null = null;
  private engineLabelElement: HTMLElement | null = null;
  private readonly handleWindowResize = (): void => {
    this.clampPositionToViewport();
  };

  constructor(initialState: FloatWidgetState, callbacks: FloatWidgetCallbacks) {
    this.state = { ...initialState };
    this.callbacks = callbacks;

    this.host = document.createElement('chunk-reader-widget');
    this.host.style.cssText = HOST_STYLES;
    this.host.setAttribute('aria-label', 'Chunk Reader controls');

    this.root = this.host.attachShadow({ mode: 'open' });
    this.buildMarkup();
    attachShadowStyles(this.root, SHADOW_STYLES);

    this.cacheElements();
    this.bindEvents();
    this.render();
    window.addEventListener('resize', this.handleWindowResize, { passive: true });
  }

  mount(): void {
    const parent = document.body ?? document.documentElement;
    if (parent) parent.appendChild(this.host);
  }

  show(): void {
    this.host.style.display = 'block';
    this.clampPositionToViewport();
  }

  hide(): void {
    this.host.style.display = 'none';
  }

  destroy(): void {
    window.removeEventListener('resize', this.handleWindowResize);
    this.host.remove();
  }

  setPlaying(playing: boolean): void {
    this.setState({ playing });
  }

  setWpm(wpm: number): void {
    this.setState({ wpm: clampWpm(wpm) });
  }

  setGranularity(granularity: Granularity): void {
    this.setState({ granularity });
  }

  setCollapsed(collapsed: boolean): void {
    this.setState({ collapsed });
  }

  setEngineStatus(label: string, tone: WidgetTone, detail?: string): void {
    this.setState({ engineLabel: label, engineTone: tone });
    if (this.engineElement) {
      this.engineElement.setAttribute('title', detail ?? label);
    }
  }

  private setState(patch: Partial<FloatWidgetState>): void {
    this.state = { ...this.state, ...patch };
    this.render();
  }

  private buildMarkup(): void {
    const shell = createElement('div', 'shell');

    const pill = createElement('div', 'pill');

    const grip = createElement('span', 'grip');
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-hidden', 'true');
    grip.title = 'Drag to move';

    const play = createButton(
      'icon play',
      'Start auto pacer',
      'Play / pause auto pacer (Space)'
    );
    const playIcon = createElement('span', 'play-icon', '▶');
    play.appendChild(playIcon);

    const speed = createElement('div', 'speed');
    speed.title = 'Reading speed (words per minute)';

    const slower = createButton('mini', 'Decrease reading speed', undefined, { wpm: '-25' });
    slower.textContent = '−';
    const wpmValue = createElement('span', 'wpm-value', '250');
    const faster = createButton('mini', 'Increase reading speed', undefined, { wpm: '25' });
    faster.textContent = '+';
    speed.append(slower, wpmValue, faster);

    const granularityGroup = createElement('div', 'gran');
    granularityGroup.setAttribute('role', 'group');
    granularityGroup.setAttribute('aria-label', 'Chunk granularity');

    const shortButton = createButton(
      'gran-btn',
      'Short chunks',
      'Short (2–4 words)',
      { granularity: 'short' }
    );
    shortButton.textContent = 'S';
    const standardButton = createButton(
      'gran-btn',
      'Standard chunks',
      'Standard (4–7 words)',
      { granularity: 'standard' }
    );
    standardButton.textContent = 'M';
    const longButton = createButton(
      'gran-btn',
      'Long chunks',
      'Long (7–12 words / clauses)',
      { granularity: 'long' }
    );
    longButton.textContent = 'L';
    granularityGroup.append(shortButton, standardButton, longButton);

    const engine = createElement('span', 'engine');
    engine.title = 'Chunking engine';
    const dot = createElement('span', 'dot');
    const engineLabel = createElement('span', 'engine-label', 'Local');
    engine.append(dot, engineLabel);

    const collapse = createButton('icon collapse', 'Minimize Chunk Reader', 'Minimize');
    collapse.textContent = '⌄';

    const close = createButton('icon close', 'Turn off Chunk Reader', 'Turn off (Alt+C)');
    close.textContent = '×';

    pill.append(grip, play, speed, granularityGroup, engine, collapse, close);

    const miniBadge = createButton(
      'mini-badge',
      'Expand Chunk Reader',
      'Expand Chunk Reader'
    );
    miniBadge.hidden = true;
    miniBadge.append(
      createElement('span', 'badge-mark', 'CR'),
      createElement('span', 'dot')
    );

    shell.append(pill, miniBadge);
    this.root.appendChild(shell);
  }

  private cacheElements(): void {
    this.pill = this.root.querySelector<HTMLElement>('.pill');
    this.miniBadge = this.root.querySelector<HTMLElement>('.mini-badge');
    this.playButton = this.root.querySelector<HTMLElement>('.play');
    this.playIcon = this.root.querySelector<HTMLElement>('.play-icon');
    this.wpmValue = this.root.querySelector<HTMLElement>('.wpm-value');
    this.engineElement = this.root.querySelector<HTMLElement>('.engine');
    this.engineLabelElement = this.root.querySelector<HTMLElement>('.engine-label');
  }

  private bindEvents(): void {
    const blurOnPointer = (event: MouseEvent, element: HTMLElement): void => {
      if (event.detail > 0) element.blur();
    };

    this.playButton?.addEventListener('click', (event) => {
      this.callbacks.onTogglePacer();
      if (this.playButton) blurOnPointer(event, this.playButton);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-wpm]').forEach((button) => {
      button.addEventListener('click', (event) => {
        const delta = Number.parseInt(button.dataset.wpm ?? '', 10);
        if (!Number.isFinite(delta)) return;
        this.callbacks.onWpmChange(clampWpm(this.state.wpm + delta));
        blurOnPointer(event, button);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-granularity]').forEach((button) => {
      button.addEventListener('click', (event) => {
        const value = button.dataset.granularity;
        if (isGranularity(value)) this.callbacks.onGranularityChange(value);
        blurOnPointer(event, button);
      });
    });

    const collapse = this.root.querySelector<HTMLElement>('.collapse');
    collapse?.addEventListener('click', (event) => {
      this.setCollapsed(true);
      this.clampPositionToViewport();
      blurOnPointer(event, collapse);
    });

    const close = this.root.querySelector<HTMLElement>('.close');
    close?.addEventListener('click', (event) => {
      blurOnPointer(event, close);
      this.callbacks.onDisable?.();
    });

    this.miniBadge?.addEventListener('click', (event) => {
      this.setCollapsed(false);
      this.clampPositionToViewport();
      if (this.miniBadge) blurOnPointer(event, this.miniBadge);
    });

    const grip = this.root.querySelector<HTMLElement>('.grip');
    if (grip) this.enableDrag(grip);
  }

  private clampPositionToViewport(): void {
    if (!this.host.style.left || this.host.style.left === 'auto') return;
    if (this.host.style.display === 'none') return;

    const rect = this.host.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    const left = Math.min(maxLeft, Math.max(8, rect.left));
    const top = Math.min(maxTop, Math.max(8, rect.top));

    this.host.style.left = `${left}px`;
    this.host.style.top = `${top}px`;
  }

  private render(): void {
    const { playing, wpm, granularity, collapsed, engineLabel, engineTone } = this.state;

    if (this.playIcon) this.playIcon.textContent = playing ? '❚❚' : '▶';
    if (this.playButton) {
      this.playButton.setAttribute(
        'aria-label',
        playing ? 'Pause auto pacer' : 'Start auto pacer'
      );
      this.playButton.setAttribute(
        'title',
        playing ? 'Pause auto pacer (Space)' : 'Play auto pacer (Space)'
      );
    }

    if (this.wpmValue) this.wpmValue.textContent = String(wpm);

    if (this.pill) {
      this.pill.hidden = collapsed;
      this.pill.classList.toggle('is-playing', playing);
    }
    if (this.miniBadge) {
      this.miniBadge.hidden = !collapsed;
      this.miniBadge.classList.toggle('is-playing', playing);
    }

    if (this.engineLabelElement) this.engineLabelElement.textContent = engineLabel;
    this.root.querySelectorAll<HTMLElement>('.dot').forEach((dot) => {
      dot.classList.remove('tone-ok', 'tone-warn', 'tone-error');
      dot.classList.add(`tone-${engineTone}`);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-granularity]').forEach((button) => {
      const active = button.dataset.granularity === granularity;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  private enableDrag(handle: HTMLElement): void {
    handle.addEventListener('pointerdown', (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();

      const pointerId = event.pointerId;
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        // Pointer capture is best-effort; dragging still works without it.
      }

      const rect = this.host.getBoundingClientRect();
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;

      const onMove = (moveEvent: PointerEvent): void => {
        const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
        const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
        const left = Math.min(maxLeft, Math.max(8, moveEvent.clientX - offsetX));
        const top = Math.min(maxTop, Math.max(8, moveEvent.clientY - offsetY));

        this.host.style.left = `${left}px`;
        this.host.style.top = `${top}px`;
        this.host.style.right = 'auto';
        this.host.style.bottom = 'auto';
      };

      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        try {
          handle.releasePointerCapture(pointerId);
        } catch {
          // The capture may already have been released automatically.
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp, { once: true });
      window.addEventListener('pointercancel', onUp, { once: true });
    });
  }
}
