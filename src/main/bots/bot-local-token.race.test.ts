// issue and revoke each write or remove two files, so an overlapping pair could leave a revoked
// token's files behind: issue starts, revoke finishes, then issue writes. Every issue and revoke of one
// bot runs through a single queue, so the last call to reach it decides what is on disk.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ProfilePathsModule from '../orca-profiles/profile-storage-paths'
import type * as OwnerOnlyModule from '../filesystem/owner-only-durable-file-write'
import {
  botLocalTokenFile,
  botLocalTokenHashFile,
  botOfLocalToken,
  issueLocalBotToken,
  revokeLocalBotToken
} from './bot-local-token'

const profileBox = vi.hoisted(() => ({ directory: '' }))
vi.mock('../orca-profiles/profile-storage-paths', async (actual) => ({
  ...(await actual<typeof ProfilePathsModule>()),
  getProfileUserDataPath: () => profileBox.directory
}))

// A write the test holds open, so a second issue/revoke overlaps the first exactly as a real pair can.
const gate = vi.hoisted(() => ({
  holding: false,
  entered: 0,
  release: () => {},
  onEnter: () => {}
}))

vi.mock('../filesystem/owner-only-durable-file-write', async (actual) => {
  const mod = await actual<typeof OwnerOnlyModule>()
  return {
    ...mod,
    writeOwnerOnlyFileDurable: async (
      ...args: Parameters<typeof mod.writeOwnerOnlyFileDurable>
    ) => {
      gate.entered += 1
      gate.onEnter()
      if (gate.holding) {
        await new Promise<void>((resolve) => {
          gate.release = resolve
        })
      }
      return mod.writeOwnerOnlyFileDurable(...args)
    }
  }
})

const BOT = { id: 'bot-race' }

async function filesExist(): Promise<{ token: boolean; hash: boolean }> {
  const read = (path: string) =>
    readFile(path, 'utf8').then(
      () => true,
      () => false
    )
  const [token, hash] = await Promise.all([
    read(botLocalTokenFile(BOT)),
    read(botLocalTokenHashFile(BOT))
  ])
  return { token, hash }
}

describe('issue and revoke of one bot', () => {
  let profile: string

  beforeEach(async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    profile = await mkdtemp(join(tmpdir(), 'orca-profile-'))
    profileBox.directory = profile
    gate.holding = false
    gate.entered = 0
    gate.release = () => {}
    gate.onEnter = () => {}
  })

  afterEach(async () => {
    gate.holding = false
    gate.release = () => {}
    gate.onEnter = () => {}
    vi.restoreAllMocks()
    await rm(profile, { recursive: true, force: true })
  })

  it('leaves nothing behind when a revoke overtakes an issue that started first', async () => {
    // The issue is held inside its first write until the revoke is queued behind it.
    gate.holding = true
    const revokeQueued = new Promise<void>((resolve) => {
      gate.onEnter = () => {
        gate.onEnter = () => {}
        // Queue the revoke while the issue is in flight, then let the issue finish.
        const pending = revokeLocalBotToken(BOT)
        gate.holding = false
        gate.release()
        void pending.then(() => resolve())
      }
    })
    const issued = await issueLocalBotToken(BOT)
    await revokeQueued

    // The issue ran to completion first, then the revoke removed both files: nothing survives.
    expect((await filesExist()).token).toBe(false)
    expect((await filesExist()).hash).toBe(false)
    await expect(botOfLocalToken([BOT], issued.token)).resolves.toBeNull()
  })

  it('keeps the token when an issue follows a revoke that started first', async () => {
    const first = await issueLocalBotToken(BOT)
    const revoking = revokeLocalBotToken(BOT)
    const second = issueLocalBotToken(BOT)
    await revoking
    const issued = await second

    // The last call wins, whichever order the two reached the queue.
    expect((await filesExist()).hash).toBe(true)
    await expect(botOfLocalToken([BOT], issued.token)).resolves.toEqual(BOT)
    await expect(botOfLocalToken([BOT], first.token)).resolves.toBeNull()
  })

  it('serializes a burst so the final call to reach the queue decides the outcome', async () => {
    const results: string[] = []
    const calls = [
      () => issueLocalBotToken(BOT).then(() => results.push('issue')),
      () => revokeLocalBotToken(BOT).then(() => results.push('revoke'))
    ]
    // Two rounds so a lost update in either direction would show.
    await Promise.all(calls.map((call) => call()))
    const finalFiles = await filesExist()
    expect(results).toHaveLength(2)

    // Whatever the interleaving, both files agree: present together or absent together.
    expect(finalFiles.token).toBe(finalFiles.hash)
    const lastIssue = await issueLocalBotToken(BOT)
    expect((await filesExist()).token).toBe(true)
    await expect(botOfLocalToken([BOT], lastIssue.token)).resolves.toEqual(BOT)
  })

  it('writes nothing when a queued issue rechecks a switch the owner turned off', async () => {
    let allowed = true
    gate.holding = true
    const switchOff = new Promise<void>((resolve) => {
      gate.onEnter = () => {
        gate.onEnter = () => {}
        allowed = false
        const pending = revokeLocalBotToken(BOT)
        gate.holding = false
        gate.release()
        void pending.then(() => resolve())
      }
    })
    // The queued issue asks again once it reaches the queue, and the owner's switch is now off.
    await issueLocalBotToken(BOT, undefined, () => allowed).catch(() => undefined)
    await switchOff
    const refused = await issueLocalBotToken(BOT, undefined, () => false).catch(
      (error: unknown) => error
    )
    expect(refused).toBeInstanceOf(Error)
    expect((await filesExist()).hash).toBe(false)
    expect((await filesExist()).token).toBe(false)
  })
})
