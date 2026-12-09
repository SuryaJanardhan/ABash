export const EMBEDDING_DIM = 256;

function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Fast, offline 256-dim Float32 semantic embedding using word + character trigram hashing.
 * Zero external runtime or model download required.
 */
export function computeLocalEmbedding(text: string): Float32Array {
  const vec = new Float32Array(EMBEDDING_DIM);
  const normalized = text.toLowerCase().replace(/[^a-z0-9_./-]+/g, " ").trim();
  if (!normalized) return vec;

  const words = normalized.split(/\s+/);
  for (const word of words) {
    if (!word) continue;
    const wHash = fnv1a(`w:${word}`);
    const wSign = (wHash & 1) === 0 ? 1 : -1;
    vec[wHash % EMBEDDING_DIM] += 2.0 * wSign;

    if (word.length >= 3) {
      for (let i = 0; i <= word.length - 3; i++) {
        const tri = word.slice(i, i + 3);
        const tHash = fnv1a(`t:${tri}`);
        const tSign = (tHash & 1) === 0 ? 1 : -1;
        vec[tHash % EMBEDDING_DIM] += 0.6 * tSign;
      }
    }
  }

  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < EMBEDDING_DIM; i++) {
      vec[i] /= norm;
    }
  }
  return vec;
}

export function embeddingToBuffer(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function bufferToEmbedding(buf: Uint8Array): Float32Array {
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}
