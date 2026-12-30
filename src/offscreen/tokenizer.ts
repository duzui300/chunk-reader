export interface TokenizerEncoding {
  ids: number[];
  offsets: Array<[number, number]>;
  specialTokensMask: number[];
}

interface RawAddedToken {
  id: number;
  content: string;
  special?: boolean;
}

export interface RawTokenizerJson {
  added_tokens?: RawAddedToken[];
  normalizer?: {
    type?: string;
    precompiled_charsmap?: string;
  } | null;
  pre_tokenizer?: {
    type?: string;
    replacement?: string;
    prepend_scheme?: string;
    pretokenizers?: Array<{
      type?: string;
      replacement?: string;
      prepend_scheme?: string;
    }>;
  } | null;
  model: {
    type: string;
    unk_id: number;
    vocab: Array<[string, number]>;
  };
}

interface NormalizedResult {
  normalized: string;
  origStarts: Int32Array;
  origEnds: Int32Array;
}

interface TrieNode {
  children: Map<number, TrieNode>;
  id: number;
  score: number;
}

const UNK_PENALTY = 10.0;
const WHITESPACE_RE = /\s/;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8');

function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return Uint8Array.from(Buffer.from(base64, 'base64'));
}

/**
 * Exact SentencePiece / HuggingFace `Precompiled` Double-Array Trie normalizer.
 * Maps normalized UTF-16 code units back to original UTF-16 [start, end) spans.
 */
class PrecompiledNormalizer {
  private readonly trie: Uint32Array;
  private readonly normalizedBlob: Uint8Array;
  private readonly stringCache = new Map<number, string>();

  constructor(precompiledBase64: string) {
    const bytes = decodeBase64ToBytes(precompiledBase64);
    if (bytes.byteLength < 4) {
      this.trie = new Uint32Array(0);
      this.normalizedBlob = new Uint8Array(0);
      return;
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const trieByteLength = view.getUint32(0, true);
    const trieCount = trieByteLength >>> 2;
    this.trie = new Uint32Array(trieCount);
    for (let i = 0; i < trieCount; i += 1) {
      this.trie[i] = view.getUint32(4 + (i << 2), true);
    }
    this.normalizedBlob = bytes.subarray(4 + trieByteLength);
  }

  private decodeNormalizedAt(offset: number): string {
    const cached = this.stringCache.get(offset);
    if (cached !== undefined) return cached;

    let end = offset;
    const blob = this.normalizedBlob;
    while (end < blob.length && blob[end] !== 0) {
      end += 1;
    }
    const decoded = utf8Decoder.decode(blob.subarray(offset, end));
    this.stringCache.set(offset, decoded);
    return decoded;
  }

  private matchPrefix(utf8: Uint8Array, start: number): { matchedBytes: number; normOffset: number } | null {
    const trie = this.trie;
    if (trie.length === 0) return null;

    let nodePos = 0;
    let unit = trie[0];
    let bestBytes = 0;
    let bestOffset = -1;

    for (let i = start; i < utf8.length; i += 1) {
      const byte = utf8[i];
      const offset = (unit >>> 10) << ((unit & 0x200) >>> 6);
      nodePos = (nodePos ^ offset ^ byte) >>> 0;
      if (nodePos >= trie.length) break;

      unit = trie[nodePos];
      if ((unit & 0x800000ff) !== byte) break;

      if ((unit & 0x100) !== 0) {
        const leafOffset = (unit >>> 10) << ((unit & 0x200) >>> 6);
        const leafPos = (nodePos ^ leafOffset) >>> 0;
        if (leafPos < trie.length) {
          bestBytes = i - start + 1;
          bestOffset = trie[leafPos] & 0x7fffffff;
        }
      }
    }

    if (bestBytes === 0 || bestOffset < 0) return null;
    return { matchedBytes: bestBytes, normOffset: bestOffset };
  }

  normalize(text: string): NormalizedResult {
    if (text.length === 0) {
      return {
        normalized: '',
        origStarts: new Int32Array(0),
        origEnds: new Int32Array(0)
      };
    }

    const utf8 = utf8Encoder.encode(text);
    const byteToU16 = new Int32Array(utf8.length + 1);
    let bIdx = 0;
    let u16Idx = 0;
    while (u16Idx < text.length) {
      const cp = text.codePointAt(u16Idx)!;
      const cpU16Len = cp > 0xffff ? 2 : 1;
      const cpUtf8Len = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
      for (let k = 0; k < cpUtf8Len; k += 1) {
        byteToU16[bIdx + k] = u16Idx;
      }
      bIdx += cpUtf8Len;
      u16Idx += cpU16Len;
    }
    byteToU16[utf8.length] = text.length;

    let normalized = '';
    const starts: number[] = [];
    const ends: number[] = [];

    let pos = 0;
    while (pos < utf8.length) {
      const origStart = byteToU16[pos];
      const match = this.matchPrefix(utf8, pos);

      if (match) {
        const origEnd = byteToU16[pos + match.matchedBytes];
        const piece = this.decodeNormalizedAt(match.normOffset);
        if (piece.length > 0) {
          normalized += piece;
          for (let j = 0; j < piece.length; j += 1) {
            starts.push(origStart);
            ends.push(origEnd);
          }
        }
        pos += match.matchedBytes;
      } else {
        const cp = text.codePointAt(origStart)!;
        const cpU16Len = cp > 0xffff ? 2 : 1;
        const cpUtf8Len = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
        const origEnd = origStart + cpU16Len;
        normalized += text.slice(origStart, origEnd);
        for (let j = 0; j < cpU16Len; j += 1) {
          starts.push(origStart);
          ends.push(origEnd);
        }
        pos += cpUtf8Len;
      }
    }

    return {
      normalized,
      origStarts: Int32Array.from(starts),
      origEnds: Int32Array.from(ends)
    };
  }
}

function createTrieNode(): TrieNode {
  return { children: new Map(), id: -1, score: 0 };
}

export class UnigramTokenizer {
  readonly vocabSize: number;
  readonly unkId: number;
  readonly clsTokenId: number | null;
  readonly sepTokenId: number | null;

