import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyLabelBiasesAndArgmax,
  applySoftmaxToLogits,
  buildOnnxChunkResponse,
  computeWindows,
  decodeProbsToBreaksDp,
  decodeTokenPredictionsToBreaks,
  detectLang,
  stitchWindowLabels,
  stitchWindowProbs,
  type SupportedLang
} from '../src/offscreen/decoder';
import { UnigramTokenizer, type RawTokenizerJson } from '../src/offscreen/tokenizer';
import type { Granularity, OnnxLevelMode } from '../src/chunker/types';

interface FixtureChunk {
  text: string;
  startOffset: number;
  endOffset: number;
  endLevel: number;
}

interface FixtureItem {
  id: string;
  lang: SupportedLang;
  detected_lang: SupportedLang;
  text: string;
  num_tokens: number;
  first_window_ids: number[];
  first_window_offsets_utf16: Array<[number, number]>;
  modes: Record<string, FixtureChunk[]>;
}

interface ParityFixture {
  schema_version: number;
  model_id: string;
  items: FixtureItem[];
}

const fixturePath = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  'fixtures/onnx-parity-fixture.json'
);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf-8')) as ParityFixture;

describe('offscreen decoder unit tests (deterministic)', () => {
  it('detects all 9 languages plus emoji and CJK quote items matching Python server', () => {
    for (const item of fixture.items) {
      expect(detectLang(item.text), `item ${item.id}`).toBe(item.detected_lang);
    }
  });

  it('computes overlapping sliding windows and stitches labels and probabilities accurately', () => {
    const windows = computeWindows(643, 510, 256, 64);
    expect(windows).toEqual([
      { winStart: 0, winEnd: 510, trustStart: 0, trustEnd: 321 },
      { winStart: 133, winEnd: 643, trustStart: 321, trustEnd: 643 }
    ]);

    const winLabels = windows.map((w, idx) =>
      new Array<number>(w.winEnd - w.winStart).fill(idx + 1)
    );
    const stitched = stitchWindowLabels(643, windows, winLabels);
    expect(stitched.slice(0, 321).every((v) => v === 1)).toBe(true);
    expect(stitched.slice(321).every((v) => v === 2)).toBe(true);

    const winProbs = windows.map((w, idx) =>
      Array.from({ length: w.winEnd - w.winStart }, () =>
        idx === 0 ? ([0.1, 0.8, 0.1] as [number, number, number]) : ([0.1, 0.1, 0.8] as [number, number, number])
      )
    );
    const stitchedProbs = stitchWindowProbs(643, windows, winProbs);
    expect(stitchedProbs[320]).toEqual([0.1, 0.8, 0.1]);
    expect(stitchedProbs[321]).toEqual([0.1, 0.1, 0.8]);
  });

  it('rewinds CJK fused opening punctuation and keeps closing quotes attached', () => {
    const text = '他说：「虽然天气冷，但我们出发。」大家都同意。';
    // Simulate a token that fuses "：「" as [2, 4) with a predicted break at that token.
    const offsets: Array<[number, number]> = [
      [0, 2],
      [2, 4],
      [4, 9],
      [9, 10],
      [10, 15],
      [15, 17],
      [17, 23]
    ];
    const labels = [0, 2, 0, 1, 0, 2, 0];
    const breaks = decodeTokenPredictionsToBreaks(text, offsets, labels, 'zh');
    expect(breaks).toEqual([
      { char_idx: 3, level: 2 },
      { char_idx: 10, level: 1 },
      { char_idx: 17, level: 2 }
    ]);
    const resp = buildOnnxChunkResponse(text, breaks, 'zh', 'fine', 'standard', 1.2);
    expect(resp.chunks.map((c) => c.text)).toEqual([
      '他说：',
      '「虽然天气冷，',
      '但我们出发。」',
      '大家都同意。'
    ]);
  });

  it('guards against dangling English articles and orphan stopwords in argmax and DP decoders', () => {
    const text = 'The quick brown fox jumps over the lazy dog.';
    const words = text.split(' ');
    const offsets: Array<[number, number]> = [];
    let pos = 0;
    for (const w of words) {
      offsets.push([pos, pos + w.length]);
      pos += w.length + 1;
    }
    // Predict break right after "The" and "the" (dangling articles) and after "fox"
    const labels = [1, 0, 0, 1, 0, 0, 1, 0, 0];
    const breaks = decodeTokenPredictionsToBreaks(text, offsets, labels, 'en');
    expect(breaks).toEqual([{ char_idx: 19, level: 1 }]);

    const probs = offsets.map((_, idx): [number, number, number] =>
      idx === 0 || idx === 6
        ? [0.05, 0.9, 0.05]
        : idx === 3
          ? [0.05, 0.85, 0.1]
          : [0.95, 0.03, 0.02]
    );
    const dpBreaks = decodeProbsToBreaksDp(text, offsets, probs, 'en', 'standard');
    expect(dpBreaks).toEqual([{ char_idx: 19, level: 1 }]);
  });

  it('applies label biases for argmax and pure softmax for DP probabilities', () => {
    const logits = new Float32Array([1.0, 1.1, 0.5, 0.2, 0.1, 1.0]);
    const argmax = applyLabelBiasesAndArgmax(logits, 2, [0.0, -0.15, -0.6], 1.0);
    // Token 0: [1.0, 0.95, -0.1] -> 0; Token 1: [0.2, -0.05, 0.4] -> 2
    expect(argmax).toEqual([0, 2]);

    const probs = applySoftmaxToLogits(logits, 2, 1.0);
    expect(probs[0][1]).toBeGreaterThan(probs[0][0]);
    expect(probs[0][0] + probs[0][1] + probs[0][2]).toBeCloseTo(1.0, 6);
  });

  it('encodes UTF-16 emojis and fuses consecutive UNK tokens in UnigramTokenizer', () => {
    const miniVocab: RawTokenizerJson = {
      added_tokens: [
        { id: 0, content: '<s>', special: true },
        { id: 1, content: '<pad>', special: true },
        { id: 2, content: '</s>', special: true },
        { id: 3, content: '<unk>', special: true }
      ],
      pre_tokenizer: {
        type: 'Sequence',
        pretokenizers: [
          { type: 'WhitespaceSplit' },
          { type: 'Metaspace', replacement: '\u2581', prepend_scheme: 'always' }
        ]
      },
      model: {
        type: 'Unigram',
        unk_id: 3,
        vocab: [
          ['<s>', 0.0],
          ['<pad>', 0.0],
          ['</s>', 0.0],
          ['<unk>', 0.0],
          ['\u2581', -3.0],
          ['\u2581Hi', -2.0],
          ['\u2581😀', -4.0],
          ['\u2581ok', -2.5]
        ]
      }
    };
    const tok = new UnigramTokenizer(miniVocab);
    const enc = tok.encode('Hi 😀 xyz ok');
    expect(enc.ids).toEqual([5, 6, 4, 3, 7]);
    expect(enc.offsets).toEqual([
      [0, 2],
      [3, 5],
      [6, 7],
      [6, 9],
      [10, 12]
    ]);
  });

  it('allows unspaced em/en dash breaks while forbidding ASCII hyphen mid-word splits', () => {
    const text =
      'They appear to express emotions\u2014like frustration when struggling with a ' +
      'task\u2014despite no explicit mid-training work\u2013review.';
    const em1 = text.indexOf('\u2014');
    const em2 = text.indexOf('\u2014', em1 + 1);
    const hy = text.indexOf('-');
    const en1 = text.indexOf('\u2013');

    const offsets: Array<[number, number]> = [
      [0, 4],
      [5, 11],
      [12, 14],
      [15, 22],
      [23, em1],
      [em1, em1 + 1],
      [em1 + 1, em1 + 5],
      [em1 + 6, em1 + 17],
      [em1 + 18, em1 + 22],
      [em1 + 23, em1 + 33],
      [em1 + 34, em1 + 38],
      [em1 + 39, em1 + 40],
      [em1 + 41, em2],
      [em2, em2 + 1],
      [em2 + 1, em2 + 8],
      [em2 + 9, em2 + 11],
      [em2 + 12, em2 + 20],
      [em2 + 21, hy],
      [hy, hy + 1],
      [hy + 1, hy + 9],
      [hy + 10, en1],
      [en1, en1 + 1],
      [en1 + 1, text.length - 1],
      [text.length - 1, text.length]
    ];

    const labels = new Array<number>(offsets.length).fill(0);
    labels[4] = 1;
    labels[13] = 2;
    labels[17] = 1;
    labels[18] = 1;
    labels[21] = 1;

    const breaks = decodeTokenPredictionsToBreaks(text, offsets, labels, 'en');
    expect(breaks).toEqual([
      { char_idx: em1, level: 1 },
      { char_idx: em2 + 1, level: 2 },
      { char_idx: en1 + 1, level: 1 }
    ]);

    const probs: Array<[number, number, number]> = offsets.map(() => [0.92, 0.05, 0.03]);
    probs[4] = [0.1, 0.8, 0.1];
    probs[13] = [0.05, 0.25, 0.7];
    probs[17] = [0.01, 0.96, 0.03];
    probs[18] = [0.01, 0.96, 0.03];
    probs[21] = [0.1, 0.8, 0.1];

    for (const gran of ['short', 'standard', 'long'] as const) {
      const dpBreaks = decodeProbsToBreaksDp(text, offsets, probs, 'en', gran);
      expect(dpBreaks.every((b) => b.char_idx !== hy && b.char_idx !== hy + 1)).toBe(true);
    }

    const dpShort = decodeProbsToBreaksDp(text, offsets, probs, 'en', 'short');
    expect(dpShort.some((b) => b.char_idx === em1)).toBe(true);
    expect(dpShort.some((b) => b.char_idx === em2 + 1)).toBe(true);

    const dpLong = decodeProbsToBreaksDp(text, offsets, probs, 'en', 'long');
    expect(dpLong.some((b) => b.char_idx === em2 + 1)).toBe(true);
  });

  it('protects inline numbered list markers from orphaning and rewards high-prob list starts in long DP', () => {
    const text =
      'Concretely, this careful approach could involve ' +
      '(1) generating fictional stories describing helpful assistants ' +
      'and then (2) mixing them into the corpus.';
    const words = text.split(' ');
    const offsets: Array<[number, number]> = [];
    let pos = 0;
    for (const w of words) {
      offsets.push([pos, pos + w.length]);
      pos += w.length + 1;
    }

    const idxInvolve = words.indexOf('involve');
    const idxOne = words.indexOf('(1)');
    const idxAssistants = words.indexOf('assistants');
    const idxThen = words.indexOf('then');
    const idxTwo = words.indexOf('(2)');

    const labelsIso = new Array<number>(offsets.length).fill(0);
    labelsIso[idxInvolve] = 1;
    labelsIso[idxOne] = 1;
    labelsIso[idxTwo] = 1;
    expect(decodeTokenPredictionsToBreaks(text, offsets, labelsIso, 'en')).toEqual([
      { char_idx: offsets[idxInvolve][1], level: 1 }
    ]);

    const labelsTrailing = new Array<number>(offsets.length).fill(0);
    labelsTrailing[idxOne] = 1;
    expect(decodeTokenPredictionsToBreaks(text, offsets, labelsTrailing, 'en')).toEqual([]);

    const probs: Array<[number, number, number]> = offsets.map(() => [0.94, 0.04, 0.02]);
    probs[idxInvolve] = [0.04, 0.9, 0.06];
    probs[idxOne] = [0.01, 0.97, 0.02];
    probs[idxAssistants] = [0.12, 0.68, 0.2];
    probs[idxThen] = [0.94, 0.04, 0.02];
    probs[idxTwo] = [0.01, 0.97, 0.02];

    for (const gran of ['short', 'standard', 'long'] as const) {
      const dpBreaks = decodeProbsToBreaksDp(text, offsets, probs, 'en', gran);
      const breakPositions = new Set(dpBreaks.map((b) => b.char_idx));
      expect(breakPositions.has(offsets[idxOne][1])).toBe(false);
      expect(breakPositions.has(offsets[idxTwo][1])).toBe(false);
      expect(breakPositions.has(offsets[idxThen][1])).toBe(false);
    }

    const dpLong = decodeProbsToBreaksDp(text, offsets, probs, 'en', 'long');
    expect(dpLong.some((b) => b.char_idx === offsets[idxInvolve][1])).toBe(true);
  });

  it('uses dominant-script language detection for bilingual and mixed-script text', () => {
    const bilingualEnZh =
      'Third, because the LLM is actively simulating emergent traits of the Assistant persona, ' +
      'these internal representations can shift when models are fine-tuned on narrow domains, ' +
      'as observed in Wang et al. (2025) and Chen et al. (2025) across diverse benchmarks.\n' +
      '第三，由于LLM正在主动模拟助手角色中涌现的特征，这些内部表征可能会发生偏移，' +
      '正如我们在Wang等人（2025）和Chen等人（2025）的基准测试中所观察到的那样。';
    expect(detectLang(bilingualEnZh)).toBe('en');
    expect(
      detectLang('这篇 paper 讨论了 Transformer 的 scaling law，但实验结果并不支持作者最初的 hypothesis。')
    ).toBe('zh');
    expect(
      detectLang('この研究では large language model の reasoning ability について詳しく分析している。')
    ).toBe('ja');
    expect(
      detectLang('이 논문은 Transformer architecture의 효율성을 실험적으로 분석한다.')
    ).toBe('ko');
    expect(detectLang('CSS Custom Highlight APIを使った日本語テスト')).toBe('ja');
  });

  it('enforces local intra-word integrity and multi-script guards across all languages', () => {
    const textMix = '正如Wang等人和Chen等人分析representations以及fine-tuned和3.14还有and/or。';
    const cMid = textMix.indexOf('Chen') + 1;
    const repMid = textMix.indexOf('representations') + 10;
    const hyMid = textMix.indexOf('fine-tuned') + 5;
    const decMid = textMix.indexOf('3.14') + 2;
    const slMid = textMix.indexOf('and/or') + 4;
    const wangEnd = textMix.indexOf('Wang') + 4;

    const offsets: Array<[number, number]> = [
      [0, 2],
      [2, wangEnd],
      [wangEnd, textMix.indexOf('Chen')],
      [textMix.indexOf('Chen'), cMid],
      [cMid, textMix.indexOf('Chen') + 4],
      [textMix.indexOf('Chen') + 4, textMix.indexOf('representations')],
      [textMix.indexOf('representations'), repMid],
      [repMid, textMix.indexOf('representations') + 15],
      [textMix.indexOf('representations') + 15, textMix.indexOf('fine-tuned')],
      [textMix.indexOf('fine-tuned'), hyMid],
      [hyMid, textMix.indexOf('fine-tuned') + 10],
      [textMix.indexOf('fine-tuned') + 10, textMix.indexOf('3.14')],
      [textMix.indexOf('3.14'), decMid],
      [decMid, textMix.indexOf('3.14') + 4],
      [textMix.indexOf('3.14') + 4, textMix.indexOf('and/or')],
      [textMix.indexOf('and/or'), slMid],
      [slMid, textMix.length - 1],
      [textMix.length - 1, textMix.length]
    ];
    const badTok = new Set([3, 6, 9, 12, 15]);
    const labels = offsets.map((_, i) => (badTok.has(i) || i === 1 ? 1 : 0));
    expect(decodeTokenPredictionsToBreaks(textMix, offsets, labels, 'zh')).toEqual([
      { char_idx: wangEnd, level: 1 }
    ]);

    // Korean Latin+bound-particle integrity (architecture|의 blocked)
    const koMix = '이 논문은 Transformer architecture의 효율성을 분석한다.';
    const archStart = koMix.indexOf('architecture');
    const archEnd = archStart + 'architecture'.length;
    const koOffsets: Array<[number, number]> = [
      [0, 1],
      [2, 5],
      [6, 17],
      [archStart, archEnd],
      [archEnd, archEnd + 1],
      [archEnd + 2, koMix.indexOf('분석한다.') - 1],
      [koMix.indexOf('분석한다.'), koMix.length]
    ];
    expect(decodeTokenPredictionsToBreaks(koMix, koOffsets, [0, 0, 0, 1, 1, 0, 0], 'ko')).toEqual([
      { char_idx: archEnd + 1, level: 1 }
    ]);

    // English dangling 'the' blocked even when block lang is 'zh'
    const zhEnArt = '我们观察到 traits of the Assistant persona 在变化。';
    const theEnd = zhEnArt.indexOf('the') + 3;
    const zaOffsets: Array<[number, number]> = [
      [0, 5],
      [6, 12],
      [13, 15],
      [16, theEnd],
      [theEnd + 1, zhEnArt.indexOf('Assistant') + 9],
      [zhEnArt.indexOf('persona'), zhEnArt.indexOf('persona') + 7],
      [zhEnArt.indexOf('在'), zhEnArt.length]
    ];
    const zaProbs: Array<[number, number, number]> = [
      [0.9, 0.05, 0.05],
      [0.9, 0.05, 0.05],
      [0.9, 0.05, 0.05],
      [0.01, 0.97, 0.02],
      [0.9, 0.05, 0.05],
      [0.1, 0.8, 0.1],
      [0.9, 0.05, 0.05]
    ];
    const dpZa = decodeProbsToBreaksDp(zhEnArt, zaOffsets, zaProbs, 'zh', 'short');
    expect(dpZa.every((b) => b.char_idx !== theEnd)).toBe(true);
    expect(decodeTokenPredictionsToBreaks(zhEnArt, zaOffsets, [0, 0, 0, 1, 0, 0, 0], 'zh')).toEqual([]);

    // Chinese '的' blocked even when block lang is 'en'
    const enZh = 'Results hold.\n我们看了一本有趣的书。';
    const dePos = enZh.indexOf('的');
    const ezOffsets: Array<[number, number]> = [
      [0, 7],
      [8, 13],
      [14, 16],
      [16, 17],
      [17, 19],
      [19, dePos],
      [dePos, dePos + 1],
      [dePos + 1, enZh.length]
    ];
    const ezBreaks = decodeTokenPredictionsToBreaks(enZh, ezOffsets, [0, 2, 0, 0, 0, 1, 0, 0], 'en');
    expect(ezBreaks.every((b) => b.char_idx !== dePos)).toBe(true);
  });

  it('guards abbreviations, initials, explicit newlines, closing symbols, and ASCII opening quotes', () => {
    // Expanded KNOWN_ABBREVS (al.) and single-letter initials (J. K. Rowling)
    const cite = 'Observed in Wang et al. (2025) and J. K. Rowling wrote this book.';
    const words = cite.split(' ');
    const offsetsC: Array<[number, number]> = [];
    let p = 0;
    for (const w of words) {
      offsetsC.push([p, p + w.length]);
      p += w.length + 1;
    }
    const probsC: Array<[number, number, number]> = offsetsC.map(() => [0.95, 0.03, 0.02]);
    const dpC = decodeProbsToBreaksDp(cite, offsetsC, probsC, 'en', 'standard');
    const forbidden = new Set([
      cite.indexOf('al.') + 3,
      cite.indexOf('J.') + 2,
      cite.indexOf('K.') + 2
    ]);
    expect(dpC.every((b) => !forbidden.has(b.char_idx))).toBe(true);

    // Explicit newline forces hard level-2 segment boundary across all granularities
    const multiline = 'First line without period\n第二行没有句号继续阅读';
    const nlPos = multiline.indexOf('\n');
    const mlOffsets: Array<[number, number]> = [
      [0, 5],
      [6, 10],
      [11, 18],
      [19, nlPos],
      [nlPos + 1, nlPos + 4],
      [nlPos + 4, multiline.length]
    ];
    const mlProbs: Array<[number, number, number]> = mlOffsets.map(() => [0.95, 0.03, 0.02]);
    for (const gran of ['short', 'standard', 'long'] as const) {
      const dpMl = decodeProbsToBreaksDp(multiline, mlOffsets, mlProbs, 'en', gran);
      expect(dpMl).toContainEqual({ char_idx: nlPos, level: 2 });
    }

    // Closing symbols (%, ℃) attach cleanly
    const pctText = 'Efficiency rose 50% at 20℃ today.';
    const pctOffsets: Array<[number, number]> = [
      [0, 10],
      [11, 15],
      [16, 18],
      [18, 19],
      [20, 22],
      [23, 25],
      [25, 26],
      [27, 33]
    ];
    expect(decodeTokenPredictionsToBreaks(pctText, pctOffsets, [0, 0, 1, 0, 0, 1, 0, 0], 'en')).toEqual([
      { char_idx: 19, level: 1 },
      { char_idx: 26, level: 1 }
    ]);

    // ASCII opening quote after ： rewinds cleanly; left single curly quote ‘ never stranded;
    // closing quote after — stays valid
    const quoteZh = '他说："明天再试一次。"大家都同意。';
    const qzOffsets: Array<[number, number]> = [
      [0, 2],
      [2, 4],
      [4, 11],
      [11, 12],
      [12, quoteZh.length]
    ];
    expect(decodeTokenPredictionsToBreaks(quoteZh, qzOffsets, [0, 1, 0, 2, 0], 'zh')).toEqual([
      { char_idx: 3, level: 1 },
      { char_idx: 12, level: 2 }
    ]);

    const singleQ = 'Read \u2018carefully\u2019 now.';
    const sqOffsets: Array<[number, number]> = [
      [0, 4],
      [5, 6],
      [6, 15],
      [15, 16],
      [17, 21]
    ];
    expect(decodeTokenPredictionsToBreaks(singleQ, sqOffsets, [0, 1, 0, 0, 0], 'en')).toEqual([]);

    const dashClose = '"Perhaps\u2014" But he stopped.';
    const closeEnd = dashClose.indexOf('" But') + 1;
    const dcOffsets: Array<[number, number]> = [
      [0, 1],
      [1, 8],
      [8, 10],
      [11, 14],
      [15, 17],
      [18, dashClose.length]
    ];
    expect(decodeTokenPredictionsToBreaks(dashClose, dcOffsets, [0, 0, 2, 0, 0, 0], 'en')).toEqual([
      { char_idx: closeEnd, level: 2 }
    ]);
  });

  it('applies transitional DP em/en-dash boundary bonus while excluding numeric ranges', () => {
    const dashAwareOffsets = (s: string): Array<[number, number]> => {
      const spans: Array<[number, number]> = [];
      let i = 0;
      while (i < s.length) {
        if (/\s/.test(s[i])) {
          i += 1;
          continue;
        }
        if (s[i] === '\u2014' || s[i] === '\u2013') {
          spans.push([i, i + 1]);
          i += 1;
          continue;
        }
        let j = i;
        while (j < s.length && !/\s/.test(s[j]) && s[j] !== '\u2014' && s[j] !== '\u2013') {
          j += 1;
        }
        spans.push([i, j]);
        i = j;
      }
      return spans;
    };

    // Post-dash boundary (agentic—|and, pBreak=0.326) beats downstream narrative agency | to be (0.942)
    const sNew =
      'We consider \u201cagentic routers\u201d and \u201cnarrative agency\u201d to be ' +
      'ambiguously agentic\u2014and narrative agency to be ambiguously ' +
      'persona-like\u2014for the reasons discussed above.';
    const offsetsNew = dashAwareOffsets(sNew);
    const probsNew: Array<[number, number, number]> = offsetsNew.map(() => [0.96, 0.03, 0.01]);
    const em1 = sNew.indexOf('\u2014');
    const em2 = sNew.indexOf('\u2014', em1 + 1);
    const idxEm1 = offsetsNew.findIndex(([s, e]) => s === em1 && e === em1 + 1);
    const idxEm2 = offsetsNew.findIndex(([s, e]) => s === em2 && e === em2 + 1);
    const idxAgency1 = offsetsNew.findIndex(([s, e]) => sNew.slice(s, e) === 'agency\u201d');
    const idxAgency2 = offsetsNew.findIndex(([s, e]) => sNew.slice(s, e) === 'agency' && s > em1);
    probsNew[idxAgency1] = [0.02, 0.96, 0.02];
    probsNew[idxEm1] = [0.674, 0.05, 0.276];
    probsNew[idxAgency2] = [0.058, 0.93, 0.012];
    probsNew[idxEm2] = [0.244, 0.076, 0.68];

    const dpNew = decodeProbsToBreaksDp(sNew, offsetsNew, probsNew, 'en', 'standard');
    const posNew = new Set(dpNew.map((b) => b.char_idx));
    expect(posNew.has(em1 + 1)).toBe(true);
    expect(posNew.has(em2 + 1)).toBe(true);
    expect(posNew.has(offsetsNew[idxAgency2][1])).toBe(false);

    // Pre-dash boundary (emotions|—like, pBreak=0.582) receives bonus and beats competing non-dash break
    const sPre =
      'They appear to express emotions\u2014like frustration when struggling with a ' +
      'task\u2014despite no explicit training.';
    const offsetsPre = dashAwareOffsets(sPre);
    const probsPre: Array<[number, number, number]> = offsetsPre.map(() => [0.96, 0.03, 0.01]);
    const emPre1 = sPre.indexOf('\u2014');
    const emPre2 = sPre.indexOf('\u2014', emPre1 + 1);
    const idxEmotions = offsetsPre.findIndex(([s, e]) => sPre.slice(s, e) === 'emotions');
    const idxFrust = offsetsPre.findIndex(([s, e]) => sPre.slice(s, e) === 'frustration');
    const idxEmPre2 = offsetsPre.findIndex(([s, e]) => s === emPre2 && e === emPre2 + 1);
    probsPre[idxEmotions] = [0.418, 0.5, 0.082];
    probsPre[idxFrust] = [0.2, 0.75, 0.05];
    probsPre[idxEmPre2] = [0.15, 0.7, 0.15];

    const dpPre = decodeProbsToBreaksDp(sPre, offsetsPre, probsPre, 'en', 'standard');
    const posPre = new Set(dpPre.map((b) => b.char_idx));
    expect(posPre.has(emPre1)).toBe(true);
    expect(posPre.has(offsetsPre[idxFrust][1])).toBe(false);

    // Numeric en-dash ranges (2020–2025, 10–20) must NOT receive the dash bonus
    const rangeCases: Array<[string, string, string]> = [
      [
        'The annual longitudinal study spanning 2020\u20132025 recorded steady growth across every region.',
        '2020',
        '2025'
      ],
      [
        'This year\u2019s report recorded 10\u201320 percent steady growth across every coastal region.',
        '10',
        'percent'
      ]
    ];
    for (const [textNum, leftTok, cleanTok] of rangeCases) {
      const offsetsNum = dashAwareOffsets(textNum);
      const probsNum: Array<[number, number, number]> = offsetsNum.map(() => [0.96, 0.03, 0.01]);
      const enIdx = textNum.indexOf('\u2013');
      const idxLeft = offsetsNum.findIndex(([s, e]) => textNum.slice(s, e) === leftTok);
      const idxEn = offsetsNum.findIndex(([s, e]) => s === enIdx && e === enIdx + 1);
      const idxClean = offsetsNum.findIndex(([s, e]) => textNum.slice(s, e) === cleanTok);
      probsNum[idxLeft] = [0.65, 0.35, 0.0];
      probsNum[idxEn] = [0.65, 0.35, 0.0];
      probsNum[idxClean] = [0.45, 0.55, 0.0];

      const dpNum = decodeProbsToBreaksDp(textNum, offsetsNum, probsNum, 'en', 'standard');
      const posNum = new Set(dpNum.map((b) => b.char_idx));
      expect(posNum.has(enIdx)).toBe(false);
      expect(posNum.has(enIdx + 1)).toBe(false);
      expect(posNum.has(offsetsNum[idxClean][1])).toBe(true);
    }
  });
});

