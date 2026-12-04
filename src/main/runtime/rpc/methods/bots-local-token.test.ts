// `bots.localToken.issue|revoke` over the real RPC methods: same-host only, issue asks the owner's
// switch, revoke never does — a token must stay revocable after the switch or Bots itself is off.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { RpcContext } from '../core'
import type * as BotToolRelayModule from '../../../bots/tool-relay/bot-tool-relay'
import { localBotSurfaceWriter } from './bots-items-local-surface'
import { BOT_LOCAL_TOKEN_METHODS } from './bots-local-token'

const HOME = '11111111-1111-4111-8111-111111111111'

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
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mock installed above sets a real BotToolRelay.
const relay = () => relayBox.current as Relay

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
      botItems: { chatSource: () => ({ kind: 'home', title: 'Home Chat' }) }
    },
    ...(options.pairedDeviceId === undefined ? {} : { pairedDeviceId: options.pairedDeviceId })
  } as unknown as RpcContext
}

function method(name: 'bots.localToken.issue' | 'bots.localToken.revoke') {
  const found = BOT_LOCAL_TOKEN_METHODS.find((entry) => entry.name === name)
  if (!found) {
    throw new Error(`missing ${name}`)
  }
  return found
}

describe('bots.localToken', () => {
  let home: string

  beforeEach(async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    home = await mkdtemp(join(tmpdir(), 'orca-bot-home-'))
    homeBox.folder = home
  })

  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('writes a token file whose token writes as the bot, and revoke ends it', async () => {
    const issue = method('bots.localToken.issue')
    const issued = await issue.handler(
      issue.params!.parse({ botId: BOT.id }),
      context({ allow: true })
    )
    const token = (await readFile(issued.tokenFile, 'utf8')).trim()
    expect(issued).toEqual({ botId: BOT.id, tokenFile: join(home, '.orca-bot-token') })
    await expect(
      localBotSurfaceWriter({ botToken: token }, context({ allow: true }))
    ).resolves.toMatchObject({ bot: { id: BOT.id }, sessionId: HOME, localSurface: true })

    const revoke = method('bots.localToken.revoke')
    await expect(
      revoke.handler(revoke.params!.parse({ botId: BOT.id }), context({ allow: true }))
    ).resolves.toEqual({ botId: BOT.id, tokenFile: issued.tokenFile })
    await expect(readFile(issued.tokenFile, 'utf8')).rejects.toThrow()
    await expect(
      localBotSurfaceWriter({ botToken: token }, context({ allow: true }))
    ).rejects.toThrow(/token has ended/)
  })

  it('refuses to issue on a paired device or with the switch off, writing nothing', async () => {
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
    await expect(readFile(join(home, '.orca-bot-token'), 'utf8')).rejects.toThrow()
  })

  it('revokes with the switch off, and with Bots off, ending the token and removing its file', async () => {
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
      await expect(
        localBotSurfaceWriter({ botToken: token }, context({ allow: true }))
      ).rejects.toThrow(/token has ended/)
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
    const { token: chatToken } = await relay().grant(BOT.id, { bot: 'scout', host: 'hosts' })
    const before = relay().kept.of(chatToken)
    expect(before?.folders.host).toBeDefined()

    await issue.handler(issue.params!.parse({ botId: BOT.id }), context({ allow: true }))
    expect(relay().kept.of(chatToken)?.folders.host).toBeDefined()
    expect(relay().botOf(chatToken)).toBe(BOT.id)

    await revoke.handler(revoke.params!.parse({ botId: BOT.id }), context({ allow: true }))
    expect(relay().kept.of(chatToken)).toMatchObject({ owner: BOT.id })
    expect(relay().kept.of(chatToken)?.folders.host).toBeDefined()
    expect(relay().botOf(chatToken)).toBe(BOT.id)
  })
})
