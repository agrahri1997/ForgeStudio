/**
 * Incremental SHA-256 (FIPS 180-4), our own implementation.
 *
 * Rationale (D4): `crypto.subtle.digest` requires the whole message in
 * memory, which forced full-file `arrayBuffer()` reads on import (up to the
 * 2 GB video cap). This core processes arbitrary streams in bounded chunks,
 * enabling hashing inside a Web Worker with `File.slice` reads that never
 * materialize more than one chunk.
 *
 * No dependencies; no license encumbrance (standard algorithm, our code).
 * Correctness is pinned by NIST test vectors in tests/unit/hash.test.ts.
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n))

export interface Sha256State {
  h: Uint32Array
  /** Total message length in BYTES (for the final length padding). */
  length: number
  /** Pending bytes not yet forming a full 64-byte block. */
  pending: Uint8Array
  pendingLength: number
  /** Reusable 64-word message schedule buffer (avoids per-block allocations). */
  w: Uint32Array
}

export function createSha256(): Sha256State {
  return {
    h: new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]),
    length: 0,
    pending: new Uint8Array(64),
    pendingLength: 0,
    w: new Uint32Array(64),
  }
}

function compress(state: Sha256State, block: Uint8Array): void {
  const w = state.w
  for (let i = 0; i < 16; i++) w[i] = (block[i * 4]! << 24) | (block[i * 4 + 1]! << 16) | (block[i * 4 + 2]! << 8) | block[i * 4 + 3]!
  for (let i = 16; i < 64; i++) {
    const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3)
    const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10)
    w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0
  }
  let [a, b, c, d, e, f, g, hh] = state.h
  for (let i = 0; i < 64; i++) {
    const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
    const ch = (e & f) ^ (~e & g)
    const t1 = (hh + S1 + ch + K[i]! + w[i]!) | 0
    const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
    const maj = (a & b) ^ (a & c) ^ (b & c)
    const t2 = (S0 + maj) | 0
    hh = g
    g = f
    f = e
    e = (d + t1) | 0
    d = c
    c = b
    b = a
    a = (t1 + t2) | 0
  }
  state.h[0] = (state.h[0]! + a) | 0
  state.h[1] = (state.h[1]! + b) | 0
  state.h[2] = (state.h[2]! + c) | 0
  state.h[3] = (state.h[3]! + d) | 0
  state.h[4] = (state.h[4]! + e) | 0
  state.h[5] = (state.h[5]! + f) | 0
  state.h[6] = (state.h[6]! + g) | 0
  state.h[7] = (state.h[7]! + hh) | 0
}

/** Feed more bytes into the hash. Chunks of any size are accepted. */
export function sha256Update(state: Sha256State, data: Uint8Array): void {
  state.length += data.length
  let offset = 0
  // Complete any pending partial block first.
  if (state.pendingLength > 0) {
    const need = 64 - state.pendingLength
    const take = Math.min(need, data.length)
    state.pending.set(data.subarray(0, take), state.pendingLength)
    state.pendingLength += take
    offset = take
    if (state.pendingLength === 64) {
      compress(state, state.pending)
      state.pendingLength = 0
    }
  }
  while (offset + 64 <= data.length) {
    compress(state, data.subarray(offset, offset + 64))
    offset += 64
  }
  const rest = data.length - offset
  if (rest > 0) {
    state.pending.set(data.subarray(offset), 0)
    state.pendingLength = rest
  }
}

/** Finalize and return the 32-byte digest. */
export function sha256Final(state: Sha256State): Uint8Array {
  // 64-bit message length in BITS — computed with floats so files up to the
  // 2 GB import cap cannot overflow an int32 shift.
  const totalBits = state.length * 8
  const bitLenHi = Math.floor(totalBits / 4294967296) >>> 0
  const bitLenLo = (totalBits % 4294967296) >>> 0
  // Padding: 0x80, zeros, then the 8-byte big-endian length. padLen is the
  // smallest value ≥ 9 making (pendingLength + padLen) a multiple of 64.
  let padLen = 64 - state.pendingLength
  if (padLen < 9) padLen += 64
  const zeros = padLen - 9
  const pad = new Uint8Array(padLen)
  pad[0] = 0x80
  pad[zeros + 1] = (bitLenHi >>> 24) & 0xff
  pad[zeros + 2] = (bitLenHi >>> 16) & 0xff
  pad[zeros + 3] = (bitLenHi >>> 8) & 0xff
  pad[zeros + 4] = (bitLenHi >>> 0) & 0xff
  pad[zeros + 5] = (bitLenLo >>> 24) & 0xff
  pad[zeros + 6] = (bitLenLo >>> 16) & 0xff
  pad[zeros + 7] = (bitLenLo >>> 8) & 0xff
  pad[zeros + 8] = (bitLenLo >>> 0) & 0xff
  const saved = state.length
  sha256Update(state, pad)
  state.length = saved
  const out = new Uint8Array(32)
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (state.h[i]! >>> 24) & 0xff
    out[i * 4 + 1] = (state.h[i]! >>> 16) & 0xff
    out[i * 4 + 2] = (state.h[i]! >>> 8) & 0xff
    out[i * 4 + 3] = (state.h[i]! >>> 0) & 0xff
  }
  return out
}

export function toHex(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += bytes[i]!.toString(16).padStart(2, '0')
  return s
}
