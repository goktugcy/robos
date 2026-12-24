import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

// Encrypts settings that must not sit readable in the database, with AES-256-GCM. The key
// has its own file next to the database, so a copy of the database alone reveals nothing.
// Someone who can read the whole data directory has both.
export function secrets(file: string) {
  function key(create: boolean) {
    if (!existsSync(file)) {
      if (!create) return null
      writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' })
    }
    const bytes = readFileSync(file)
    if (bytes.length !== 32) throw new Error('Damaged key file: ' + file)
    return bytes
  }
  function sealBytes(name: string, value: Buffer) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key(true)!, iv)
    cipher.setAAD(Buffer.from(name))
    const text = Buffer.concat([cipher.update(value), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), text])
  }
  function openBytes(name: string, bytes: Buffer) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key(false)!, bytes.subarray(0, 12))
      decipher.setAAD(Buffer.from(name))
      decipher.setAuthTag(bytes.subarray(12, 28))
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()])
    } catch {
      return null
    }
  }
  return {
    sealBytes,
    openBytes,
    // The name is authenticated too, so a value cannot stand in for another setting.
    seal(name: string, value: unknown) {
      return sealBytes(name, Buffer.from(JSON.stringify(value))).toString('base64')
    },
    // Null when the key is missing, or the value was sealed with another key or changed.
    open(name: string, sealed: string): unknown {
      const text = openBytes(name, Buffer.from(sealed, 'base64'))
      return text && JSON.parse(text.toString('utf8'))
    },
  }
}
