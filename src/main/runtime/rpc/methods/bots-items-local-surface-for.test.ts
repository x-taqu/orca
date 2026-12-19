// An outside local writer's `--for` and maker-comment mail: it has no chat of its own, so the mail
// goes from the bot's Home Chat through the ordinary bot-request path, and the item lands where the
// mail landed. An orchestration caller beside it never becomes the sender, and neither does a session
// id the caller names.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { RpcContext } from '../core'
import type * as BotToolRelayModule from '../../../bots/tool-relay/bot-tool-relay'
import type * as ProfilePathsModule from '../../../orca-profiles/profile-storage-paths'
import { BotItemsStore } from '../../../bots/bot-items-store'
import { issueLocalBotToken } from '../../../bots/bot-local-token'
import { BOT_ITEMS_WRITE_METHODS } from './bots-items-write-methods'

const HOME = '11111111-1111-4111-8111-111111111111'
const OTHER_HOME = '22222222-2222-4222-8222-222222222222'
const LANDED = '33333333-3333-4333-8333-333333333333'
const OUTSIDE_SESSION = '44444444-4444-4444-8444-444444444444'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mock fills this before any test reads it.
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
vi.mock('../../../bots/bot-home', () => ({
  // The memory policy's AGENTS.md text is not what these writes read; it must only exist.
  BOT_SHELL_QUOTING: '',
  botHomeFolder: () => homeBox.folder
}))

