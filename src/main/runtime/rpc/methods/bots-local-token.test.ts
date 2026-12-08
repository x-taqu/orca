// `bots.localToken.issue|revoke` over the real RPC methods: same-host and owner-only, issue asks the
// owner's switch, revoke never does — a token must stay revocable after the switch or Bots itself is
// off. Both files live outside the bot's home, and only the saved hash decides which token works.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import {
  botLocalTokenFileName,
  botLocalTokenHashFileName
} from '../../../../shared/bots/bot-local-token'
import type { RpcContext } from '../core'
import type * as BotToolRelayModule from '../../../bots/tool-relay/bot-tool-relay'
import type * as ProfilePathsModule from '../../../orca-profiles/profile-storage-paths'
import { localBotSurfaceWriter } from './bots-items-local-surface'
import { BOT_LOCAL_TOKEN_METHODS } from './bots-local-token'

const HOME = '11111111-1111-4111-8111-111111111111'
const WORKER = '22222222-2222-4222-8222-222222222222'
const OTHER_SESSION = '33333333-3333-4333-8333-333333333333'

const profileBox = vi.hoisted(() => ({ directory: '' }))
vi.mock('../../../orca-profiles/profile-storage-paths', async (actual) => ({
  ...(await actual<typeof ProfilePathsModule>()),
  getProfileUserDataPath: () => profileBox.directory
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mock below fills this before any test reads it.
const relayBox = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../../../bots/tool-relay/bot-tool-relay', async (actual) => {
  const mod = await actual<typeof BotToolRelayModule>()
  const relay = new mod.BotToolRelay(async () => {
    throw new Error('no upstream in this test')
  })
  relayBox.current = relay
  return { ...mod, botToolRelay: relay }
})

const homeBox = vi.hoisted(() => ({ folder: '' }))
vi.mock('../../../bots/bot-home', () => ({ botHomeFolder: () => homeBox.folder }))

type Relay = BotToolRelayModule.BotToolRelay
/** The relay the mock above installed: the module must be loaded, so this waits for that import. */
const relay = async (): Promise<Relay> => {
  await import('../../../bots/tool-relay/bot-tool-relay')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mock above sets a real BotToolRelay before any test reads it.
  return relayBox.current as Relay
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the methods read only these bot fields.
const BOT = {
  id: 'bot-1',
  name: 'Scout',
  folder: 'scout',
  folderWorkspaceId: 'workspace-1',
  chatSessionId: HOME,
  paused: false,
  notifications: { needsPermission: false }
} as Bot

function context(options: {
  allow: boolean
  botsEnabled?: boolean
  pairedDeviceId?: string
  callerSessionId?: string
  bots?: Bot[]
}): RpcContext {
  const settings = { allowLocalBotSurfaceWrites: options.allow }
  const enabled = options.botsEnabled ?? true
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the methods read only these runtime fields.
  return {
    runtime: {
      bots: {
        enabled: () => enabled,
        assertEnabled: () => {
          if (!enabled) {
            throw new Error('Bots are off')
          }
        },
        list: () => options.bots ?? [BOT]
      },
      requireStore: () => ({ getSettings: () => settings }),
      botItems: { chatSource: () => ({ kind: 'home', title: 'Home Chat' }) },
      // The Home Chat records nothing acts for, so its items belong to the owner.
      getOrchestrationDb: () => ({ listBotConversationActsFor: () => new Map() }),
      listAutomationRuns: () => [],
      showAutomation: () => {
        throw new Error('no automation in this test')
      }
    },
    ...(options.pairedDeviceId === undefined ? {} : { pairedDeviceId: options.pairedDeviceId }),
    ...(options.callerSessionId === undefined
      ? {}
      : {
          orchestrationCaller: {
            orcaSessionId: options.callerSessionId,
            sessionId: options.callerSessionId,
            workspaceId: 'workspace-1'
          }
        })
  } as unknown as RpcContext
}

function method(name: 'bots.localToken.issue' | 'bots.localToken.revoke') {
  const found = BOT_LOCAL_TOKEN_METHODS.find((entry) => entry.name === name)
  if (!found) {
    throw new Error(`missing ${name}`)
  }
  return found
}

function tokenFileOf(botId: string): string {
  return join(profileBox.directory, 'bot-local-tokens', botLocalTokenFileName(botId))
}

function hashFileOf(botId: string): string {
  return join(profileBox.directory, 'bot-local-tokens', botLocalTokenHashFileName(botId))
}

describe('bots.localToken', () => {
  let profile: string

  beforeEach(async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    profile = await mkdtemp(join(tmpdir(), 'orca-profile-'))
    profileBox.directory = profile
    homeBox.folder = join(profile, 'bots-home')
  })

  afterEach(async () => {
    await rm(profile, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('writes the token and its hash outside the bot’s home, and revoke ends both', async () => {
    const issue = method('bots.localToken.issue')
    const issued = await issue.handler(
      issue.params!.parse({ botId: BOT.id }),
      context({ allow: true })
    )
    const tokenFile = tokenFileOf(BOT.id)
    const hashFile = hashFileOf(BOT.id)
    expect(issued).toEqual({ botId: BOT.id, tokenFile })
    // Nothing a bot's tools could reach inside its home names a token.
    await expect(readFile(join(homeBox.folder, '.orca-bot-token'), 'utf8')).rejects.toThrow()

    const token = (await readFile(tokenFile, 'utf8')).trim()
    // The saved hash is the token's SHA-256, never the token itself.
    const savedHash = (await readFile(hashFile, 'utf8')).trim()
    expect(savedHash).not.toBe(token)
    expect(savedHash).toMatch(/^[0-9a-f]{64}$/)
    await expect(
      localBotSurfaceWriter({ botToken: token }, context({ allow: true }))
    ).resolves.toMatchObject({ bot: { id: BOT.id }, sessionId: HOME, localSurface: true })

    const revoke = method('bots.localToken.revoke')
    await expect(
      revoke.handler(revoke.params!.parse({ botId: BOT.id }), context({ allow: true }))
    ).resolves.toEqual({ botId: BOT.id, tokenFile })
    await expect(readFile(tokenFile, 'utf8')).rejects.toThrow()
    await expect(readFile(hashFile, 'utf8')).rejects.toThrow()
    await expect(
      localBotSurfaceWriter({ botToken: token }, context({ allow: true }))
    ).rejects.toThrow(/not the current local token of any bot/)
  })

  it('refuses a token forged into the bot’s home, and keeps the real one working', async () => {
    const issue = method('bots.localToken.issue')
    const issued = await issue.handler(
      issue.params!.parse({ botId: BOT.id }),
      context({ allow: true })
    )
    const real = (await readFile(issued.tokenFile, 'utf8')).trim()
    // A writer who can write the bot's home mints whatever token it likes there; it names no bot.
    await mkdir(homeBox.folder, { recursive: true })
    await writeFile(join(homeBox.folder, '.orca-bot-token'), 'forged-token\n', 'utf8')
    await expect(
      localBotSurfaceWriter({ botToken: 'forged-token' }, context({ allow: true }))
    ).rejects.toThrow(/not the current local token of any bot/)
    await expect(
      localBotSurfaceWriter({ botToken: real }, context({ allow: true }))
    ).resolves.toMatchObject({ bot: { id: BOT.id } })
  })

  it('refuses issue on a paired device or with the switch off, writing nothing', async () => {
    const issue = method('bots.localToken.issue')
    await expect(
      issue.handler(
        issue.params!.parse({ botId: BOT.id }),
        context({ allow: true, pairedDeviceId: 'phone-1' })
      )
    ).rejects.toThrow(/paired device/)
    await expect(
      issue.handler(issue.params!.parse({ botId: BOT.id }), context({ allow: false }))
    ).rejects.toThrow(/Allow local sessions to write items as a bot/)
    await expect(readFile(tokenFileOf(BOT.id), 'utf8')).rejects.toThrow()
    await expect(readFile(hashFileOf(BOT.id), 'utf8')).rejects.toThrow()
  })

  it('refuses issue and revoke from a bot chat, a worker, a run or any other session', async () => {
    const issue = method('bots.localToken.issue')
    const revoke = method('bots.localToken.revoke')
    const issued = await issue.handler(
      issue.params!.parse({ botId: BOT.id }),
      context({ allow: true })
    )
    for (const callerSessionId of [HOME, WORKER, OTHER_SESSION]) {
      await expect(
        issue.handler(
          issue.params!.parse({ botId: BOT.id }),
          context({ allow: true, callerSessionId })
        )
      ).rejects.toThrow(/Only your owner issues or revokes/)
      await expect(
        revoke.handler(
          revoke.params!.parse({ botId: BOT.id }),
          context({ allow: true, callerSessionId })
        )
      ).rejects.toThrow(/Only your owner issues or revokes/)
    }
    // Neither caller ended the token.
    expect((await readFile(issued.tokenFile, 'utf8')).trim().length).toBeGreaterThan(20)
  })

  it('revokes with the switch off, and with Bots off, ending the token and removing both files', async () => {
    const issue = method('bots.localToken.issue')
    const revoke = method('bots.localToken.revoke')
    for (const state of [
      { allow: false, botsEnabled: true },
      { allow: true, botsEnabled: false },
      { allow: false, botsEnabled: false }
    ]) {
      const issued = await issue.handler(
        issue.params!.parse({ botId: BOT.id }),
        context({ allow: true })
      )
      const token = (await readFile(issued.tokenFile, 'utf8')).trim()
      await expect(
        revoke.handler(revoke.params!.parse({ botId: BOT.id }), context(state))
      ).resolves.toEqual({ botId: BOT.id, tokenFile: issued.tokenFile })
      await expect(readFile(issued.tokenFile, 'utf8')).rejects.toThrow()
      await expect(readFile(hashFileOf(BOT.id), 'utf8')).rejects.toThrow()
      await expect(
        localBotSurfaceWriter({ botToken: token }, context({ allow: true }))
      ).rejects.toThrow(/not the current local token of any bot/)
    }
  })

  it('never revokes from a paired device, and names a bot that exists here', async () => {
    const issue = method('bots.localToken.issue')
    const revoke = method('bots.localToken.revoke')
    const issued = await issue.handler(
      issue.params!.parse({ botId: BOT.id }),
      context({ allow: true })
    )
    await expect(
      revoke.handler(
        revoke.params!.parse({ botId: BOT.id }),
        context({ allow: true, pairedDeviceId: 'phone-1' })
      )
    ).rejects.toThrow(/paired device/)
    // The file is still there: a paired device removed nothing.
    expect((await readFile(issued.tokenFile, 'utf8')).trim().length).toBeGreaterThan(20)

    await expect(
      revoke.handler(revoke.params!.parse({ botId: 'bot-gone' }), context({ allow: true }))
    ).rejects.toThrow(/bot_not_found/)
    await expect(
      issue.handler(issue.params!.parse({ botId: 'bot-gone' }), context({ allow: true }))
    ).rejects.toThrow(/bot_not_found/)
  })

  it('leaves a bot chat’s tool-relay grant untouched across issue and revoke', async () => {
    const issue = method('bots.localToken.issue')
    const revoke = method('bots.localToken.revoke')
    const grants = await relay()
    const { token: chatToken } = await grants.grant(BOT.id, { bot: 'scout', host: 'hosts' })
    const before = grants.kept.of(chatToken)
    expect(before?.folders.host).toBeDefined()

    await issue.handler(issue.params!.parse({ botId: BOT.id }), context({ allow: true }))
    expect(grants.kept.of(chatToken)?.folders.host).toBeDefined()
    expect(grants.botOf(chatToken)).toBe(BOT.id)

    await revoke.handler(revoke.params!.parse({ botId: BOT.id }), context({ allow: true }))
    expect(grants.kept.of(chatToken)).toMatchObject({ owner: BOT.id })
    expect(grants.kept.of(chatToken)?.folders.host).toBeDefined()
    expect(grants.botOf(chatToken)).toBe(BOT.id)
  })
})
