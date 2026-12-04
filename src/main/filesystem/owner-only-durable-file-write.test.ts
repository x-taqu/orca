// Owner-only durable writes on Windows fail closed when the native security addon is unavailable: a
// secret must never land in a file another local user can read.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  resetWindowsSecurityLoadForTests,
  setWindowsSecurityForTests
} from '../../shared/secure-storage/windows-security-addon'
import { createFakeWindowsSecurity } from '../../shared/secure-storage/windows-security-addon.test-fixture'
import { writeOwnerOnlyFileDurable } from './owner-only-durable-file-write'

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!

function onWindows(): void {
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
}

afterEach(() => {
  Object.defineProperty(process, 'platform', realPlatform)
  resetWindowsSecurityLoadForTests()
})

describe('writeOwnerOnlyFileDurable on Windows', () => {
  it('refuses to write a secret when the addon cannot load, leaving no file behind', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'orca-owner-only-'))
    try {
      onWindows()
      setWindowsSecurityForTests(null)
      const path = join(directory, 'secret.token')
      await expect(
        writeOwnerOnlyFileDurable(path, 'a-secret\n', { requireOwnerOnly: true })
      ).rejects.toThrow(/owner-only file protection is unavailable/)
      await expect(readFile(path, 'utf8')).rejects.toThrow()
      // No secret file; the staging attempt left only its empty folder.
      expect(await readdir(directory)).not.toContain('secret.token')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('refuses when the addon is loaded but cannot apply an owner-only DACL', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'orca-owner-only-'))
    try {
      onWindows()
      const fake = createFakeWindowsSecurity()
      // An addon that accepts the descriptor and silently drops it, as FAT32 and some shares do.
      fake.setDaclSddlAsync = () => Promise.resolve()
      setWindowsSecurityForTests(fake)
      const path = join(directory, 'secret.sha256')
      await expect(
        writeOwnerOnlyFileDurable(path, 'a-hash\n', { requireOwnerOnly: true })
      ).rejects.toThrow(/owner-only file protection is unavailable/)
      await expect(readFile(path, 'utf8')).rejects.toThrow()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('still writes a plain owner-only file when the caller does not need that guarantee', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'orca-owner-only-'))
    try {
      onWindows()
      setWindowsSecurityForTests(null)
      const path = join(directory, 'history.json')
      await writeOwnerOnlyFileDurable(path, '{}\n')
      expect(await readFile(path, 'utf8')).toBe('{}\n')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
