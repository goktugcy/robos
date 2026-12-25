import { and, eq, gt, lte, isNull } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { DeviceSlot, DeviceModel, Registration } from '@robos/protocol'

const devices = sqliteTable('devices', {
  id: text().primaryKey(),
  robot: text().notNull(),
  slot: text().$type<DeviceSlot>().notNull(),
  model: text().$type<DeviceModel | 'mbot2'>().notNull(),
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
    async enroll(digest: string, credential: string, group: string, info: Registration) {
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
          and(
            eq(devices.invitation, digest),
            // The main camera pairs over the robot link, not with a bench ticket.
            eq(robot, group),
            gt(expires, now),
            eq(model, info.model),
            isNull(paired),
          ),
        )
        .returning(publicFields)
        .get()
    },
    async list(group: string) {
      return db.select(publicFields).from(devices).where(eq(robot, group)).all()
    },
    async identify(digest: string, group: string) {
      return db
        .select(publicFields)
        .from(devices)
        .where(and(eq(devices.credential, digest), eq(robot, group)))
        .get()
    },
    async remove(key: string, group: string) {
      return db
        .delete(devices)
        .where(and(eq(id, key), eq(robot, group)))
        .returning(publicFields)
        .get()
    },
    async expire() {
      await db.delete(devices).where(and(isNull(paired), lte(expires, Date.now())))
    },
    // The drive robot and its camera live in their own group. Their credential column holds the
    // link key, which never leaves the server.
    async robotInvitation(key: string, group: string, kind: LinkModel = 'mbot2') {
      return db
        .select({ invitation: devices.invitation })
        .from(devices)
        .where(
          and(eq(id, key), eq(robot, group), eq(model, kind), isNull(paired), gt(expires, Date.now())),
        )
        .get()
    },
    async enrollRobot(
      key: string,
      group: string,
      invitation: string,
      link: string,
      info: Info,
      kind: LinkModel = 'mbot2',
    ) {
      const now = Date.now()
      return db
        .update(devices)
        .set({
          credential: link,
          invitation: null,
          expires: null,
          paired: now,
          firmware: info.firmware,
          capabilities: info.capabilities,
        })
        .where(
          and(
            eq(id, key),
            eq(robot, group),
            eq(model, kind),
            eq(devices.invitation, invitation),
            gt(expires, now),
            isNull(paired),
          ),
        )
        .returning(publicFields)
        .get()
    },
    async robotFree(group: string) {
      const row = await db
        .select({ id })
        .from(devices)
        .where(and(eq(robot, group), eq(model, 'mbot2'), gt(paired, 0)))
        .get()
      return !row
    },
    // Pairs a robot that proved a fresh key and was confirmed on both sides. An unused
    // invitation gives way, a paired robot does not.
    async joinRobot(key: string, group: string, link: string, info: Info) {
      const [, rows] = await db.batch([
        db.delete(devices).where(and(eq(robot, group), eq(model, 'mbot2'), isNull(paired))),
        db
          .insert(devices)
          .values({
            id: key,
            robot: group,
            slot: 'controller',
            model: 'mbot2',
            credential: link,
            paired: Date.now(),
            firmware: info.firmware,
            capabilities: info.capabilities,
          })
          .onConflictDoNothing()
          .returning(publicFields),
      ])
      return rows[0]
    },
    async robotKey(key: string, group: string, kind: LinkModel = 'mbot2') {
      return db
        .select({ link: devices.credential })
        .from(devices)
        .where(and(eq(id, key), eq(robot, group), eq(model, kind), gt(paired, 0)))
        .get()
    },
    async connected(key: string, firmware: string, capabilities: Info['capabilities']) {
      await db.update(devices).set({ firmware, capabilities }).where(eq(id, key))
    },
  }
}
type Info = Pick<Registration, 'firmware' | 'capabilities'>
type LinkModel = 'mbot2' | 'cams3'
