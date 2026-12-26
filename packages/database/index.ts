import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core'
import { desc, eq, lt, gte } from 'drizzle-orm'
import { modes, type DetectionEvent, type PowerHistory, type Mode } from '@robos/protocol'
import { deviceStore } from './devices'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export const users = sqliteTable('users', {
  name: text().primaryKey(),
  hash: text().notNull(),
  role: text().notNull(),
})
export const sessions = sqliteTable('sessions', {
  digest: text().primaryKey(),
  name: text().notNull(),
  expires: integer().notNull(),
})
const settings = sqliteTable('settings', { key: text().primaryKey(), value: text().notNull() })
const audit = sqliteTable('audit', {
  id: integer().primaryKey({ autoIncrement: true }),
  time: integer().notNull(),
  event: text().notNull(),
  level: text().notNull(),
  detail: text().notNull(),
})
const detections = sqliteTable('detections', {
  id: text().primaryKey(),
  time: integer().notNull(),
  kind: text().$type<DetectionEvent['kind']>().notNull(),
  label: text(),
  score: real(),
})
const samples = sqliteTable('samples', { time: integer().primaryKey(), value: text().notNull() })
const mapViews = sqliteTable('map_views', { id: integer().primaryKey(), view: text().notNull() })
export async function database(file: string) {
  const client = createClient({ url: pathToFileURL(file).href })
  await client.executeMultiple(
    'PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; ' +
      (await readFile(new URL('./migrations/001_core.sql', import.meta.url), 'utf8')),
  )
  for (const name of ['002_devices', '003_detections', '004_real_devices', '005_map']) {
    const applied = await client.execute({ sql: 'SELECT id FROM migrations WHERE id = ?', args: [name] })
    if (!applied.rows.length)
      await client.executeMultiple(
        await readFile(new URL('./migrations/' + name + '.sql', import.meta.url), 'utf8'),
      )
  }
  const db = drizzle(client)
  return {
    close: () => client.close(),
    db,
    devices: deviceStore(db),
    async get<T>(key: string, fallback: T) {
      const row = await db.select().from(settings).where(eq(settings.key, key)).get()
      return row ? (JSON.parse(row.value) as T) : fallback
    },
    async set(key: string, data: unknown) {
      const value = JSON.stringify(data)
      await db
        .insert(settings)
        .values({ key, value })
        .onConflictDoUpdate({ target: settings.key, set: { value } })
    },
    async unset(key: string) {
      await db.delete(settings).where(eq(settings.key, key))
    },
    mapViews: () => db.select().from(mapViews).all(),
    async saveMapView(id: number, view: string) {
      await db.insert(mapViews).values({ id, view }).onConflictDoNothing()
    },
    clearMapViews: () => db.delete(mapViews).run(),
    async log(event: string, detail: string, level: string) {
      return (await db.insert(audit).values({ event, detail, level, time: Date.now() }).returning())[0]
    },
    recent: () => db.select().from(audit).orderBy(desc(audit.id)).limit(100).all(),
    async saveDetections(rows: DetectionEvent[]) {
      if (!rows.length) return
      await db.insert(detections).values(rows)
      await client.execute(
        'DELETE FROM detections WHERE rowid IN (SELECT rowid FROM detections ORDER BY time DESC,rowid DESC LIMIT -1 OFFSET 500)',
      )
    },
    detectionHistory: () =>
      db
        .select()
        .from(detections)
        .where(gte(detections.time, Date.now() - 86400000))
        .orderBy(desc(detections.time))
        .limit(500)
        .all(),
    clearDetections: () => db.delete(detections).run(),
    async sample(time: number, point: unknown) {
      await db
        .insert(samples)
        .values({ time, value: JSON.stringify(point) })
        .onConflictDoNothing()
    },
    async powerHistory(now: number): Promise<PowerHistory> {
      const since = now - 86400000
      const result = await client.execute({
        sql: 'SELECT time, value FROM samples WHERE time IN (SELECT MAX(time) FROM samples WHERE time >= ? AND time <= ? GROUP BY time / 60000) ORDER BY time',
        args: [since, now],
      })
      const changes = await db
        .select({ time: audit.time, mode: audit.detail })
        .from(audit)
        .where(eq(audit.event, 'mode'))
        .orderBy(desc(audit.id))
        .limit(50)
        .all()
      return {
        battery: result.rows.map((row) => {
          const value = JSON.parse(String(row.value))
          return {
            time: Number(row.time),
            battery: value.battery ?? null,
            ...((value.source === 'cyberpi' || value.source === 'mbot2') && {
              source: value.source as 'cyberpi' | 'mbot2',
            }),
          }
        }),
        changes: changes.filter((row): row is { time: number; mode: Mode } =>
          modes.includes(row.mode as Mode),
        ),
      }
    },
    async history() {
      return (await db.select().from(samples).orderBy(desc(samples.time)).limit(360).all())
        .reverse()
        .map((row) => JSON.parse(row.value))
    },
    async prune() {
      await db.delete(detections).where(lt(detections.time, Date.now() - 86400000))
      await db.delete(samples).where(lt(samples.time, Date.now() - 86400000))
      await db.delete(sessions).where(lt(sessions.expires, Date.now()))
      await client.execute('DELETE FROM audit WHERE id <= (SELECT max(id)-5000 FROM audit)')
    },
    async account(name: string) {
      return db.select().from(users).where(eq(users.name, name)).get()
    },
    async list() {
      return db.select({ name: users.name, role: users.role }).from(users).all()
    },
    async session(digest: string) {
      return db
        .select({ name: users.name, role: users.role, expires: sessions.expires })
        .from(sessions)
        .innerJoin(users, eq(sessions.name, users.name))
        .where(eq(sessions.digest, digest))
        .get()
    },
    async revoke(digest: string) {
      await db.delete(sessions).where(eq(sessions.digest, digest))
    },
  }
}
