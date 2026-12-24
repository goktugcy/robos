import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// The browser's audio worklet, run at 48 kHz with stand-ins for the browser's classes.
type Port = {
  sent: (ArrayBuffer | number)[]
  postMessage: (data: ArrayBuffer | number) => void
  onmessage?: (event: { data: ArrayBuffer }) => void
}
type Node = { port: Port; process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean }
const nodes: Record<string, new () => Node> = {}
class AudioWorkletProcessor {
  port: Port = { sent: [], postMessage: (data) => void this.port.sent.push(data) }
}
runInNewContext(readFileSync(new URL('../../apps/web/public/voice.js', import.meta.url), 'utf8'), {
  AudioWorkletProcessor,
  registerProcessor: (name: string, node: new () => Node) => (nodes[name] = node),
  sampleRate: 48000,
})
const tone = (from: number, volume: number) =>
  Float32Array.from(
    { length: 128 },
    (_, i) => volume * Math.sin(((from + i) * 2 * Math.PI * 440) / 48000),
  )
const blocks = (node: Node) =>
  node.port.sent.filter((data): data is ArrayBuffer => typeof data !== 'number')

test('speech reaches the other side as it was, silence is not sent', () => {
  const capture = new nodes['robos-capture']!()
  const feed = (seconds: number, volume: number) => {
    for (let i = 0; i < seconds * 48000; i += 128) capture.process([[tone(i, volume)]], [[]])
  }
  feed(1, 0.001)
  expect(blocks(capture)).toHaveLength(0)
  feed(1, 0.5)
  // One second, and up to 100 ms from before it.
  const speech = blocks(capture).length
  expect(speech).toBeGreaterThanOrEqual(50)
  expect(speech).toBeLessThanOrEqual(56)
  expect(blocks(capture).every((block) => block.byteLength === 320)).toBe(true)
  feed(2, 0)
  // It goes on for 400 ms, so that pauses between words do not cut it.
  expect(blocks(capture).length - speech).toBeLessThanOrEqual(21)

  const playback = new nodes['robos-playback']!()
  const played: number[] = []
  const play = () => {
    const output = new Float32Array(128)
    playback.process([], [[output]])
    played.push(...output)
  }
  play()
  expect(Math.max(...played)).toBe(0)
  // A block every 20 ms, as over the network.
  for (const block of blocks(capture).slice(6, 46)) {
    playback.port.onmessage!({ data: block })
    for (let i = 0; i < 7; i++) play()
  }
  const steady = played.slice(12000, 36000)
  expect(Math.max(...steady)).toBeGreaterThan(0.45)
  expect(Math.max(...steady)).toBeLessThan(0.55)
  const crossings = steady.filter((value, i) => i && value >= 0 && steady[i - 1]! < 0).length
  expect(Math.abs(crossings - 220)).toBeLessThanOrEqual(2)
})

test('sound that piled up is skipped', () => {
  const playback = new nodes['robos-playback']!()
  const loud = (byte: number) => new Uint8Array(320).fill(byte).buffer
  for (let i = 0; i < 40; i++) playback.port.onmessage!({ data: loud(0xff) })
  playback.port.onmessage!({ data: loud(0x80) })
  let frames = 0
  for (
    let output = new Float32Array(128);
    !output.some((v) => v > 0.5) && frames < 96000;
    frames += 128
  ) {
    output = new Float32Array(128)
    playback.process([], [[output]])
  }
  expect(frames / 48000).toBeLessThan(0.31)
})
