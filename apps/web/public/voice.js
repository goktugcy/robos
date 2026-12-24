// Runs on the browser's audio thread. The robot's sound is 8-bit mu-law, 16 kHz, mono, in
// blocks of 320 bytes, which last 20 ms.
const RATE = 16000
const BLOCK = 320

function toMulaw(value) {
  const sample = Math.max(-1, Math.min(1, value)) * 32635
  const sign = sample < 0 ? 0x80 : 0
  const size = Math.floor(Math.abs(sample)) + 132
  const exponent = Math.max(0, 24 - Math.clz32(size))
  return ~(sign | (exponent << 4) | ((size >> (exponent + 3)) & 15)) & 255
}
function fromMulaw(byte) {
  const code = ~byte
  const size = ((((code & 15) << 3) + 132) << ((code >> 4) & 7)) - 132
  return (code & 0x80 ? -size : size) / 32768
}

// The user's microphone. Silence is not sent: the robot mutes its own microphone while it
// plays, so the user could otherwise never hear it with their microphone on.
class Capture extends AudioWorkletProcessor {
  phase = 0
  sum = 0
  count = 0
  block = new Uint8Array(BLOCK)
  filled = 0
  energy = 0
  // The blocks before speech starts, so that its first sound is not cut off.
  before = []
  open = 0
  blocks = 0
  loudest = 0
  process([[input]]) {
    if (!input) return true
    for (const value of input) {
      this.sum += value
      this.count++
      this.phase += RATE / sampleRate
      if (this.phase < 1) continue
      this.phase -= 1
      const sample = this.sum / this.count
      this.sum = this.count = 0
      this.energy += sample * sample
      this.block[this.filled++] = toMulaw(sample)
      if (this.filled === BLOCK) this.finish()
    }
    return true
  }
  finish() {
    const level = Math.sqrt(this.energy / BLOCK)
    this.filled = this.energy = 0
    if (level > 0.01) this.open = 20
    this.before.push(this.block)
    this.block = new Uint8Array(BLOCK)
    if (this.open) {
      this.open--
      for (const { buffer } of this.before.splice(0)) this.port.postMessage(buffer, [buffer])
    } else if (this.before.length > 5) this.before.shift()
    this.loudest = Math.max(this.loudest, level)
    if (++this.blocks % 5) return
    this.port.postMessage(this.loudest)
    this.loudest = 0
  }
}

// The robot's microphone. It starts with 80 ms in hand because blocks arrive unevenly, and
// skips ahead when more than 300 ms wait, so the sound stays close to the present.
class Playback extends AudioWorkletProcessor {
  waiting = []
  playing = false
  position = 0
  frames = 0
  loudest = 0
  constructor() {
    super()
    this.port.onmessage = ({ data }) => {
      for (const byte of new Uint8Array(data)) this.waiting.push(fromMulaw(byte))
      if (this.waiting.length > RATE * 0.3) this.waiting.splice(0, this.waiting.length - RATE * 0.08)
    }
  }
  process(_, [[output]]) {
    if (this.waiting.length >= RATE * 0.08) this.playing = true
    for (let i = 0; i < output.length && this.playing; i++) {
      const at = Math.floor(this.position)
      if (at + 1 >= this.waiting.length) {
        this.playing = false
        break
      }
      const share = this.position - at
      output[i] = this.waiting[at] * (1 - share) + this.waiting[at + 1] * share
      this.loudest = Math.max(this.loudest, Math.abs(output[i]))
      this.position += RATE / sampleRate
    }
    const used = Math.min(Math.floor(this.position), this.waiting.length)
    this.waiting.splice(0, used)
    this.position -= used
    this.frames += output.length
    if (this.frames >= sampleRate / 10) {
      this.port.postMessage(this.loudest)
      this.frames = this.loudest = 0
    }
    return true
  }
}

registerProcessor('robos-capture', Capture)
registerProcessor('robos-playback', Playback)