  private readonly root: TrieNode;
  private readonly unkScore: number;
  private readonly normalizer: PrecompiledNormalizer | null;
  private readonly metaspaceChar: string;
  private readonly tokenToIdMap: Map<string, number>;

  constructor(raw: RawTokenizerJson) {
    if (!raw?.model || raw.model.type !== 'Unigram' || !Array.isArray(raw.model.vocab)) {
      throw new Error('Unsupported tokenizer.json format: expected SentencePiece Unigram model');
    }

    this.vocabSize = raw.model.vocab.length;
    this.unkId = typeof raw.model.unk_id === 'number' ? raw.model.unk_id : 3;
    this.tokenToIdMap = new Map<string, number>();

    const specialIds = new Set<number>();
    if (Array.isArray(raw.added_tokens)) {
      for (const tok of raw.added_tokens) {
        if (tok && typeof tok.id === 'number' && typeof tok.content === 'string') {
          this.tokenToIdMap.set(tok.content, tok.id);
          if (tok.special) specialIds.add(tok.id);
        }
      }
    }

    this.root = createTrieNode();
    let minScore = 0;
    const vocab = raw.model.vocab;
    for (let id = 0; id < vocab.length; id += 1) {
      const entry = vocab[id];
      const piece = entry[0];
      const score = entry[1];
      if (!this.tokenToIdMap.has(piece)) {
        this.tokenToIdMap.set(piece, id);
      }
      if (score < minScore) {
        minScore = score;
      }
      if (specialIds.has(id) || id === this.unkId || piece.length === 0) {
        continue;
      }
      this.insertTrie(piece, id, score);
    }
    this.unkScore = minScore - UNK_PENALTY;

    if (
      raw.normalizer?.type === 'Precompiled' &&
      typeof raw.normalizer.precompiled_charsmap === 'string' &&
      raw.normalizer.precompiled_charsmap.length > 0
    ) {
      this.normalizer = new PrecompiledNormalizer(raw.normalizer.precompiled_charsmap);
    } else {
      this.normalizer = null;
    }

    this.metaspaceChar = this.resolveMetaspaceChar(raw);
    const resolved = this.resolveSpecialTokenIds();
    this.clsTokenId = resolved.clsId;
    this.sepTokenId = resolved.sepId;
  }

