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
// Two things make it clear on the robot's eight-bit speaker: a filter keeps out what 16 kHz cannot
// carry, and speech is brought to nearly full level, because a quiet voice drowns in the noise.
class Capture extends AudioWorkletProcessor {
  // Input samples for each one sent, and the filter around it, for several fractions of a sample.
  step = sampleRate / RATE
  reach = Math.ceil(8 * Math.max(1, this.step))
  filters = Array.from({ length: 33 }, (_, part) => {
    const taps = Float32Array.from({ length: this.reach * 2 }, (_, i) => {
      const x = i - this.reach + 1 - part / 32
      const wave = (x / Math.max(1, this.step)) * 0.9 * Math.PI
      return (
        (wave ? Math.sin(wave) / wave : 1) * (0.5 + 0.5 * Math.cos((Math.PI * x) / (this.reach + 1)))
      )
    })
    const sum = taps.reduce((a, b) => a + b)
    return taps.map((tap) => tap / sum)
  })
  past = new Float32Array(this.reach * 2)
  at = 0
  phase = 0
  samples = new Float32Array(BLOCK)
  filled = 0
  gain = 1
  // The blocks before speech starts, so that its first sound is not cut off.
  before = []
  open = 0
  blocks = 0
  loudest = 0
  process([[input]]) {
    if (!input) return true
    const { past } = this
    for (const value of input) {
      past[this.at] = value
      this.at = (this.at + 1) % past.length
      this.phase += 1
      // Slower microphones, as of a Bluetooth headset, give several for one.
      while (this.phase >= this.step) {
        this.phase -= this.step
        const taps = this.filters[Math.round(Math.max(0, 1 - Math.min(1, this.phase)) * 32)]
        let sum = 0
        for (let i = 0; i < taps.length; i++) sum += taps[i] * past[(this.at + i) % past.length]
        this.samples[this.filled++] = sum
        if (this.filled === BLOCK) this.finish()
      }
    }
    return true
  }
  finish() {
    let energy = 0,
      peak = 0
    for (const sample of this.samples) {
      energy += sample * sample
      peak = Math.max(peak, Math.abs(sample))
    }
    const level = Math.sqrt(energy / BLOCK)
    this.filled = 0
    if (level > 0.01) this.open = 20
    // Quickly down and slowly up, and only while somebody speaks, so pauses do not grow loud.
    const most = 0.95 / Math.max(peak, 0.01)
    const wanted = Math.min(8, Math.max(1, 0.25 / Math.max(level, 0.001)))
    const start = Math.min(this.gain, most)
    if (level > 0.01) this.gain += (wanted - this.gain) * (wanted < this.gain ? 0.5 : 0.08)
    this.gain = Math.min(this.gain, most)
    const block = new Uint8Array(BLOCK)
    for (let i = 0; i < BLOCK; i++)
      block[i] = toMulaw(this.samples[i] * (start + ((this.gain - start) * i) / BLOCK))
    this.before.push(block)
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
