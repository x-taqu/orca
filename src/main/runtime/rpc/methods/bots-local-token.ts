// `orca bot local-token issue|revoke`: same-host commands. Issue asks the owner's switch, because it
// hands out a way to write; revoke never does, so a token can always be ended — even after the switch
// or Bots itself was turned off.
import type { Bot } from '../../../../shared/bot-types'
import {
  BotLocalToken,
  type BotLocalTokenParams
} from '../../../../shared/rpc-contract/bots-params'
import { issueLocalBotToken, revokeLocalBotToken } from '../../../bots/bot-local-token'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

const LOCAL_ONLY =
  'Run this on the computer that runs Orca. A paired device never issues or revokes a local bot token.'
const SETTING_OFF = 'Turn on Settings › Bots › Allow local sessions to write items as a bot first.'

/** The bot this call names; the host itself decides, so a paired device never reaches one. */
function namedBot(params: BotLocalTokenParams, context: RpcContext): Bot {
  if (context.pairedDeviceId !== undefined) {
    throw new InvalidArgumentError(LOCAL_ONLY)
  }
  const bot = context.runtime.bots.list().find((entry) => entry.id === params.botId)
  if (!bot) {
    throw new InvalidArgumentError('bot_not_found')
  }
  return bot
}

const ISSUE = defineMethod({
  name: 'bots.localToken.issue',
  permission: 'workspace',
  params: BotLocalToken,
  handler: async (params, context) => {
    if (context.pairedDeviceId !== undefined) {
      throw new InvalidArgumentError(LOCAL_ONLY)
    }
    context.runtime.bots.assertEnabled()
    if (context.runtime.requireStore().getSettings().allowLocalBotSurfaceWrites !== true) {
      throw new InvalidArgumentError(SETTING_OFF)
    }
    const bot = namedBot(params, context)
    const { tokenFile } = await issueLocalBotToken(bot)
    console.info(`[bots] local token issued: bot=${bot.id} at ${new Date().toISOString()}`)
    return { botId: bot.id, tokenFile }
  }
})

const REVOKE = defineMethod({
  name: 'bots.localToken.revoke',
  permission: 'workspace',
  params: BotLocalToken,
  handler: async (params, context) => {
    // No switch and no bots-enabled check: a revoke must work however the owner left them.
    const bot = namedBot(params, context)
    const tokenFile = await revokeLocalBotToken(bot)
    console.info(`[bots] local token revoked: bot=${bot.id} at ${new Date().toISOString()}`)
    return { botId: bot.id, tokenFile }
  }
})

export const BOT_LOCAL_TOKEN_METHODS = [ISSUE, REVOKE]
