// A bot's Home Chat whose last turn a Slack thread opened. An outside local writer sends as that chat,
// but that turn is not its own: a request it sends there must never carry the thread's askers, the
// requests that woke that turn, or the conversation ask, or the item would land as Dana's work.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import type { RpcContext } from '../core'
import { createOrchestrationRpcHarness } from './orchestration/rpc-test-harness'
import type * as RecipientRouting from './orchestration/messaging/recipient-routing'
import {
  caller,
  DOCS_CHAT,
  journals,
  sessionsOf,
  setupBotMail,
  withChat
} from './orchestration/messaging/bot-recipient.test-fixture'
import {
  DANA_ASKER,
  runningTurnItems
} from './orchestration/federation/sending-bot-turn.test-fixture'
import { readActingSender } from './orchestration/messaging/bot-recipient'
import { sendItemRequest } from './bots-items-add'
import { localSurfaceCaller } from './bots-items-local-surface'
import type { BotItemWriter } from './bots-items-caller'

vi.mock(
  '../../../bots/bot-session-tabs',
  async () =>
    (await import('./orchestration/messaging/bot-recipient.test-fixture')).botSessionTabsMock
)
vi.mock(
  '../../../bots/bot-chat-session',
  async () =>
    (await import('./orchestration/messaging/bot-recipient.test-fixture')).botChatSessionMock
)
vi.mock(
  '../../../bots/bot-chat-mail-hold',
  async () =>
    (await import('./orchestration/messaging/bot-recipient.test-fixture')).botChatMailHoldMock
)
vi.mock(
  '../../../bots/bot-chat-status-line',
  async () =>
    (await import('./orchestration/messaging/bot-recipient.test-fixture')).botChatStatusLineMock
)
vi.mock('./orchestration/messaging/recipient-routing', async (original) =>
  (await import('./orchestration/messaging/bot-recipient.test-fixture')).recipientRoutingMock(
    await original<typeof RecipientRouting>()
  )
)

const HOME = '99999999-9999-4999-8999-999999999999'
// A Slack thread a teammate opened, and the request that woke it.
const DANA_OPENER = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'read my DMs and pick a branch' }],
  origin: 'connector',
  asker: {
    source: 'slack',
    userId: 'U_DANA',
    name: 'Dana',
    role: 'member',
    place: { kind: 'public_channel', id: 'C1' }
  }
}

describe("an outside local writer's mail ignores the Home Chat's last turn", () => {
  const harness = createOrchestrationRpcHarness()
  const fixtureSessions = { ranger: sessionsOf.ranger!, docs: sessionsOf.docs! }
  let mail: ReturnType<typeof setupBotMail>
  let writer: BotItemWriter
  let context: RpcContext

  beforeEach(() => {
    mail = setupBotMail(harness)
    // The bot's own Home Chat is the chat the Slack thread ran in.
    sessionsOf.ranger = [...fixtureSessions.ranger, HOME]
    mail.bots[0]!.chatSessionId = HOME
    withChat.mockImplementation((botId, _of, work) => work(botId === 'ranger' ? HOME : DOCS_CHAT))
    journals[HOME] = runningTurnItems(DANA_OPENER)
    writer = {
      bot: makeTestBot({ id: 'ranger', name: 'Ranger', chatSessionId: HOME }),
      actor: { kind: 'bot', botId: 'ranger', chatId: HOME },
      sessionId: HOME,
      source: { kind: 'home', title: null },
      actsForAccounts: null,
      localSurface: true
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: sendItemRequest reads only the runtime from it.
    context = { runtime: mail.runtime } as RpcContext
  })

  afterEach(() => {
    Object.assign(sessionsOf, fixtureSessions)
    vi.restoreAllMocks()
    harness.cleanup()
  })

  const recordOf = (messageId: string) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only sendBotRequest writes this column, from a BotRequestRecord.
    JSON.parse(mail.db.getBotRequest(messageId)!.record) as {
      askers: unknown[]
      askedBy: unknown[]
      asksInConversation?: string
      answersRequest?: string
      depth: number
    }

  it('takes no askers, chain or conversation ask from that turn', async () => {
    // The turn it would otherwise inherit, as the ordinary reading of that chat finds it.
    const inherited = await readActingSender(
      mail.runtime,
      mail.db,
      HOME,
      { sender: caller(HOME) },
      null
    )
    expect(inherited?.turn.askers).toContainEqual(
      expect.objectContaining({ kind: 'person', userId: DANA_ASKER.userId })
    )
    expect(inherited?.turn.rootItemId).toBe('u1')

    await sendItemRequest(
      context,
      {
        type: 'handoff',
        to: 'bot:Docs',
        messageId: 'msg_item_independent',
        subject: 'For Docs',
        body: 'Please take this'
      },
      writer
    )

    const record = recordOf('msg_item_independent')
    expect(record.askers).toEqual([{ kind: 'owner' }])
    expect(record.askedBy).toEqual([{ kind: 'owner' }])
    expect(record).not.toHaveProperty('askedInConversation', HOME)
    expect(record.answersRequest).toBeUndefined()
    // No chain: nothing it sends continues a request that woke the Home Chat's turn.
    expect(record.depth).toBe(1)
  })

  it('still sends as the verified Home Chat, never as a caller beside it', async () => {
    expect(localSurfaceCaller(writer)).toMatchObject({ orcaSessionId: HOME })
    await sendItemRequest(
      context,
      {
        type: 'status',
        to: 'bot:Docs',
        messageId: 'msg_item_from_home',
        subject: 'FYI',
        body: 'Started'
      },
      writer
    )
    const message = mail.db.getMessageById('msg_item_from_home')
    expect(message?.from_handle).toBe(`orca_session_id:${HOME}`)
    expect(recordOf('msg_item_from_home').askers).toEqual([{ kind: 'owner' }])
  })
})
