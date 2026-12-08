// A local session outside a bot's chats writes as the bot only with the owner's switch on, a local
// call, and the bot's own local write token. The write always belongs to the bot's Home Chat, so a
// session id the caller names never makes another chat its author, and the token store is separate
// from the tool relay a bot's chats use.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { RpcContext } from '../core'
import type * as BotToolRelayModule from '../../../bots/tool-relay/bot-tool-relay'
import type * as ProfilePathsModule from '../../../orca-profiles/profile-storage-paths'
import { issueLocalBotToken, revokeLocalBotToken } from '../../../bots/bot-local-token'
import { localBotSurfaceWriter, localSurfaceCaller } from './bots-items-local-surface'
import { writerOf } from './bots-items-write-support'
import { BotItemsStore } from '../../../bots/bot-items-store'
import { BOT_ITEMS_WRITE_METHODS } from './bots-items-write-methods'

const HOME = '11111111-1111-4111-8111-111111111111'
const OTHER_CHAT = '22222222-2222-4222-8222-222222222222'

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

// Each bot's home is its own folder under the test's root, as on a real host.
const homeBox = vi.hoisted(() => ({ folder: '' }))
vi.mock('../../../bots/bot-home', () => ({
  // The memory policy's AGENTS.md text is not what these writes read; it must only exist.
  BOT_SHELL_QUOTING: '',
  botHomeFolder: (bot: { folder: string }) => `${homeBox.folder}/${bot.folder}`
}))

// The token files live in Orca's profile data, never a bot's home.
const profileBox = vi.hoisted(() => ({ directory: '' }))
vi.mock('../../../orca-profiles/profile-storage-paths', async (actual) => ({
  ...(await actual<typeof ProfilePathsModule>()),
  getProfileUserDataPath: () => profileBox.directory
}))

type Relay = BotToolRelayModule.BotToolRelay
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mock installed above sets a real BotToolRelay.
const relay = () => relayBox.current as Relay

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the writers read only these bot fields.
const BOT = {
  id: 'bot-1',
  name: 'Scout',
  folder: 'scout',
  folderWorkspaceId: 'workspace-1',
  chatSessionId: HOME,
  paused: false,
  notifications: { needsPermission: false }
} as Bot
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the writers read only these bot fields.
const OTHER_BOT = {
  id: 'bot-2',
  name: 'Ranger',
  folder: 'ranger',
  folderWorkspaceId: 'workspace-2',
  chatSessionId: OTHER_CHAT,
  paused: false,
  notifications: { needsPermission: false }
} as Bot

