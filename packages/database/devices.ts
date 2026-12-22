import { and, eq, gt, lte, isNull } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { DeviceSlot, DeviceModel, Registration } from '@robos/protocol'

const devices = sqliteTable('devices', {
  id: text().primaryKey(),
  robot: text().notNull(),
  slot: text().$type<DeviceSlot>().notNull(),
  model: text().$type<DeviceModel>().notNull(),
  invitation: text(),
  expires: integer(),
  credential: text(),
  paired: integer(),
  firmware: text(),
  capabilities: text({ mode: 'json' }).$type<Registration['capabilities']>().notNull().default([]),
})
type Invite = Pick<typeof devices.$inferInsert, 'id' | 'robot' | 'slot' | 'model'> & {
  invitation: string
  expires: number
}
const { id, robot, slot, model, expires, paired, firmware, capabilities } = devices
const publicFields = { id, robot, slot, model, expires, pairedAt: paired, firmware, capabilities }

export function deviceStore(db: LibSQLDatabase) {
  return {
    async invite(row: Invite) {
      // An occupied slot cannot be replaced by issuing another ticket.
      return db.insert(devices).values(row).onConflictDoNothing().returning({ id }).get()
    },
    async enroll(digest: string, credential: string, info: Registration) {
      const now = Date.now()
      // Consume and rotate secrets in one SQLite statement, including across concurrent requests.
      return db
        .update(devices)
        .set({
          credential,
          invitation: null,
          expires: null,
          paired: now,
          firmware: info.firmware,
          capabilities: info.capabilities,
        })
        .where(
          and(eq(devices.invitation, digest), gt(expires, now), eq(model, info.model), isNull(paired)),
        )
        .returning(publicFields)
        .get()
    },
    async list(group: string) {
      return db.select(publicFields).from(devices).where(eq(robot, group)).all()
    },
    async identify(digest: string) {
      return db.select(publicFields).from(devices).where(eq(devices.credential, digest)).get()
    },
    async remove(key: string) {
      return db.delete(devices).where(eq(id, key)).returning(publicFields).get()
    },
    async expire() {
      await db.delete(devices).where(and(isNull(paired), lte(expires, Date.now())))
    },
  }
}
