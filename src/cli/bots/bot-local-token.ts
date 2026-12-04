// `orca bot local-token issue|revoke`: writes or removes the token file a local program presents. Both
// files live in Orca's data folder, never in the bot's home. Same-host, owner-only; the host also checks
// the owner's switch before issuing.
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { ORCA_BOT_LOCAL_TOKEN_FILE_ENV } from '../../shared/bots/bot-local-token'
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
  done: (result: LocalTokenResult) => string
): Promise<void> {
  localOnly(ctx.client)
  const bot = await findBot(ctx.client, getRequiredStringFlag(ctx.flags, 'bot'))
  const result = await callBots<LocalTokenResult>(ctx.client, method, { botId: bot.id })
  printResult(result, ctx.json, () => done(result.result))
}

export const BOT_LOCAL_TOKEN_HANDLERS: Record<string, CommandHandler> = {
  'bot local-token issue': (ctx) =>
    run(ctx, 'bots.localToken.issue', (result) =>
      [
        `Wrote the bot token file: ${result.tokenFile}`,
        `Point a local program at it with ${ORCA_BOT_LOCAL_TOKEN_FILE_ENV}=${result.tokenFile}`
      ].join('\n')
    ),
  'bot local-token revoke': (ctx) =>
    run(
      ctx,
      'bots.localToken.revoke',
      (result) => `Revoked the bot token and removed: ${result.tokenFile}`
    )
}