  tokenToId(token: string): number | null {
    const id = this.tokenToIdMap.get(token);
    return id === undefined ? null : id;
  }

  encode(text: string): TokenizerEncoding {
    if (!text) {
      return { ids: [], offsets: [], specialTokensMask: [] };
    }

    const { normalized, origStarts, origEnds } = this.normalizer
      ? this.normalizer.normalize(text)
      : this.identityNormalize(text);

    const ids: number[] = [];
    const offsets: Array<[number, number]> = [];
    const specialTokensMask: number[] = [];

    const len = normalized.length;
    let i = 0;
    while (i < len) {
      while (i < len && WHITESPACE_RE.test(normalized[i])) {
        i += 1;
      }
      if (i >= len) break;

      const segStart = i;
      while (i < len && !WHITESPACE_RE.test(normalized[i])) {
        i += 1;
      }
      const segEnd = i;

      this.encodeWordSegment(
        normalized,
        segStart,
        segEnd,
        origStarts,
        origEnds,
        ids,
        offsets,
        specialTokensMask
      );
    }

    return { ids, offsets, specialTokensMask };
  }

  private resolveMetaspaceChar(raw: RawTokenizerJson): string {
    const pre = raw.pre_tokenizer;
    if (pre?.type === 'Metaspace' && typeof pre.replacement === 'string') {
      return pre.replacement;
    }
    if (pre?.type === 'Sequence' && Array.isArray(pre.pretokenizers)) {
      for (const item of pre.pretokenizers) {
        if (item?.type === 'Metaspace' && typeof item.replacement === 'string') {
          return item.replacement;
        }
      }
    }
    return '\u2581';
  }

  private resolveSpecialTokenIds(): { clsId: number | null; sepId: number | null } {
    for (const [clsTok, sepTok] of [
      ['<s>', '</s>'],
      ['[CLS]', '[SEP]'],
      ['<bos>', '<eos>']
    ] as const) {
      const clsId = this.tokenToId(clsTok);
      const sepId = this.tokenToId(sepTok);
      if (clsId !== null && sepId !== null) {
        return { clsId, sepId };
      }
    }
    return { clsId: null, sepId: null };
  }

  private insertTrie(piece: string, id: number, score: number): void {
    let node = this.root;
    for (let idx = 0; idx < piece.length; ) {
      const cp = piece.codePointAt(idx)!;
      idx += cp > 0xffff ? 2 : 1;
      let child = node.children.get(cp);
      if (!child) {
        child = createTrieNode();
        node.children.set(cp, child);
      }
      node = child;
    }
    node.id = id;
    node.score = score;
  }

  private identityNormalize(text: string): NormalizedResult {
    const nfkc = text.normalize('NFKC');
    const origStarts = new Int32Array(nfkc.length);
    const origEnds = new Int32Array(nfkc.length);
    if (nfkc.length === text.length) {
      for (let i = 0; i < text.length; ) {
        const cp = text.codePointAt(i)!;
        const step = cp > 0xffff ? 2 : 1;
        for (let k = 0; k < step; k += 1) {
          origStarts[i + k] = i;
          origEnds[i + k] = i + step;
        }
        i += step;
      }
      return { normalized: nfkc, origStarts, origEnds };
    }

    let out = '';
    const starts: number[] = [];
    const ends: number[] = [];
    for (let i = 0; i < text.length; ) {
      const cp = text.codePointAt(i)!;
      const step = cp > 0xffff ? 2 : 1;
      const chunk = text.slice(i, i + step).normalize('NFKC');
      out += chunk;
      for (let k = 0; k < chunk.length; k += 1) {
        starts.push(i);
        ends.push(i + step);
      }
      i += step;
    }
    return {
      normalized: out,
      origStarts: Int32Array.from(starts),
      origEnds: Int32Array.from(ends)
    };
  }

