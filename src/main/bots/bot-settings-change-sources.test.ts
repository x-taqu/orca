// Turning "Allow local sessions to write items as a bot" off ends the tokens it allowed: no token may
// outlive the switch that made it useful.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { issueLocalBotToken } from './bot-local-token'
import { revokeLocalBotTokensOnSwitchOff } from './bot-settings-change-sources'

const profileBox = vi.hoisted(() => ({ directory: '' }))
vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => profileBox.directory
}))

type Listener = (updates: Readonly<Partial<GlobalSettings>>, settings: GlobalSettings) => void

function storeThatFires(settings: GlobalSettings): {
  getSettings: () => GlobalSettings
  onSettingsChanged: (listener: Listener) => () => void
  set: (updates: Partial<GlobalSettings>) => void
} {
  const listeners = new Set<Listener>()
  let current = settings
  return {
    getSettings: () => current,
    onSettingsChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set: (updates) => {
      current = { ...current, ...updates }
      for (const listener of listeners) {
        listener(updates, current)
      }
    }
  }
}

describe('revokeLocalBotTokensOnSwitchOff', () => {
  let profile: string

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    profile = await mkdtemp(join(tmpdir(), 'orca-profile-'))
    profileBox.directory = profile
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(profile, { recursive: true, force: true })
  })

  it('ends every bot’s token when the switch goes off, and keeps them when it goes on', async () => {
    const scout = await issueLocalBotToken({ id: 'bot-1' })
    const ranger = await issueLocalBotToken({ id: 'bot-2' })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the listener reads only the switch.
    const store = storeThatFires({ allowLocalBotSurfaceWrites: true } as GlobalSettings)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: revoke reads only each bot's id.
    const stop = revokeLocalBotTokensOnSwitchOff(store, () => [{ id: 'bot-1' }, { id: 'bot-2' }])

    store.set({ allowLocalBotSurfaceWrites: true })
    await expect(readFile(scout.tokenFile, 'utf8')).resolves.toContain(scout.token)

    store.set({ allowLocalBotSurfaceWrites: false })
    // The revokes are fire-and-forget; wait for the files to go.
    await vi.waitFor(async () => {
      await expect(readFile(scout.tokenFile, 'utf8')).rejects.toThrow()
      await expect(readFile(ranger.tokenFile, 'utf8')).rejects.toThrow()
    })
    await expect(readFile(scout.hashFile, 'utf8')).rejects.toThrow()
    await expect(readFile(ranger.hashFile, 'utf8')).rejects.toThrow()
    stop()
  })

  it('leaves tokens alone for a settings write that does not carry the switch', async () => {
    const scout = await issueLocalBotToken({ id: 'bot-1' })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the listener reads only the switch.
    const store = storeThatFires({ allowLocalBotSurfaceWrites: true } as GlobalSettings)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: revoke reads only each bot's id.
    const stop = revokeLocalBotTokensOnSwitchOff(store, () => [{ id: 'bot-1' }])
    store.set({ botsEnabled: false })
    await expect(readFile(scout.tokenFile, 'utf8')).resolves.toContain(scout.token)
    stop()
  })
})
