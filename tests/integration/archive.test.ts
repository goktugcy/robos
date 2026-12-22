import { expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Recorder } from '@robos/recorder'
import { SimulatedCameraAdapter, SimulatedRobotAdapter } from '@robos/simulator'

it('ends a timed recording, reloads its thumbnail index and applies retention to all clip files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'robos-archive-'))
  const events: string[] = []
  const open = () => new Recorder(dir, 10 * 1024 ** 2, (event) => events.push(event))
  const recorder = open()
  try {
    const camera = new SimulatedCameraAdapter()
    const robot = new SimulatedRobotAdapter()
    const frame = await camera.frame(robot.sample(Date.now()))
    expect(
      recorder.start(async () => frame, 4, {
        trigger: 'motion',
        profile: { quality: 'compact', seconds: 1 },
      }),
    ).toBe(true)
    await expect.poll(() => recorder.started, { timeout: 6000 }).toBeNull()
    expect(events).toEqual(['recordEnd'])
    const [clip] = recorder.list()
    expect(clip.info).toMatchObject({
      trigger: 'motion',
      quality: 'compact',
      thumbnail: true,
      interrupted: false,
    })
    expect(clip.info!.durationMs).toBeGreaterThan(0)
    expect(clip.info!.durationMs).toBeLessThanOrEqual(1500)
    expect(recorder.usage().used).toBeGreaterThan(clip.bytes)
    const restored = open()
    expect(restored.list()).toEqual([clip])
    writeFileSync(join(dir, 'README.txt'), 'unrelated')
    restored.cleanup(1)
    expect(restored.list()).toHaveLength(1)
    restored.cleanup(0)
    expect(readdirSync(dir)).toEqual(['README.txt'])
  } finally {
    await recorder.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
it('keeps earlier MP4 files available when metadata is missing or invalid', () => {
  const dir = mkdtempSync(join(tmpdir(), 'robos-legacy-'))
  try {
    for (const id of ['1234567890000.mp4', '1234567890001.mp4']) writeFileSync(join(dir, id), 'legacy')
    writeFileSync(join(dir, '1234567890001.mp4.json'), '{')
    const clips = new Recorder(dir, 10 * 1024 ** 2, () => {}).list()
    expect(clips.map((c) => c.time)).toEqual([1234567890001, 1234567890000])
    expect(clips.every((c) => !c.info)).toBe(true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