  private encodeWordSegment(
    normalized: string,
    segStart: number,
    segEnd: number,
    origStarts: Int32Array,
    origEnds: Int32Array,
    outIds: number[],
    outOffsets: Array<[number, number]>,
    outSpecialMask: number[]
  ): void {
    const piece = this.metaspaceChar + normalized.slice(segStart, segEnd);

    // Build code-point table and corresponding original UTF-16 [start, end) per code point.
    // Prepended metaspace aligns to the segment's first character, matching HuggingFace tokenizers.
    const cpCodes: number[] = [];
    const cpOrigStart: number[] = [];
    const cpOrigEnd: number[] = [];

    const firstOrigStart = origStarts[segStart];
    const firstOrigEnd = origEnds[segStart];
    cpCodes.push(this.metaspaceChar.codePointAt(0)!);
    cpOrigStart.push(firstOrigStart);
    cpOrigEnd.push(firstOrigEnd);

    let normIdx = segStart;
    while (normIdx < segEnd) {
      const cp = normalized.codePointAt(normIdx)!;
      const step = cp > 0xffff ? 2 : 1;
      cpCodes.push(cp);
      cpOrigStart.push(origStarts[normIdx]);
      cpOrigEnd.push(origEnds[normIdx + step - 1]);
      normIdx += step;
    }

    const cpLen = cpCodes.length;
    if (piece.length === 0 || cpLen === 0) return;

    const bestScore = new Float64Array(cpLen + 1);
    bestScore.fill(Number.NEGATIVE_INFINITY);
    bestScore[0] = 0;

    const bestPrev = new Int32Array(cpLen + 1);
    bestPrev.fill(-1);
    const bestId = new Int32Array(cpLen + 1);
    bestId.fill(this.unkId);

    for (let i = 0; i < cpLen; i += 1) {
      const base = bestScore[i];
      if (!Number.isFinite(base)) continue;

      let node: TrieNode | undefined = this.root;
      let hasSingleCharMatch = false;

      for (let j = i; j < cpLen; j += 1) {
        node = node.children.get(cpCodes[j]);
        if (!node) break;

        if (node.id >= 0) {
          if (j === i) hasSingleCharMatch = true;
          const nextIdx = j + 1;
          const score = base + node.score;
          if (score > bestScore[nextIdx]) {
            bestScore[nextIdx] = score;
            bestPrev[nextIdx] = i;
            bestId[nextIdx] = node.id;
          }
        }
      }

      if (!hasSingleCharMatch) {
        const nextIdx = i + 1;
        const score = base + this.unkScore;
        if (score > bestScore[nextIdx]) {
          bestScore[nextIdx] = score;
          bestPrev[nextIdx] = i;
          bestId[nextIdx] = this.unkId;
        }
      }
    }

    const segIds: number[] = [];
    const segSpans: Array<[number, number]> = [];
    let cur = cpLen;
    while (cur > 0) {
      const prev = bestPrev[cur];
      if (prev < 0) break;
      segIds.push(bestId[cur]);
      segSpans.push([cpOrigStart[prev], cpOrigEnd[cur - 1]]);
      cur = prev;
    }
    segIds.reverse();
    segSpans.reverse();

    // Fuse consecutive <unk> tokens (HuggingFace Unigram default fuse_unk=true).
    for (let k = 0; k < segIds.length; k += 1) {
      const id = segIds[k];
      const span = segSpans[k];
      if (
        id === this.unkId &&
        outIds.length > 0 &&
        outIds[outIds.length - 1] === this.unkId &&
        k > 0 &&
        segIds[k - 1] === this.unkId
      ) {
        outOffsets[outOffsets.length - 1][1] = span[1];
      } else {
        outIds.push(id);
        outOffsets.push([span[0], span[1]]);
        outSpecialMask.push(0);
      }
    }
  }
}
