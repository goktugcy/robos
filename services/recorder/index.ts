import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statfsSync,
  statSync,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import installer from '@ffmpeg-installer/ffmpeg'

const filePattern = /^(\d{13})\.mp4$/
const binary = process.env.FFMPEG_PATH || installer.path
export class Recorder {
  private process?: ChildProcessWithoutNullStreams
  private timer?: NodeJS.Timeout
  private finished?: Promise<void>
  private busy = false
  private stopping = false
  started: number | null = null
  available = spawnSync(binary, ['-version'], { timeout: 4000 }).status === 0
  constructor(
    readonly dir: string,
    readonly limit: number,
    private report: (code: string) => void,
  ) {
    mkdirSync(dir, { recursive: true })
    // Recover fragmented files to a separate, clearly identified area.
    for (const name of readdirSync(dir))
      if (/^\d{13}\.part$/.test(name)) renameSync(join(dir, name), join(dir, name + '.interrupted'))
  }
  path(id: string) {
    if (!filePattern.test(id)) throw new Error('id')
    return join(this.dir, id)
  }
  list() {
    return readdirSync(this.dir)
      .filter((n) => filePattern.test(n))
      .sort()
      .reverse()
      .map((id) => ({ id, time: Number(id.split('.')[0]), bytes: statSync(this.path(id)).size }))
  }
  usage() {
    const { bsize, bavail } = statfsSync(this.dir)
    return {
      limit: this.limit,
      used: readdirSync(this.dir)
        .filter((n) => /^\d{13}\.(mp4|part(\.interrupted)?)$/.test(n))
        .reduce((sum, n) => sum + statSync(join(this.dir, n)).size, 0),
      free: bsize * bavail,
    }
  }
  cleanup(days: number) {
    for (const file of readdirSync(this.dir)) {
      if (!/^\d{13}\.(mp4|part\.interrupted)$/.test(file)) continue
      if (Number(file.slice(0, 13)) < Date.now() - days * 86400000) unlinkSync(join(this.dir, file))
    }
  }
  private room() {
    const { used, limit, free } = this.usage()
    return used + 1024 * 1024 < limit && free > 128 * 1024 * 1024
  }
  start(frame: () => Promise<Buffer>, fps: number) {
    if (this.process || !this.available) return false
    if (!this.room()) {
      this.report('storage')
      return false
    }
    const time = Date.now(),
      partial = join(this.dir, time + '.part')
    this.started = time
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
      '22',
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
      void this.stop()
    })
    proc.on('error', () => this.report('recorderError'))
    this.finished = new Promise((resolve) =>
      proc.once('close', (code) => {
        clearInterval(this.timer)
        try {
          if (code === 0 && existsSync(partial) && statSync(partial).size > 1024) {
            renameSync(partial, this.path(time + '.mp4'))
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
    const push = async () => {
      if (this.busy || this.stopping || proc.stdin.writableNeedDrain) return
      this.busy = true
      try {
        if (!this.room()) {
          this.report('storage')
          void this.stop()
          return
        }
        const jpeg = await frame()
        if (this.process === proc && !this.stopping) proc.stdin.write(jpeg)
      } catch {
        this.report('interrupted')
        void this.stop()
      } finally {
        this.busy = false
      }
    }
    this.timer = setInterval(push, 1000 / fps)
    void push()
    return true
  }
  async stop() {
    if (!this.process) return
    this.stopping = true
    clearInterval(this.timer)
    const proc = this.process
    proc.stdin.end()
    const timeout = setTimeout(() => proc.kill('SIGKILL'), 5000)
    await this.finished
    clearTimeout(timeout)
  }
}
