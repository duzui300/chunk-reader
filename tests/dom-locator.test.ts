import { afterEach, describe, expect, it, vi } from 'vitest';
import { DomLocator } from '../src/content/dom-locator';

type ChildNode = MockElement | MockText;

interface ElementOptions {
  classes?: string[];
  attrs?: Record<string, string>;
  contentEditable?: boolean;
  foreignNamespace?: boolean;
}

function matchesCompoundSelector(el: MockElement, compound: string): boolean {
  const trimmed = compound.trim();
  if (!trimmed) return false;

  const tokenPattern = /^([a-zA-Z][a-zA-Z0-9-]*)|\.([a-zA-Z0-9_-]+)|\[([a-zA-Z0-9_-]+)(?:(\^?=)"([^"]*)")?\]/g;
  let pos = 0;

  while (pos < trimmed.length) {
    tokenPattern.lastIndex = pos;
    const match = tokenPattern.exec(trimmed);
    if (!match || match.index !== pos) {
      throw new Error(`Unsupported selector syntax in test harness: ${trimmed}`);
    }
    pos = tokenPattern.lastIndex;

    const [, tag, cls, attrName, attrOp, attrVal] = match;
    if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
    if (cls && !el.classes.has(cls)) return false;
    if (attrName) {
      if (!(attrName in el.attrs)) return false;
      const actual = el.attrs[attrName];
      if (attrOp === '=' && actual !== attrVal) return false;
      if (attrOp === '^=' && !actual.startsWith(attrVal)) return false;
    }
  }

  return true;
}

class MockNode {
  parentElement: MockElement | null = null;
  readonly isConnected = true;
}

class MockText extends MockNode {
  readonly nodeType = 3;
  readonly data: string;
  readonly nodeValue: string;
  readonly length: number;

  constructor(data: string) {
    super();
    this.data = data;
    this.nodeValue = data;
    this.length = data.length;
  }
}

class MockElement extends MockNode {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly classes: Set<string>;
  readonly attrs: Record<string, string>;
  readonly children: ChildNode[] = [];
  readonly isContentEditable: boolean;

  constructor(tag: string, options: ElementOptions = {}, children: Array<ChildNode | string> = []) {
    super();
    this.tagName = options.foreignNamespace ? tag.toLowerCase() : tag.toUpperCase();
    this.classes = new Set(options.classes ?? []);
    this.attrs = { ...(options.attrs ?? {}) };
    this.isContentEditable = options.contentEditable ?? false;
    for (const child of children) {
      const node = typeof child === 'string' ? new MockText(child) : child;
      node.parentElement = this;
      this.children.push(node);
    }
  }

  get textContent(): string {
    return this.children
      .map((child) => (child instanceof MockText ? child.data : child.textContent))
      .join('');
  }

  getAttribute(name: string): string | null {
    return name in this.attrs ? this.attrs[name] : null;
  }

  matches(selectorList: string): boolean {
    return selectorList.split(',').some((part) => matchesCompoundSelector(this, part));
  }

  closest(selectorList: string): MockElement | null {
    let current: MockElement | null = this;
    while (current) {
      if (current.matches(selectorList)) return current;
      current = current.parentElement;
    }
    return null;
  }

