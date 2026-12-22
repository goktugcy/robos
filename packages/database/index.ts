import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core'
import { desc, eq, lt } from 'drizzle-orm'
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
const samples = sqliteTable('samples', { time: integer().primaryKey(), value: text().notNull() })
export async function database(file: string) {
  const client = createClient({ url: pathToFileURL(file).href })
  await client.executeMultiple(
    'PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; ' +
      (await readFile(new URL('./migrations/001_core.sql', import.meta.url), 'utf8')),
  )
  const applied = await client.execute("SELECT id FROM migrations WHERE id = '002_devices'")
  if (!applied.rows.length)
    await client.executeMultiple(
      await readFile(new URL('./migrations/002_devices.sql', import.meta.url), 'utf8'),
    )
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
    async log(event: string, detail: string, level: string) {
      return (await db.insert(audit).values({ event, detail, level, time: Date.now() }).returning())[0]
    },
    recent: () => db.select().from(audit).orderBy(desc(audit.id)).limit(100).all(),
    async sample(time: number, point: unknown) {
      await db
        .insert(samples)
        .values({ time, value: JSON.stringify(point) })
        .onConflictDoNothing()
    },
    async history() {
      return (await db.select().from(samples).orderBy(desc(samples.time)).limit(360).all())
        .reverse()
        .map((row) => JSON.parse(row.value))
    },
    async prune() {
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