const localModelDir = process.env.LOCAL_ONNX_MODEL_DIR;
const hasLocalModel =
  typeof localModelDir === 'string' &&
  localModelDir.length > 0 &&
  existsSync(join(localModelDir, 'model_int8.onnx')) &&
  existsSync(join(localModelDir, 'tokenizer.json'));

describe.skipIf(!hasLocalModel)('live onnxruntime-web WASM parity against Python OnnxChunker', () => {
  it('matches Python tokenizer IDs/offsets and end-to-end ONNX WASM chunks across all 9 languages, emojis, CJK quotes, and >600-token sliding window', async () => {
    const dir = localModelDir!;
    const rawTok = JSON.parse(readFileSync(join(dir, 'tokenizer.json'), 'utf-8')) as RawTokenizerJson;
    const rawCfg = JSON.parse(readFileSync(join(dir, 'inference_config.json'), 'utf-8')) as {
      max_length?: number;
      window?: number;
      stride?: number;
      margin?: number;
      temperature?: number;
      label_biases?: [number, number, number];
      cls_token_id?: number;
      sep_token_id?: number;
    };

    const tokenizer = new UnigramTokenizer(rawTok);

    // 1. Verify exact tokenizer parity across all 12 fixture items.
    for (const item of fixture.items) {
      const enc = tokenizer.encode(item.text);
      expect(enc.ids.length, `token count for ${item.id}`).toBe(item.num_tokens);
      const limit = Math.min(enc.ids.length, 510);
      expect(enc.ids.slice(0, limit), `ids for ${item.id}`).toEqual(item.first_window_ids);
      expect(enc.offsets.slice(0, limit), `utf16 offsets for ${item.id}`).toEqual(
        item.first_window_offsets_utf16
      );
    }

    // 2. Load real model_int8.onnx in onnxruntime-web WASM.
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;

    const modelBytes = new Uint8Array(readFileSync(join(dir, 'model_int8.onnx')));
    const loadStart = performance.now();
    const session = await ort.InferenceSession.create(modelBytes, {
      executionProviders: ['wasm']
    });
    const loadMs = performance.now() - loadStart;

    const windowSize = rawCfg.max_length ?? rawCfg.window ?? 512;
    const stride = rawCfg.stride ?? 256;
    const margin = rawCfg.margin ?? 64;
    const temperature = rawCfg.temperature ?? 1.0;
    const labelBiases: [number, number, number] = rawCfg.label_biases ?? [0, 0, 0];
    const clsId = rawCfg.cls_token_id ?? tokenizer.clsTokenId;
    const sepId = rawCfg.sep_token_id ?? tokenizer.sepTokenId;
    const inputNames = new Set(session.inputNames);

    const runWindowLogits = async (tokenIds: number[]): Promise<Float32Array> => {
      const prefix = clsId !== null && clsId !== undefined ? [clsId] : [];
      const suffix = sepId !== null && sepId !== undefined ? [sepId] : [];
      const fullIds = [...prefix, ...tokenIds, ...suffix];
      const seqLen = fullIds.length;

      const inputIdsData = BigInt64Array.from(fullIds, (id) => BigInt(id));
      const feeds: Record<string, InstanceType<typeof ort.Tensor>> = {
        input_ids: new ort.Tensor('int64', inputIdsData, [1, seqLen])
      };
      if (inputNames.has('attention_mask')) {
        const maskData = new BigInt64Array(seqLen).fill(1n);
        feeds.attention_mask = new ort.Tensor('int64', maskData, [1, seqLen]);
      }
      if (inputNames.has('token_type_ids')) {
        const typeData = new BigInt64Array(seqLen);
        feeds.token_type_ids = new ort.Tensor('int64', typeData, [1, seqLen]);
      }

      const outputs = await session.run(feeds);
      const outputName = session.outputNames[0];
      const logitsTensor = outputs[outputName];
      const rawLogits = logitsTensor.data as Float32Array;
      const startFloats = prefix.length * 3;
      const endFloats = (seqLen - suffix.length) * 3;
      return rawLogits.subarray(startFloats, endFloats);
    };

    const runPredict = async (
      text: string,
      lang: SupportedLang,
      levelMode: OnnxLevelMode,
      granularity: Granularity
    ): Promise<FixtureChunk[]> => {
      const enc = tokenizer.encode(text);
      const specialOverhead =
        (clsId !== null && clsId !== undefined ? 1 : 0) +
        (sepId !== null && sepId !== undefined ? 1 : 0);
      const contentWindow = Math.max(1, windowSize - specialOverhead);
      const effectiveMargin = Math.min(margin, Math.max(0, Math.floor((contentWindow - 1) / 2)));
      const maxStride = Math.max(1, contentWindow - 2 * effectiveMargin);
      const effectiveStride = Math.min(stride, maxStride);
      const windows = computeWindows(enc.ids.length, contentWindow, effectiveStride, effectiveMargin);

      if (levelMode === 'auto') {
        const winProbs = [];
        for (const w of windows) {
          const logits = await runWindowLogits(enc.ids.slice(w.winStart, w.winEnd));
          winProbs.push(applySoftmaxToLogits(logits, w.winEnd - w.winStart, temperature));
        }
        const stitchedProbs = stitchWindowProbs(enc.ids.length, windows, winProbs);
        const breaks = decodeProbsToBreaksDp(
          text,
          enc.offsets,
          stitchedProbs,
          lang,
          granularity,
          enc.specialTokensMask
        );
        const resp = buildOnnxChunkResponse(text, breaks, lang, 'auto', granularity, 0);
        return resp.chunks.map((c) => ({
          text: c.text,
          startOffset: c.startOffset,
          endOffset: c.endOffset,
          endLevel: c.endLevel ?? 0
        }));
      } else {
        const winLabels = [];
        for (const w of windows) {
          const logits = await runWindowLogits(enc.ids.slice(w.winStart, w.winEnd));
          winLabels.push(applyLabelBiasesAndArgmax(logits, w.winEnd - w.winStart, labelBiases, temperature));
        }
        const stitchedLabels = stitchWindowLabels(enc.ids.length, windows, winLabels);
        const breaks = decodeTokenPredictionsToBreaks(
          text,
          enc.offsets,
          stitchedLabels,
          lang,
          enc.specialTokensMask
        );
        const resp = buildOnnxChunkResponse(text, breaks, lang, levelMode, granularity, 0);
        return resp.chunks.map((c) => ({
          text: c.text,
          startOffset: c.startOffset,
          endOffset: c.endOffset,
          endLevel: c.endLevel ?? 0
        }));
      }
    };

    let exactMatches = 0;
    let totalChecks = 0;
    let tp = 0;
    let fp = 0;
    let fn = 0;
    const mismatches: string[] = [];

    for (const item of fixture.items) {
      for (const [modeKey, expectedChunks] of Object.entries(item.modes)) {
        totalChecks += 1;
        let actual: FixtureChunk[];
        if (modeKey.startsWith('auto_')) {
          const gran = modeKey.slice(5) as Granularity;
          actual = await runPredict(item.text, item.lang, 'auto', gran);
        } else {
          actual = await runPredict(item.text, item.lang, modeKey as OnnxLevelMode, 'standard');
        }
        const matches = JSON.stringify(actual) === JSON.stringify(expectedChunks);
        if (matches) {
          exactMatches += 1;
        } else {
          mismatches.push(
            `${item.id}(${modeKey}): py=${expectedChunks.length} vs wasm=${actual.length}`
          );
        }

        const expBounds = new Set(expectedChunks.slice(0, -1).map((c) => c.endOffset));
        const actBounds = new Set(actual.slice(0, -1).map((c) => c.endOffset));
        for (const b of actBounds) {
          if (expBounds.has(b)) tp += 1;
          else fp += 1;
        }
        for (const b of expBounds) {
          if (!actBounds.has(b)) fn += 1;
        }

        // Every output chunk must strictly tile valid UTF-16 slices of the source text.
        let prevEnd = 0;
        for (const chunk of actual) {
          expect(chunk.startOffset).toBeGreaterThanOrEqual(prevEnd);
          expect(chunk.endOffset).toBeGreaterThan(chunk.startOffset);
          expect(chunk.endOffset).toBeLessThanOrEqual(item.text.length);
          expect(chunk.text).toBe(item.text.slice(chunk.startOffset, chunk.endOffset));
          prevEnd = chunk.endOffset;
        }
      }
    }

    // Measure warm single-paragraph inference latency across 5 runs.
    const enItem = fixture.items.find((x) => x.id === 'en')!;
    const warmLatencies: number[] = [];
    for (let r = 0; r < 5; r += 1) {
      const t0 = performance.now();
      await runPredict(enItem.text, enItem.lang, 'auto', 'standard');
      warmLatencies.push(performance.now() - t0);
    }
    const longItem = fixture.items.find((x) => x.id === 'en_long')!;
    const longStart = performance.now();
    await runPredict(longItem.text, longItem.lang, 'auto', 'standard');
    const longMs = performance.now() - longStart;

    await session.release();

    const avgWarmMs = warmLatencies.reduce((a, b) => a + b, 0) / warmLatencies.length;
    const boundaryF1 = (2 * tp) / Math.max(1, 2 * tp + fp + fn);
    console.info(
      `[WASM Parity] exact=${exactMatches}/${totalChecks} (${((exactMatches / totalChecks) * 100).toFixed(1)}%) | boundary_F1=${(boundaryF1 * 100).toFixed(2)}% (tp=${tp}, fp=${fp}, fn=${fn}) | load=${loadMs.toFixed(1)}ms | warm_en_avg=${avgWarmMs.toFixed(1)}ms | long_643tok=${longMs.toFixed(1)}ms`
    );
    expect(boundaryF1).toBeGreaterThanOrEqual(0.95);
    expect(exactMatches / totalChecks).toBeGreaterThanOrEqual(0.8);
  }, 60000);
});
