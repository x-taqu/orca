// A bot's local write token: a random secret this store mints, verifies and ends for one purpose only
// — letting a program started in the bot's home write that bot's items. It is deliberately separate
// from the tool relay a bot's chats use: issuing or revoking one never touches a running chat's
// grants, folders or host MCP reach. The ACL-protected file in the bot's home is the only authority,
// so a deleted or replaced file is honoured at once, by this run and by the next.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { BOT_LOCAL_TOKEN_FILE_NAME } from '../../shared/bots/bot-local-token'
import { writeOwnerOnlyFileDurable } from '../filesystem/owner-only-durable-file-write'
import { botHomeFolder } from './bot-home'

type TokenBot = Pick<Bot, 'id' | 'folder'>

/** The file `orca bot local-token issue` writes in a bot's home. */
export function botLocalTokenFile(bot: TokenBot, botHome = botHomeFolder(bot)): string {
  return join(botHome, BOT_LOCAL_TOKEN_FILE_NAME)
}

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

/** Same length and bytes, compared in constant time: a token is a secret, not a name. */
function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8')
  const b = Buffer.from(right, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/** The token a file holds, trimmed; null when it is missing or unreadable. */
async function readTokenFile(path: string): Promise<string | null> {
  return (await readFile(path, 'utf8').catch(() => null))?.trim() || null
}

/**
 * Mints a token for `bot` and saves it in the bot's home as the only local write token it accepts.
 * Any earlier token of the same bot stops working, and nothing else on this host changes.
 */
export async function issueLocalBotToken(
  bot: TokenBot,
  botHome = botHomeFolder(bot)
): Promise<{ token: string; tokenFile: string }> {
  const token = randomBytes(32).toString('base64url')
  const tokenFile = botLocalTokenFile(bot, botHome)
  await writeOwnerOnlyFileDurable(tokenFile, `${token}\n`)
  return { token, tokenFile }
}

/**
 * Ends the bot's local write token and removes its file. It reads no owner setting and no bots
 * switch: a token stays revocable after the switch that allowed it is turned back off.
 */
export async function revokeLocalBotToken(
  bot: TokenBot,
  botHome = botHomeFolder(bot)
): Promise<string> {
  const tokenFile = botLocalTokenFile(bot, botHome)
  await rm(tokenFile, { force: true })
  return tokenFile
}

/**
 * The bot a token names, among `bots`: the one whose token file holds this same secret. Null for a
 * token no bot on this host holds — never minted here, already revoked, or deleted with its file.
 */
export async function botOfLocalToken<B extends TokenBot>(
  bots: readonly B[],
  token: string,
  botHomeOf: (bot: TokenBot) => string = (bot) => botHomeFolder(bot)
): Promise<B | null> {
  const hash = hashOf(token)
  for (const bot of bots) {
    const filed = await readTokenFile(botLocalTokenFile(bot, botHomeOf(bot)))
    if (filed !== null && sameSecret(hashOf(filed), hash)) {
      return bot
    }
  }
  return null
}