const sent = vi.hoisted(() => ({
  mails: new Array<{
    from: string
    to: string
    type: string
    body: string
    independentTurn?: true
  }>(),
  nudges: 0
}))
vi.mock('./bots-chats', () => ({
  botChatTakingMail: async () => ({ title: null, sessionId: LANDED })
}))
vi.mock('./orchestration/messaging/bot-request-send', () => ({
  sendToBot: async (
    _context: unknown,
    mail: {
      from: string
      to: string
      params: { type: string; body: string }
      independentTurn?: true
    }
  ) => {
    sent.mails.push({
      from: mail.from,
      to: mail.to,
      type: mail.params.type,
      body: mail.params.body,
      ...(mail.independentTurn ? { independentTurn: true as const } : {})
    })
    return {
      receipt: { message: { id: 'msg_1', to_handle: `orca_session_id:${LANDED}` } },
      nudge: () => {
        sent.nudges += 1
      }
    }
  }
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these bot fields.
const BOT = {
  id: 'bot-1',
  name: 'Scout',
  folder: 'scout',
  folderWorkspaceId: 'workspace-1',
  chatSessionId: HOME,
  paused: false,
  notifications: { needsPermission: false }
} as Bot
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these bot fields.
const OTHER = {
  id: 'bot-2',
  name: 'Ranger',
  folder: 'ranger',
  folderWorkspaceId: 'workspace-2',
  chatSessionId: OTHER_HOME,
  paused: false,
  notifications: { needsPermission: false }
} as Bot

const homes: string[] = []
const profileBox = vi.hoisted(() => ({ directory: '' }))
vi.mock('../../../orca-profiles/profile-storage-paths', async (actual) => ({
  ...(await actual<typeof ProfilePathsModule>()),
  getProfileUserDataPath: () => profileBox.directory
}))

async function setup(options: { outsideCaller?: boolean } = {}) {
  const store = BotItemsStore.open(':memory:')
  const home = await mkdtemp(join(tmpdir(), 'orca-bot-home-'))
  homes.push(home)
  homeBox.folder = home
  profileBox.directory = join(home, 'profile')
  const { token } = await issueLocalBotToken(BOT)
  const view = (record: { status: string }) => ({ ...record, links: [] })
  const runtime = {
    bots: { enabled: () => true, assertEnabled: () => {}, list: () => [BOT, OTHER] },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    requireStore: () => ({ getSettings: () => ({ allowLocalBotSurfaceWrites: true }) }),
    getOrchestrationDb: () => ({
      getMessageById: () => ({ to_handle: `orca_session_id:${LANDED}` }),
      listBotConversationActsFor: () => new Map()
    }),
    getExistingOrchestrationDb: () => ({
      getMessageById: () => ({ to_handle: `orca_session_id:${LANDED}` }),
      listBotConversationActsFor: () => new Map()
    }),
    botItems: {
      store: () => store,
      numbers: { saw: () => {} },
      changed: () => {},
      chatSource: () => ({ kind: 'home', title: null }),
      chatRootOf: (id: string) => id,
      chatTitleOf: () => null,
      views: async (records: { status: string }[]) => records.map(view),
      sendOwedMail: async () => {}
    }
  }
  // A real Orca session that is no bot chat: an owner's own chat, a voice session's, or a worker's.
  const orchestrationCaller = options.outsideCaller
    ? {
        orcaSessionId: OUTSIDE_SESSION,
        sessionId: OUTSIDE_SESSION,
        workspaceId: 'owner-workspace',
        terminalHandle: null,
        paneKey: null
      }
    : undefined
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these runtime fields.
  const context = {
    runtime,
    ...(orchestrationCaller ? { orchestrationCaller } : {})
  } as unknown as RpcContext
  return { store, token, context }
}

/** One write declaration, typed by its name so each handler takes that method's own params. */
function method<Name extends (typeof BOT_ITEMS_WRITE_METHODS)[number]['name']>(name: Name) {
  const found = BOT_ITEMS_WRITE_METHODS.find((entry) => entry.name === name)
  if (!found) {
    throw new Error(`missing ${name}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: find narrowed the entry to this name.
  return found as Extract<(typeof BOT_ITEMS_WRITE_METHODS)[number], { name: Name }>
}

afterEach(async () => {
  for (const home of homes.splice(0)) {
    await rm(home, { recursive: true, force: true })
  }
})

describe.each([
  { label: 'with no orchestration caller', outsideCaller: false },
  { label: 'beside a non-bot orchestration caller', outsideCaller: true }
])('a local writer makes items for another bot $label', ({ outsideCaller }) => {
  it('sends --for mail from the bot Home Chat and lands the item where the mail did', async () => {
    const { store, token, context } = await setup({ outsideCaller })
    sent.mails.length = 0
    sent.nudges = 0
    const add = method('bots.items.add')
    try {
      const result = await add.handler(
        add.params!.parse({ title: 'For Ranger', forBot: 'bot:ranger', botToken: token }),
        context
      )
      expect(sent.mails).toEqual([
        {
          from: `orca_session_id:${HOME}`,
          to: 'bot:Ranger',
          type: 'handoff',
          body: expect.stringContaining('For Ranger'),
          // Its own turn: the Home Chat's last one is never inherited as its sender.
          independentTurn: true
        }
      ])
      expect(sent.nudges).toBe(1)
      const item = await store.byNumber(1)
      expect(item).toMatchObject({
        ownerBotId: OTHER.id,
        chatId: LANDED,
        madeBy: { botId: BOT.id, chatId: HOME }
      })
      expect(result).toMatchObject({ item: { title: 'For Ranger' } })
    } finally {
      store.dispose()
    }
  })

  it('mails a maker comment from the Home Chat, never from the item chat it is about', async () => {
    const { store, token, context } = await setup({ outsideCaller })
    sent.mails.length = 0
    try {
      const add = method('bots.items.add')
      await add.handler(
        add.params!.parse({ title: 'For Ranger', forBot: 'bot:ranger', botToken: token }),
        context
      )
      const comment = method('bots.items.comment')
      await comment.handler(
        comment.params!.parse({ item: '1', text: 'Started on it', botToken: token }),
        context
      )
      expect(sent.mails).toHaveLength(2)
      expect(sent.mails[1]).toMatchObject({
        from: `orca_session_id:${HOME}`,
        to: `orca_session_id:${LANDED}`,
        type: 'status'
      })
      const commented = store
        .events((await store.byNumber(1))!.uid, 0, 200)
        .findLast((event) => event.kind === 'commented')
      expect(commented).toMatchObject({
        kind: 'commented',
        data: { text: 'Started on it' },
        actor: { kind: 'bot', botId: BOT.id, chatId: HOME }
      })
    } finally {
      store.dispose()
    }
  })
})
