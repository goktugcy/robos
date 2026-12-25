import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  statfsSync,
  statSync,
  unlinkSync,
} from 'node:fs'
import sharp from 'sharp'
import {
  clipInfo,
  defaultRecording,
  type RecordingTrigger,
  type ClipInfo,
  type RecordingProfile,
  type Clip,
} from '@robos/protocol'
import { join } from 'node:path'
import installer from '@ffmpeg-installer/ffmpeg'

const filePattern = /^(?:(cams3|testCamera)-)?(\d{13})\.mp4$/
type Options = {
  source?: Clip['source']
  trigger?: RecordingTrigger
  profile?: RecordingProfile
  // Makes room by deleting older continuous recordings.
  loop?: boolean
}
const managedFile =
  /^(?:(?:cams3|testCamera)-)?(\d{13})\.(?:mp4(?:\.(?:json|jpg))?|part(?:\.interrupted)?)$/
export const binary = process.env.FFMPEG_PATH || installer.path
export class Recorder {
  private process?: ChildProcessWithoutNullStreams
  private timer?: NodeJS.Timeout
  private finished?: Promise<void>
  private deadline?: NodeJS.Timeout
  private metadata = new Map<string, ClipInfo>()
  private interrupted = false
  private archivedBytes?: number
  private stopping = false
  // Why the current or the last recording was started.
  trigger: RecordingTrigger = 'manual'
  started: number | null = null
  available = spawnSync(binary, ['-version'], { timeout: 4000 }).status === 0
  constructor(
    readonly dir: string,
    readonly limit: number,
    private report: (code: string) => void,
  ) {
    mkdirSync(dir, { recursive: true })
    // Recover fragmented files to a separate, clearly identified area.
    for (const name of readdirSync(dir)) {
      if (/^(?:(?:cams3|testCamera)-)?\d{13}\.part$/.test(name))
        renameSync(join(dir, name), join(dir, name + '.interrupted'))
      if (!filePattern.test(name)) continue
      const path = this.path(name)
      if (!existsSync(path + '.json')) continue
      try {
        if (statSync(path + '.json').size > 1024) continue
        const info = clipInfo.parse(JSON.parse(readFileSync(path + '.json', 'utf8')))
        this.metadata.set(name, { ...info, thumbnail: info.thumbnail && existsSync(path + '.jpg') })
      } catch {
        /* A missing or incomplete index must never hide a playable clip. */
      }
    }
  }
  path(id: string) {
    if (!filePattern.test(id)) throw new Error('id')
    return join(this.dir, id)
  }
  remove(id: string) {
    const path = this.path(id)
    if (!existsSync(path)) return false
    for (const file of [path + '.jpg', path + '.json', path]) if (existsSync(file)) unlinkSync(file)
    this.archivedBytes = undefined
    this.metadata.delete(id)
    return true
  }
  list(): Clip[] {
    return readdirSync(this.dir)
      .filter((n) => filePattern.test(n))
      .map((id) => {
        const [, source, time] = filePattern.exec(id)!
        return {
          id,
          time: Number(time),
          source: source as Clip['source'],
          info: this.metadata.get(id),
          bytes: statSync(this.path(id)).size,
        }
      })
      .sort((a, b) => b.time - a.time)
  }
  usage() {
    const { bsize, bavail } = statfsSync(this.dir)
    return {
      limit: this.limit,
      used: readdirSync(this.dir)
        .filter((n) => managedFile.test(n))
        .reduce((sum, n) => sum + statSync(join(this.dir, n)).size, 0),
      free: bsize * bavail,
    }
  }
  cleanup(days: number) {
    this.archivedBytes = undefined
    for (const file of readdirSync(this.dir)) {
      const match = managedFile.exec(file)
      if (!match || file.endsWith('.part') || Number(match[1]) >= Date.now() - days * 86400000) continue
      if (filePattern.test(file)) this.remove(file)
      else if (existsSync(join(this.dir, file))) unlinkSync(join(this.dir, file))
    }
  }
  private room(active?: string) {
    // Count finalized files once per recording and after cleanup. Only the partial grows per frame.
    const partial = active && existsSync(active) ? statSync(active).size : 0
    if (!active || this.archivedBytes === undefined) this.archivedBytes = this.usage().used - partial
    const { bsize, bavail } = statfsSync(this.dir)
    return this.archivedBytes + partial + 1024 * 1024 < this.limit && bsize * bavail > 128 * 1024 * 1024
  }
  // Never touches what somebody or a rule has recorded on purpose.
  makeRoom(loop: boolean, active?: string) {
    while (!this.room(active)) {
      const oldest = loop && this.list().findLast((clip) => clip.info?.trigger === 'continuous')
      if (!oldest || !this.remove(oldest.id)) return false
    }
    return true
  }
  start(
    frame: () => Promise<Buffer>,
    fps: number,
    { source, trigger = 'manual', profile = defaultRecording, loop = false }: Options = {},
  ) {
    if (!Number.isFinite(fps) || fps <= 0) return false
    if (this.process || !this.available) return false
    if (!this.makeRoom(loop)) {
      this.report('storage')
      return false
    }
    const time = Date.now(),
      base = (source ? source + '-' : '') + time,
      partial = join(this.dir, base + '.part')
    const id = base + '.mp4'
    if (existsSync(this.path(id)) || existsSync(partial)) return false
    let first: Buffer | undefined,
      frames = 0
    this.interrupted = false
    this.started = time
    this.trigger = trigger
    const proc = (this.process = spawn(binary, [
      '-loglevel',
      'error',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-vcodec',
      'mjpeg',
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-threads',
      '1',
      '-crf',
      String({ compact: 28, standard: 22, high: 18 }[profile.quality]),
      '-g',
      String(fps * 2),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+frag_keyframe+empty_moov+default_base_moof',
      '-f',
      'mp4',
      partial,
    ]))
    proc.stdout.resume()
    proc.stderr.resume()
    proc.stdin.on('error', () => {
      void this.stop(true)
    })
    proc.on('error', () => this.report('recorderError'))
    this.finished = new Promise((resolve) =>
      proc.once('close', async (code) => {
        this.stopping = true
        clearTimeout(this.deadline)
        clearInterval(this.timer)
        try {
          if (code === 0 && existsSync(partial) && statSync(partial).size > 1024) {
            const path = this.path(id)
            // Keep the video when a preview fails. The first submitted frame needs no video decode.
            const poster = first
              ? await sharp(first, { limitInputPixels: 1920 * 1080 })
                  .resize({ width: 384, withoutEnlargement: true })
                  .jpeg({ quality: 74 })
                  .toBuffer()
                  .catch(() => null)
              : null
            renameSync(partial, path)
            const info = {
              trigger,
              durationMs: Math.max(1, Math.round((frames * 1000) / fps)),
              quality: profile.quality,
              interrupted: this.interrupted,
              thumbnail: false,
            }
            try {
              if (poster) {
                writeFileSync(path + '.jpg', poster, { mode: 0o600, flag: 'wx' })
                info.thumbnail = true
              }
              writeFileSync(path + '.json', JSON.stringify(info), { mode: 0o600, flag: 'wx' })
            } catch {
              this.report('storage')
            }
            this.metadata.set(id, info)
            this.report('recordEnd')
          } else this.report('recorderError')
        } catch {
          this.report('storage')
        }
        this.process = undefined
        this.started = null
        this.stopping = false
        resolve()
      }),
    )
    let busy = false
    const push = async () => {
      if (busy || this.stopping || proc.stdin.writableNeedDrain) return
      busy = true
      try {
        if (!this.makeRoom(loop, partial)) {
          this.report('storage')
          void this.stop(true)
          return
        }
        const jpeg = await frame()
        if (this.process === proc && !this.stopping) {
          proc.stdin.write(jpeg)
          first ??= jpeg
          frames++
        }
      } catch {
        if (this.process === proc) void this.stop(true)
      } finally {
        busy = false
      }
    }
    if (profile.seconds > 0) this.deadline = setTimeout(() => void this.stop(), profile.seconds * 1000)
    this.timer = setInterval(push, 1000 / fps)
    void push()
    return true
  }
  async stop(interrupted = false) {
    if (!this.process) return
    if (this.stopping) return this.finished
    clearTimeout(this.deadline)
    this.interrupted = interrupted
    if (interrupted) this.report('interrupted')
    this.stopping = true
    clearInterval(this.timer)
    const proc = this.process
    proc.stdin.end()
    const timeout = setTimeout(() => proc.kill('SIGKILL'), 5000)
    await this.finished
    clearTimeout(timeout)
  }
}
