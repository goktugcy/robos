import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

// The browser's side of the microphone, run without a browser: what reaches the robot of a tone.
type Processor = {
  port: { postMessage: (data: ArrayBuffer | number) => void }
  process: (input: Float32Array[][]) => void
}
const code = readFileSync(new URL('../../apps/web/public/voice.js', import.meta.url), 'utf8')
function sent(sampleRate: number, hertz: number, level: number, seconds = 2) {
  const found: Record<string, new () => Processor> = {}
  const blocks: number[] = []
  class AudioWorkletProcessor {
    port = {
      postMessage(data: ArrayBuffer | number) {
        if (typeof data === 'number') return
        for (const byte of new Uint8Array(data)) {
          const code = ~byte
          const size = ((((code & 15) << 3) + 132) << ((code >> 4) & 7)) - 132
          blocks.push((code & 0x80 ? -size : size) / 32768)
        }
      },
    }
  }
  runInNewContext(code, {
    sampleRate,
    AudioWorkletProcessor,
    registerProcessor: (name: string, type: new () => Processor) => (found[name] = type),
  })
  const capture = new found['robos-capture']()
  for (let at = 0; at < sampleRate * seconds; at += 128)
    capture.process([
      [
        Float32Array.from(
          { length: 128 },
          (_, i) => level * Math.sin((2 * Math.PI * hertz * (at + i)) / sampleRate),
        ),
      ],
    ])
  // After the first second the level has settled.
  const samples = blocks.slice(16000)
  const part = (f: number) => {
    let a = 0,
      b = 0
    samples.forEach((v, i) => {
      a += v * Math.sin((2 * Math.PI * f * i) / 16000)
      b += v * Math.cos((2 * Math.PI * f * i) / 16000)
    })
    return (2 * (a * a + b * b)) / samples.length
  }
  const all = samples.reduce((sum, v) => sum + v * v, 0)
  return {
    samples,
    noise: 10 * Math.log10((all - part(hertz)) / part(hertz)),
    peak: Math.max(...samples),
  }
}

it.each([44100, 48000, 96000])('sends a clean tone from a microphone at %i Hz', (rate) => {
  const { samples, noise } = sent(rate, 1000, 0.05)
  expect(Math.abs(samples.length - 16000)).toBeLessThan(700)
  // Mu-law itself leaves about -38 dB.
  expect(noise).toBeLessThan(-33)
})
it('raises a quiet voice, never past the limit, and leaves silence alone', () => {
  expect(sent(48000, 400, 0.05).peak).toBeGreaterThan(0.3)
  expect(sent(48000, 400, 0.9).peak).toBeLessThanOrEqual(0.96)
  expect(sent(48000, 400, 0.002).samples).toHaveLength(0)
  // What 16 kHz cannot carry would come back as another tone.
  const high = sent(48000, 11000, 0.3).samples
  expect(Math.max(0, ...high)).toBeLessThan(0.05)
})
