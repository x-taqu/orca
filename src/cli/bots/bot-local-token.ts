// `orca bot local-token issue|revoke`: writes or removes the token file a local session started in a
// bot's home reads. Same-host only; the host also checks the owner's switch before issuing.
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'

const REMOTE_REFUSAL =
  'Run this on the computer that runs Orca. A paired device never issues or revokes a local bot token.'

type LocalTokenResult = { botId: string; tokenFile: string }

function localOnly(client: { isRemote: boolean }): void {
  if (client.isRemote) {
    throw new RuntimeClientError('invalid_argument', REMOTE_REFUSAL)
  }
}

async function run(
  ctx: HandlerContext,
  method: 'bots.localToken.issue' | 'bots.localToken.revoke',
  done: string
): Promise<void> {
  localOnly(ctx.client)
  const bot = await findBot(ctx.client, getRequiredStringFlag(ctx.flags, 'bot'))
  const result = await callBots<LocalTokenResult>(ctx.client, method, { botId: bot.id })
  printResult(result, ctx.json, () => `${done} ${result.result.tokenFile}`)
}

export const BOT_LOCAL_TOKEN_HANDLERS: Record<string, CommandHandler> = {
  'bot local-token issue': (ctx) => run(ctx, 'bots.localToken.issue', 'Wrote the bot token file:'),
  'bot local-token revoke': (ctx) =>
    run(ctx, 'bots.localToken.revoke', 'Revoked the bot token and removed:')
}
