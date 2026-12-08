// `orca bot local-token issue|revoke`: same-host commands. Issue asks the owner's switch, because it
// hands out a way to write; revoke never does, so a token can always be ended — even after the switch
// or Bots itself was turned off. Only the owner's own local CLI may run either: a bot's chat, its Look
// around or Tidy-up run, its worker, or a paired device must never mint or end a bot's token.
import type { Bot } from '../../../../shared/bot-types'
import {
  BotLocalToken,
  type BotLocalTokenParams
} from '../../../../shared/rpc-contract/bots-params'
import { issueLocalBotToken, revokeLocalBotToken } from '../../../bots/bot-local-token'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

const LOCAL_ONLY =
  'Run this on the computer that runs Orca. A paired device never issues or revokes a local bot token.'
const OWNER_ONLY =
  "Only your owner issues or revokes a bot's local token, from Orca on this computer. A bot, its chats, its runs and its workers never do."
const SETTING_OFF = 'Turn on Settings › Bots › Allow local sessions to write items as a bot first.'

/** What issue and revoke answer with: the bot, and the file where its token was written or removed. */
export type BotLocalTokenReply = { botId: string; tokenFile: string }

/** The bot this call names; the host itself decides, so no bot or paired device ever reaches one. */
function namedBot(params: BotLocalTokenParams, context: RpcContext): Bot {
  refuseNonOwner(context)
  const bot = context.runtime.bots.list().find((entry) => entry.id === params.botId)
  if (!bot) {
    throw new InvalidArgumentError('bot_not_found')
  }
  return bot
}

/** The owner's own local CLI only: no session caller, no bot run and no paired device. */
function refuseNonOwner(context: Pick<RpcContext, 'pairedDeviceId' | 'orchestrationCaller'>): void {
  if (context.pairedDeviceId !== undefined) {
    throw new InvalidArgumentError(LOCAL_ONLY)
  }
  if (sessionCallerOf(context.orchestrationCaller)) {
    throw new InvalidArgumentError(OWNER_ONLY)
  }
}

const ISSUE = defineMethod({
  name: 'bots.localToken.issue',
  permission: 'workspace',
  share: 'not-shared',
  params: BotLocalToken,
  handler: async (params, context): Promise<BotLocalTokenReply> => {
    refuseNonOwner(context)
    context.runtime.bots.assertEnabled()
    const switchOn = () =>
      context.runtime.requireStore().getSettings().allowLocalBotSurfaceWrites === true
    if (!switchOn()) {
      throw new InvalidArgumentError(SETTING_OFF)
    }
    const bot = namedBot(params, context)
    // Asked again once the token queue reaches this issue: an issue queued behind a switch-off revoke
    // writes nothing, so the token the owner turned off never comes back.
    const { tokenFile } = await issueLocalBotToken(bot, undefined, switchOn).catch((error) => {
      if (switchOn()) {
        throw error
      }
      throw new InvalidArgumentError(SETTING_OFF)
    })
    console.info(`[bots] local token issued: bot=${bot.id} at ${new Date().toISOString()}`)
    return { botId: bot.id, tokenFile }
  }
})

const REVOKE = defineMethod({
  name: 'bots.localToken.revoke',
  permission: 'workspace',
  share: 'not-shared',
  params: BotLocalToken,
  handler: async (params, context): Promise<BotLocalTokenReply> => {
    // No switch and no bots-enabled check: a revoke must work however the owner left them.
    const bot = namedBot(params, context)
    const { tokenFile } = await revokeLocalBotToken(bot)
    console.info(`[bots] local token revoked: bot=${bot.id} at ${new Date().toISOString()}`)
    return { botId: bot.id, tokenFile }
  }
})

export const BOT_LOCAL_TOKEN_METHODS = [ISSUE, REVOKE]
