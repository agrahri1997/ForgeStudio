/**
 * Minimal deterministic 16-bit PCM WAV reader/writer for headless Node Audio DSP.
 */
import { clamp } from '@/shared/utils'

export interface ParsedWav {
  sampleRate: number
  numChannels: number
  channels: Float32Array[]
  durationSec: number
}

export function parseWavPcm(bytes: Uint8Array): ParsedWav | null {
  if (bytes.length < 44) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (off: number) =>
    String.fromCharCode(bytes[off] ?? 0, bytes[off + 1] ?? 0, bytes[off + 2] ?? 0, bytes[off + 3] ?? 0)
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null

  let offset = 12
  let audioFormat = 0
  let numChannels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let dataStart = -1
  let dataLength = 0

  while (offset + 8 <= bytes.length) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (body + size > bytes.length) break
    if (id === 'fmt ') {
      if (size < 16) return null
      audioFormat = view.getUint16(body, true)
      numChannels = view.getUint16(body + 2, true)
      sampleRate = view.getUint32(body + 4, true)
      bitsPerSample = view.getUint16(body + 14, true)
    } else if (id === 'data') {
      dataStart = body
      dataLength = size
      break
    }
    offset = body + size + (size % 2)
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || numChannels < 1 || numChannels > 8 || sampleRate < 8000 || dataStart < 0) {
    return null
  }

  const totalFrames = Math.floor(dataLength / (numChannels * 2))
  const channels = Array.from({ length: numChannels }, () => new Float32Array(totalFrames))
  for (let i = 0; i < totalFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = view.getInt16(dataStart + (i * numChannels + ch) * 2, true)
      channels[ch]![i] = sample / 32768
    }
  }

  return {
    sampleRate,
    numChannels,
    channels,
    durationSec: totalFrames / sampleRate,
  }
}

export function encodeWavPcm(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
  const numChannels = Math.max(1, channels.length)
  const frames = channels[0]?.length ?? 0
  const dataBytes = frames * numChannels * 2
  const out = new Uint8Array(44 + dataBytes)
  const view = new DataView(out.buffer)
  const writeAscii = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) out[off + i] = str.charCodeAt(i)
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * numChannels * 2, true)
  view.setUint16(32, numChannels * 2, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataBytes, true)

  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const s = clamp(channels[ch]?.[i] ?? 0, -1, 1)
      view.setInt16(44 + (i * numChannels + ch) * 2, Math.round(s * 32767), true)
    }
  }

  return out
}