  querySelectorAll(selectorList: string): MockElement[] {
    const hits: MockElement[] = [];
    const visit = (parent: MockElement) => {
      for (const child of parent.children) {
        if (child instanceof MockElement) {
          if (child.matches(selectorList)) hits.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return hits;
  }

  getClientRects() {
    return [{ width: 400, height: 24 }];
  }

  getBoundingClientRect() {
    return { width: 400, height: 24, top: 20, bottom: 44 };
  }
}

class MockHTMLElement extends MockElement {}

function h(
  tag: string,
  optionsOrChild?: ElementOptions | ChildNode | string,
  ...rest: Array<ChildNode | string>
): MockHTMLElement {
  if (
    optionsOrChild &&
    typeof optionsOrChild === 'object' &&
    !(optionsOrChild instanceof MockNode)
  ) {
    return new MockHTMLElement(tag, optionsOrChild, rest);
  }
  const children = optionsOrChild !== undefined ? [optionsOrChild, ...rest] : rest;
  return new MockHTMLElement(tag, {}, children);
}

function foreignEl(
  tag: string,
  options: ElementOptions = {},
  ...children: Array<ChildNode | string>
): MockElement {
  return new MockElement(tag, { ...options, foreignNamespace: true }, children);
}

function installDom(body: MockElement) {
  const createdRanges: Array<{
    startNode: unknown;
    startOffset: number;
    endNode: unknown;
    endOffset: number;
  }> = [];

  vi.stubGlobal('Node', { TEXT_NODE: 3, ELEMENT_NODE: 1 });
  vi.stubGlobal('NodeFilter', {
    SHOW_ELEMENT: 1,
    SHOW_TEXT: 4,
    FILTER_ACCEPT: 1,
    FILTER_REJECT: 2,
    FILTER_SKIP: 3
  });
  vi.stubGlobal('Element', MockElement);
  vi.stubGlobal('HTMLElement', MockHTMLElement);
  vi.stubGlobal('window', {
    getComputedStyle: () => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      overflow: 'visible'
    })
  });
  vi.stubGlobal('document', {
    body,
    createRange: () => {
      const range = {
        startNode: null as unknown,
        startOffset: 0,
        endNode: null as unknown,
        endOffset: 0,
        setStart(node: unknown, offset: number) {
          this.startNode = node;
          this.startOffset = offset;
        },
        setEnd(node: unknown, offset: number) {
          this.endNode = node;
          this.endOffset = offset;
        }
      };
      createdRanges.push(range);
      return range;
    },
    createTreeWalker: (
      root: MockElement,
      whatToShow: number,
      filter: { acceptNode: (node: ChildNode) => number }
    ) => {
      const stack: ChildNode[] = [...root.children].reverse();
      return {
        nextNode(): ChildNode | null {
          while (stack.length > 0) {
            const node = stack.pop()!;
            const isElement = node.nodeType === 1;
            const wantsNode = isElement ? (whatToShow & 1) !== 0 : (whatToShow & 4) !== 0;
            const verdict = wantsNode ? filter.acceptNode(node) : 3;

            if (verdict === 2) continue;
            if (isElement) {
              const el = node as MockElement;
              for (let i = el.children.length - 1; i >= 0; i -= 1) {
                stack.push(el.children[i]);
              }
            }
            if (verdict === 1) return node;
          }
          return null;
        }
      };
    }
  });

  return { createdRanges };
}

describe('DomLocator DOM extraction hygiene', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('skips <pre><code> and common syntax-highlighted code blocks while keeping inline prose highlights', () => {
    const body = h(
      'body',
      h(
        'article',
        h('p', 'Before running the migration, back up your database and verify available disk space.'),
        h(
          'pre',
          h(
            'code',
            'def train_step(batch, optimizer):\n    loss = model(batch)\n    loss.backward()\n    optimizer.step()'
          )
        ),
        h('p', h('code', 'const result = computeAttentionWeights(query, key, value);')),
        h(
          'div',
          { classes: ['highlight'] },
          h('div', { classes: ['line'] }, h('span', 'export function normalizeWeights(input) { return input.map(scale); }'))
        ),
        h(
          'div',
          { classes: ['codehilite'] },
          h('span', 'for epoch in range(num_epochs): evaluate_validation_loss(model, loader)')
        ),
        h(
          'div',
          { classes: ['prism-code'] },
          h('div', { classes: ['token-line'] }, h('span', 'const pipeline = createTokenizerPipeline({ lowercase: false });'))
        ),
        h('d-code', { attrs: { block: '' } }, 'activation_cache = run_with_cache(tokens, stop_at_layer=12)'),
        h(
          'p',
          'Readers should still keep ',
          h('span', { classes: ['highlight'] }, 'emphasized prose spans'),
          ' inside normal article paragraphs.'
        )
      )
    );

    installDom(body);
    const locator = new DomLocator();
    locator.refresh();

    expect(locator.getBlocks().map((b) => b.text)).toEqual([
      'Before running the migration, back up your database and verify available disk space.',
      'Readers should still keep emphasized prose spans inside normal article paragraphs.'
    ]);
  });

  it('skips display math blocks (KaTeX, MathJax, native MathML, LaTeXML) while keeping prose paragraphs with inline math', () => {
    const body = h(
      'body',
      h(
        'article',
        h('p', 'We minimize the regularized cross-entropy objective across every labeled training example.'),
        h(
          'div',
          { classes: ['katex-display'] },
          h('span', { classes: ['katex'] }, 'L(theta) = -sum log p(y_i | x_i; theta)'),
          h('span', { classes: ['tag'] }, '(Equation 1: Cross-Entropy Objective)')
        ),
        h(
          'span',
          { classes: ['katex-display'] },
          h('span', { classes: ['katex'] }, 'KL(p || q) = expectation of log likelihood ratio')
        ),
        h(
          'div',
          { classes: ['MathJax_Display'] },
          h('span', { classes: ['MathJax'] }, 'E[X] = integral x f(x) dx'),
          h('span', { classes: ['MathJax_Tag'] }, '(Equation 2: Continuous Expectation)')
        ),
        h(
          'mjx-container',
          { attrs: { display: 'true' } },
          h('mjx-math', 'softmax(QK^T / sqrt(d_k)) multiplied by value matrix')
        ),
        foreignEl(
          'math',
          { attrs: { display: 'block' } },
          foreignEl(
            'mrow',
            {},
            foreignEl('mi', {}, 'argmax'),
            foreignEl('mo', {}, '('),
            foreignEl('mi', {}, 'likelihood'),
            foreignEl('mo', {}, '('),
            foreignEl('mi', {}, 'theta'),
            foreignEl('mo', {}, '))')
          )
        ),
        h('div', { classes: ['math'] }, 'argmin over parameters theta of expected empirical risk'),
        h('div', { classes: ['ltx_equation'] }, 'gradient descent update rule with cosine annealing schedule'),
        h(
          'p',
          'When ',
          foreignEl(
            'math',
            {},
            foreignEl('mi', {}, 'x'),
            foreignEl('mo', {}, '>'),
            foreignEl('mn', {}, '0')
          ),
          ', the log-likelihood increases monotonically with the sample size.'
        )
      )
    );

    installDom(body);
    const locator = new DomLocator();
    locator.refresh();

    expect(locator.getBlocks().map((b) => b.text)).toEqual([
      'We minimize the regularized cross-entropy objective across every labeled training example.',
      'When , the log-likelihood increases monotonically with the sample size.'
    ]);
  });

  it('skips dense data tables while preserving prose paragraphs and layout tables', () => {
    const benchmarkCell = h('td', 'Multilingual chunk boundary detection F1 score');
    const headerlessCell = h('td', 'Baseline Transformer architecture evaluation');
    const layoutParagraph = h(
      'p',
      'Legacy essay layouts wrapped in presentation tables should still remain readable.'
    );

    const body = h(
      'body',
      h(
        'article',
        h('p', 'The benchmark comparison below summarizes latency and accuracy across candidate models.'),
        h(
          'table',
          h(
            'thead',
            h(
              'tr',
              h('th', 'Model architecture'),
              h('th', 'Evaluation benchmark description'),
              h('th', 'Accuracy')
            )
          ),
          h(
            'tbody',
            h('tr', h('td', 'MiniLM-v3-pruned45k'), benchmarkCell, h('td', '91.4%')),
            h('tr', h('td', 'DeBERTa-v3-base'), h('td', 'English syntactic boundary detection score'), h('td', '92.8%'))
          )
        ),
        h(
          'table',
          h(
            'tbody',
            h('tr', headerlessCell, h('td', '84.1%'), h('td', '12.4 ms')),
            h('tr', h('td', 'Sparse attention transformer variant'), h('td', '86.3%'), h('td', '9.8 ms'))
          )
        ),
        h(
          'table',
          { attrs: { role: 'presentation' } },
          h(
            'tbody',
            h(
              'tr',
              h(
                'td',
                layoutParagraph,
                h(
                  'table',
                  h('thead', h('tr', h('th', 'Metric name'), h('th', 'Measured value'))),
                  h('tbody', h('tr', h('td', 'Nested benchmark precision score'), h('td', '94.2%')))
                )
              )
            )
          )
        ),
        h('p', 'Notice that the pruned model retains nearly full accuracy while running significantly faster.')
      )
    );

    installDom(body);
    const locator = new DomLocator();
    locator.refresh();

    expect(locator.getBlocks().map((b) => b.text)).toEqual([
      'The benchmark comparison below summarizes latency and accuracy across candidate models.',
      'Legacy essay layouts wrapped in presentation tables should still remain readable.',
      'Notice that the pruned model retains nearly full accuracy while running significantly faster.'
    ]);
    expect(locator.blockForNode(benchmarkCell as unknown as Node)).toBeNull();
    expect(locator.blockForNode(headerlessCell as unknown as Node)).toBeNull();
    expect(locator.blockForNode(layoutParagraph as unknown as Node)?.element).toBe(layoutParagraph);
  });

  it('extracts prose paragraphs containing short inline <code> spans and splits ranges around them', () => {
    const gitGcCode = h('code', 'git gc');
    const deploymentCode = h('code', '|DEPLOYMENT|');
    const transformerCode = h('code', 'Transformer');

    const body = h(
      'body',
      h(
        'article',
        h(
          'p',
          'Run ',
          gitGcCode,
          ' to clean up unreachable objects and reclaim disk space in your repository.'
        ),
        h(
          'p',
          'The model checks for ',
          deploymentCode,
          ' before switching to its hidden objective during evaluation.'
        ),
        h(
          'p',
          'A ',
          transformerCode,
          ' attends across all prior positions simultaneously during inference.'
        )
      )
    );

    const { createdRanges } = installDom(body);
    const locator = new DomLocator();
    locator.refresh();

    const blocks = locator.getBlocks();
    expect(blocks.map((b) => b.text)).toEqual([
      'Run  to clean up unreachable objects and reclaim disk space in your repository.',
      'The model checks for  before switching to its hidden objective during evaluation.',
      'A  attends across all prior positions simultaneously during inference.'
    ]);

    const ranges = blocks[0].map.toRanges(0, blocks[0].text.length);
    expect(ranges).toHaveLength(2);
    expect((createdRanges[0].startNode as MockText).data).toBe('Run ');
    expect((createdRanges[1].startNode as MockText).data).toBe(
      ' to clean up unreachable objects and reclaim disk space in your repository.'
    );
    expect(locator.blockForNode(gitGcCode as unknown as Node)).toBeNull();
    expect(locator.blockForNode(deploymentCode as unknown as Node)).toBeNull();
  });
});
