import { looksEnglish } from '../chunker/utils/text';

const BLOCK_SELECTOR = [
  'p',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'td',
  'th',
  'figcaption',
  'dd',
  'dt',
  'summary',
  'div',
  'section',
  'article'
].join(', ');

const SKIP_SELECTOR = [
  'script',
  'style',
  'noscript',
  'svg',
  'canvas',
  'pre',
  'code',
  'kbd',
  'samp',
  'textarea',
  'input',
  'select',
  'button',
  'nav',
  'aside',
  'footer',
  'form',
  'chunk-reader-widget',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[aria-hidden="true"]'
].join(', ');

export interface TextSegment {
  node: Text;
  start: number;
  end: number;
}

/**
 * Maps offsets in a concatenated block string back to DOM text nodes. Offsets
 * never require modifying the page; ranges are created on demand.
 */
export class BlockTextMap {
  readonly text: string;
  readonly segments: TextSegment[];
  private readonly segmentByNode = new Map<Text, TextSegment>();

  constructor(nodes: Text[]) {
    const parts: string[] = [];
    const segments: TextSegment[] = [];
    let offset = 0;

    for (const node of nodes) {
      const value = node.data;
      if (!value) continue;

      const segment: TextSegment = { node, start: offset, end: offset + value.length };
      segments.push(segment);
      this.segmentByNode.set(node, segment);
      parts.push(value);
      offset += value.length;
    }

    this.text = parts.join('');
    this.segments = segments;
  }

  offsetFor(node: Text, offset: number): number | null {
    const segment = this.segmentByNode.get(node);
    if (!segment) return null;
    const clamped = Math.max(0, Math.min(offset, segment.end - segment.start));
    return segment.start + clamped;
  }

  locate(offset: number): { node: Text; offset: number } | null {
    if (this.segments.length === 0) return null;

    const clamped = Math.max(0, Math.min(offset, this.text.length));
    const last = this.segments[this.segments.length - 1];

    if (clamped >= this.text.length) {
      return { node: last.node, offset: last.end - last.start };
    }

    let low = 0;
    let high = this.segments.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.segments[middle].end <= clamped) low = middle + 1;
      else high = middle;
    }

    const segment = this.segments[low];
    return { node: segment.node, offset: clamped - segment.start };
  }

  toRange(start: number, end: number): Range | null {
    const safeStart = Math.max(0, Math.min(start, this.text.length));
    const safeEnd = Math.max(0, Math.min(end, this.text.length));
    if (safeEnd <= safeStart) return null;

    const startPosition = this.locate(safeStart);
    const endPosition = this.locate(safeEnd);
    if (!startPosition || !endPosition) return null;

    try {
      const range = document.createRange();
      range.setStart(startPosition.node, startPosition.offset);
      range.setEnd(endPosition.node, endPosition.offset);
      return range;
    } catch {
      return null;
    }
  }
}

export interface TextBlock {
  element: HTMLElement;
  text: string;
  map: BlockTextMap;
}

export interface PointHit {
  block: TextBlock;
  node: Text;
  offset: number;
}

/**
 * Scans English paragraph-like blocks and resolves mouse coordinates to a
 * block/text offset. A rescan is cheap enough to run after DOM mutations.
 */
export class DomLocator {
  private blocks: TextBlock[] = [];
  private readonly blockByElement = new Map<Element, TextBlock>();
  private readonly blockByNode = new Map<Text, TextBlock>();

  refresh(): void {
    this.blocks = [];
    this.blockByElement.clear();
    this.blockByNode.clear();

    const root = document.body;
    if (!root) return;

    const nodesByElement = new Map<HTMLElement, Text[]>();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node: Node): number => this.acceptTextNode(node)
    });

    let current = walker.nextNode();
    while (current) {
      const textNode = current as Text;
      const element = this.findBlockElement(textNode);
      if (element) {
        const existing = nodesByElement.get(element);
        if (existing) existing.push(textNode);
        else nodesByElement.set(element, [textNode]);
      }
      current = walker.nextNode();
    }

    for (const [element, nodes] of nodesByElement) {
      if (!element.isConnected || !isElementVisible(element)) continue;

      const map = new BlockTextMap(nodes);
      if (!looksEnglish(map.text)) continue;

      const block: TextBlock = { element, text: map.text, map };
      this.blocks.push(block);
      this.blockByElement.set(element, block);
      for (const segment of map.segments) this.blockByNode.set(segment.node, block);
    }
  }

  getBlocks(): readonly TextBlock[] {
    return this.blocks;
  }

  blockForNode(node: Node | null): TextBlock | null {
    if (!node) return null;

    if (node.nodeType === Node.TEXT_NODE) {
      const direct = this.blockByNode.get(node as Text);
      if (direct) return direct;
    }

    let element: Element | null =
      node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;

    while (element) {
      const block = this.blockByElement.get(element);
      if (block) return block;
      element = element.parentElement;
    }

    return null;
  }

  hitTest(clientX: number, clientY: number): PointHit | null {
    let node: Node | null = null;
    let offset = 0;

    if (typeof document.caretPositionFromPoint === 'function') {
      try {
        const position = document.caretPositionFromPoint(clientX, clientY);
        if (position) {
          node = position.offsetNode;
          offset = position.offset;
        }
      } catch {
        // Ignore and try the WebKit API below.
      }
    }

    if (!node && typeof document.caretRangeFromPoint === 'function') {
      try {
        const range = document.caretRangeFromPoint(clientX, clientY);
        if (range) {
          node = range.startContainer;
          offset = range.startOffset;
        }
      } catch {
        // No caret position at this point.
      }
    }

    if (!node) return null;

    const block = this.blockForNode(node);
    if (!block) return null;

    if (node.nodeType === Node.TEXT_NODE) {
      return { block, node: node as Text, offset };
    }

    const first = block.map.segments[0];
    if (!first) return null;
    return { block, node: first.node, offset: 0 };
  }

  private acceptTextNode(node: Node): number {
    const value = node.nodeValue;
    if (!value || value.trim().length === 0) return NodeFilter.FILTER_REJECT;

    const parent = (node as Text).parentElement;
    if (!parent) return NodeFilter.FILTER_REJECT;
    if (parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;

    return NodeFilter.FILTER_ACCEPT;
  }

  private findBlockElement(node: Text): HTMLElement | null {
    const parent = node.parentElement;
    if (!parent) return null;

    const element = parent.closest(BLOCK_SELECTOR);
    if (!(element instanceof HTMLElement)) return null;
    if (element.closest(SKIP_SELECTOR)) return null;

    return element;
  }
}

function isElementVisible(element: HTMLElement): boolean {
  if (element.getClientRects().length === 0) return false;

  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden';
}
