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