function context(options: {
  allow: boolean
  pairedDeviceId?: string
  callerSessionId?: string
  lookAroundBotId?: string
  bots?: Bot[]
}): RpcContext {
  const settings = { allowLocalBotSurfaceWrites: options.allow }
  const bots = {
    enabled: () => true,
    assertEnabled: () => {},
    list: () => options.bots ?? [BOT]
  }
  const lookAround = {
    botOfLook: (id: string) =>
      options.lookAroundBotId !== undefined && id === options.callerSessionId
        ? options.lookAroundBotId
        : null,
    botOfTidyUp: () => null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: writerOf reads only these runtime fields.
  return {
    runtime: {
      bots,
      lookAround,
      requireStore: () => ({ getSettings: () => settings }),
      botItems: { chatSource: () => ({ kind: 'home', title: 'Home Chat' }) }
    },
    ...(options.callerSessionId === undefined
      ? {}
      : {
          orchestrationCaller: {
            orcaSessionId: options.callerSessionId,
            sessionId: options.callerSessionId,
            workspaceId: 'workspace-1'
          }
        }),
    ...(options.pairedDeviceId === undefined ? {} : { pairedDeviceId: options.pairedDeviceId })
  } as unknown as RpcContext
}

async function tokenFor(bot: Pick<Bot, 'id' | 'folder'>): Promise<string> {
  const { token } = await issueLocalBotToken(bot)
  return token
}

describe('local bot surface writes', () => {
  let token: string
  let profile: string

  beforeEach(async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    profile = await mkdtemp(join(tmpdir(), 'orca-profile-'))
    profileBox.directory = profile
    homeBox.folder = join(profile, 'bots-home')
    token = await tokenFor(BOT)
  })

  afterEach(async () => {
    await rm(profile, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('is refused while the setting is off, even with a valid token', async () => {
    await expect(
      localBotSurfaceWriter({ botToken: token }, context({ allow: false }))
    ).rejects.toThrow(/Allow local sessions to write items as a bot/)
  })

  it('is refused from a paired device, whatever the setting', async () => {
    await expect(
      localBotSurfaceWriter(
        { botToken: token },
        context({ allow: true, pairedDeviceId: 'phone-1' })
      )
    ).rejects.toThrow(/paired device/)
  })

  it('is refused for a token this host never issued', async () => {
    await expect(
      localBotSurfaceWriter({ botToken: 'guessed-token' }, context({ allow: true }))
    ).rejects.toThrow(/not the current local token of any bot/)
  })

  it('is refused for a token forged into the bot’s home', async () => {
    // The bot's own tools can write its home, so a token file there names no bot.
    const homeTokenFile = join(homeBox.folder, BOT.folder, '.orca-bot-token')
    await mkdir(dirname(homeTokenFile), { recursive: true })
    await writeFile(homeTokenFile, 'forged-token\n', 'utf8')
    await expect(
      localBotSurfaceWriter({ botToken: 'forged-token' }, context({ allow: true }))
    ).rejects.toThrow(/not the current local token of any bot/)
    await expect(
      localBotSurfaceWriter({ botToken: token }, context({ allow: true }))
    ).resolves.toMatchObject({ bot: { id: BOT.id } })
  })

  it('is refused with no token at all, as before', async () => {
    await expect(localBotSurfaceWriter({}, context({ allow: true }))).resolves.toBeNull()
    await expect(writerOf({}, context({ allow: true }))).rejects.toThrow(/Only a bot writes items/)
  })

  it('writes as the bot, in its Home Chat, when every condition holds', async () => {
    const writer = await localBotSurfaceWriter({ botToken: token }, context({ allow: true }))
    expect(writer).toMatchObject({
      bot: { id: BOT.id },
      actor: { kind: 'bot', botId: BOT.id, chatId: HOME },
      sessionId: HOME,
      localSurface: true
    })
  })

  it('a token names its own bot, never another bot on the host', async () => {
    const otherToken = await tokenFor(OTHER_BOT)
    const options = { allow: true, bots: [BOT, OTHER_BOT] }
    await expect(
      localBotSurfaceWriter({ botToken: token }, context(options))
    ).resolves.toMatchObject({ bot: { id: BOT.id }, sessionId: HOME })
    await expect(
      localBotSurfaceWriter({ botToken: otherToken }, context(options))
    ).resolves.toMatchObject({ bot: { id: OTHER_BOT.id }, sessionId: OTHER_CHAT })
  })

  it('reaches the same writer through writerOf for a call with no bot chat', async () => {
    await expect(writerOf({ botToken: token }, context({ allow: true }))).resolves.toMatchObject({
      localSurface: true,
      bot: { id: BOT.id },
      sessionId: HOME
    })
  })

  it('ignores a session id the caller names, so a same-bot worker cannot author the write', async () => {
    const options = { allow: true, callerSessionId: OTHER_CHAT }
    await expect(
      writerOf({ botToken: token, callerSessionId: OTHER_CHAT }, context(options))
    ).resolves.toMatchObject({ localSurface: true, sessionId: HOME, actor: { chatId: HOME } })
  })

  it('refuses a claimed session the host did not verify, token or not', async () => {
    const options = { allow: true, callerSessionId: OTHER_CHAT }
    // The caller really is OTHER_CHAT; naming a different chat is the spoof this refuses.
    await expect(
      writerOf(
        { botToken: token, callerSessionId: '33333333-3333-4333-8333-333333333333' },
        context(options)
      )
    ).rejects.toThrow(/Only a bot writes items/)
  })

  it('never lets a Look around run write, even with the token', async () => {
    const options = {
      allow: true,
      callerSessionId: OTHER_CHAT,
      lookAroundBotId: BOT.id
    } as const
    await expect(
      writerOf({ botToken: token, callerSessionId: OTHER_CHAT }, context(options))
    ).rejects.toThrow(/Look around and Tidy-up runs read items/)
  })

  it('sends mail through the Home Chat only for a local writer', async () => {
    const writer = (await localBotSurfaceWriter({ botToken: token }, context({ allow: true })))!
    expect(localSurfaceCaller(writer)).toMatchObject({
      orcaSessionId: HOME,
      address: `orca_session_id:${HOME}`,
      workspaceId: BOT.folderWorkspaceId
    })
    expect(localSurfaceCaller(undefined)).toBeNull()
    expect(localSurfaceCaller({ bot: BOT, sessionId: HOME, localSurface: undefined })).toBeNull()
  })

  it('issues and revokes both token files outside the bot’s home', async () => {
    const { token: issued, tokenFile } = await issueLocalBotToken(BOT)
    expect((await readFile(tokenFile, 'utf8')).trim()).toBe(issued)
    expect(tokenFile.startsWith(profileBox.directory)).toBe(true)
    // The issued token writes as the bot.
    await expect(
      localBotSurfaceWriter({ botToken: issued }, context({ allow: true }))
    ).resolves.toMatchObject({ bot: { id: BOT.id }, sessionId: HOME })

    await revokeLocalBotToken(BOT)
    await expect(readFile(tokenFile, 'utf8')).rejects.toThrow()
    // A revoked token writes nothing.
    await expect(
      localBotSurfaceWriter({ botToken: issued }, context({ allow: true }))
    ).rejects.toThrow(/not the current local token of any bot/)
  })

  it('leaves a running chat’s tool-relay grant untouched when it issues or revokes', async () => {
    const { token: chatToken } = await relay().grant(BOT.id, { bot: 'scout', host: 'host-list' })
    const chatGrant = () => relay().kept.of(chatToken)
    expect(chatGrant()?.folders).toMatchObject({ bot: expect.any(String) })
    expect(chatGrant()?.folders.host).toBeDefined()

    await issueLocalBotToken(BOT)
    expect(chatGrant()).toMatchObject({ owner: BOT.id })
    expect(chatGrant()?.folders.host).toBeDefined()

    await revokeLocalBotToken(BOT)
    expect(chatGrant()?.folders.host).toBeDefined()
    expect(relay().botOf(chatToken)).toBe(BOT.id)
  })

  it('writes a real item through bots.items.add for a local writer', async () => {
    const store = BotItemsStore.open(':memory:')
    const writer = (await localBotSurfaceWriter({ botToken: token }, context({ allow: true })))!
    const view = (record: { status: string }) => ({ ...record, links: [] })
    const runtime = {
      bots: { enabled: () => true, assertEnabled: () => {}, list: () => [BOT] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      requireStore: () => ({ getSettings: () => ({ allowLocalBotSurfaceWrites: true }) }),
      botItems: {
        store: () => store,
        numbers: { saw: () => {} },
        changed: () => {},
        chatSource: () => ({ kind: 'home', title: 'Home Chat' }),
        views: async (records: { status: string }[]) => records.map(view),
        sendOwedMail: async () => {}
      }
    }
    const add = BOT_ITEMS_WRITE_METHODS.find((method) => method.name === 'bots.items.add')!
    try {
      const result = await add.handler(
        add.params!.parse({ title: 'Write from a voice session', botToken: token }),
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: add reads only these runtime fields.
        { runtime } as unknown as RpcContext
      )
      expect(result).toMatchObject({ item: { title: 'Write from a voice session' } })
      const item = await store.byNumber(1)
      expect(item).toMatchObject({
        ownerBotId: BOT.id,
        chatId: HOME,
        title: 'Write from a voice session'
      })
      expect(writer.bot.id).toBe(BOT.id)
    } finally {
      store.dispose()
    }
  })
})
