// A local process outside a bot's chats (for example a voice session started in its home) may write
// that bot's items as the bot, but only when the owner turned it on, the call is local, and the caller
// presents the bot's local write token. Nothing here changes itemsWriter: a bot chat still writes as
// before, and the token store is separate from the one a bot's chats use, so neither disturbs the other.
import {
  formatOrcaSessionAddress,
  isOrcaSessionId
} from '../../../../shared/agent-session/identity/orca-session-address'
import type { OrchestrationSessionCaller } from '../../orchestration/addressing/orchestration-caller-identity'
import { BOT_TOKEN_ENDED } from '../../../bots/bot-of-caller'
import { botOfLocalToken } from '../../../bots/bot-local-token'
import { BotItemError } from '../../../bots/bot-item-error'
import type { RpcContext } from '../core'
import { createCanonicalOrcaSessionResolver } from '../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import type { BotItemWriter } from './bots-items-caller'

const SETTING_OFF =
  'Local sessions cannot write bot items on this computer. Turn on Settings › Bots › Allow local sessions to write items as a bot.'
const PAIRED_DEVICE =
  'Only this computer writes bot items from a local session; a paired device never does.'
const NO_CHAT = 'This bot has no chat to own an item in yet. Open its Home Chat, then try again.'

type LocalSurfaceParams = { callerSessionId?: string; botToken?: string }

/** Leaves a trail for every write this path allows, so a later audit can tell it from a bot chat's. */
export function auditLocalSurfaceWrite(writer: BotItemWriter, itemNumber: number): void {
  if (!writer.localSurface) {
    return
  }
  console.info(
    `[bots] local surface write: bot=${writer.bot.id} item=${itemNumber} at ${new Date().toISOString()}`
  )
}

/** Whether the owner turned local surface writes on for this computer; read when used. */
function localSurfaceWritesAllowed(context: Pick<RpcContext, 'runtime'>): boolean {
  return context.runtime.requireStore().getSettings().allowLocalBotSurfaceWrites === true
}

/**
 * The writing bot and chat for a caller outside the bot's chats: its local write token is verified
 * against the file the bot's home holds, and the write always belongs to the bot's Home Chat. A
 * session id the caller names is ignored, so a worker or background run cannot make its own chat the
 * author. Null when the caller presented no token, so the ordinary refusal still answers.
 */
export async function localBotSurfaceWriter(
  params: LocalSurfaceParams,
  context: Pick<RpcContext, 'runtime' | 'pairedDeviceId'>
): Promise<BotItemWriter | null> {
  const token = params.botToken?.trim()
  if (!token) {
    return null
  }
  if (context.pairedDeviceId !== undefined) {
    throw new BotItemError('invalid_argument', PAIRED_DEVICE)
  }
  if (!localSurfaceWritesAllowed(context)) {
    throw new BotItemError('invalid_argument', SETTING_OFF)
  }
  const { runtime } = context
  if (!runtime.bots.enabled()) {
    throw new BotItemError(
      'invalid_argument',
      'Bots are off on this computer, so nothing was written.'
    )
  }
  const bot = await botOfLocalToken(runtime.bots.list(), token)
  if (!bot) {
    // A token this host never issued, or one already revoked: both write nothing.
    throw new BotItemError('invalid_argument', BOT_TOKEN_ENDED)
  }
  const sessionId = bot.chatSessionId
  if (!sessionId) {
    throw new BotItemError('invalid_argument', NO_CHAT)
  }
  const store = readAgentSessionRecordStore()
  const rootOf = createCanonicalOrcaSessionResolver(store)
  const root = (id: string) => (isOrcaSessionId(id) ? rootOf(id) : id)
  const chatId = root(sessionId)
  return {
    bot,
    actor: { kind: 'bot', botId: bot.id, chatId },
    sessionId,
    localSurface: true,
    get source() {
      return runtime.botItems.chatSource(bot, chatId, root, null)
    }
  }
}

/** The Home Chat a local writer's mail goes through: safe because the token verified the bot and the
 *  chat is the bot's own, never one the caller named. */
export function localSurfaceCaller(
  writer: Pick<BotItemWriter, 'bot' | 'sessionId' | 'localSurface'> | undefined
): OrchestrationSessionCaller | null {
  if (!writer?.localSurface || !writer.sessionId) {
    return null
  }
  const sessionId = writer.sessionId
  if (!isOrcaSessionId(sessionId)) {
    return null
  }
  return {
    address: formatOrcaSessionAddress(sessionId),
    terminalHandle: null,
    paneKey: null,
    orcaSessionId: sessionId,
    sessionId,
    workspaceId: writer.bot.folderWorkspaceId
  }
}
