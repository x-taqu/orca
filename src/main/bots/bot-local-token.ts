// A bot's local write token: a random secret this store mints, verifies and ends for one purpose only
// — letting a program started outside the bot's chats write that bot's items as it. Both files it keeps
// live in Orca's own data folder, never in the bot's home: a bot's tools can write its home, so a home
// file could be forged, and a forged one would let its writer mint or revive any token it liked. Only
// the SHA-256 of the issued token decides verification, so the token file itself is a copy, not an
// authority. It is deliberately separate from the tool relay a bot's chats use: issuing or revoking one
// never touches a running chat's grants, folders or host MCP reach.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import {
  BOT_LOCAL_TOKENS_FOLDER,
  botLocalTokenFileName,
  botLocalTokenHashFileName
} from '../../shared/bots/bot-local-token'
import { writeOwnerOnlyFileDurable } from '../filesystem/owner-only-durable-file-write'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'

type TokenBot = Pick<Bot, 'id'>

/** Where a bot's token files live: Orca's data folder, never the bot's home. */
export function botLocalTokensFolder(profilePath = getProfileUserDataPath()): string {
  return join(profilePath, BOT_LOCAL_TOKENS_FOLDER)
}

/** The hash `issue` writes and `botOfLocalToken` reads: the only thing a token is checked against. */
export function botLocalTokenHashFile(
  bot: TokenBot,
  profilePath = getProfileUserDataPath()
): string {
  return join(botLocalTokensFolder(profilePath), botLocalTokenHashFileName(bot.id))
}

/** The copy of the token a local program reads; named by `ORCA_BOT_LOCAL_TOKEN_FILE`. */
export function botLocalTokenFile(bot: TokenBot, profilePath = getProfileUserDataPath()): string {
  return join(botLocalTokensFolder(profilePath), botLocalTokenFileName(bot.id))
}

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

// Why: issue and revoke each write or remove two files, so overlapping them could leave a revoked
// token's files behind (issue starts, revoke finishes, issue then writes). One queue per bot key makes
// every issue and revoke of that key run to completion before the next begins, so the last one wins.
const tokenQueues = new Map<string, Promise<unknown>>()

/** Runs `work` after every earlier issue or revoke of the same bot key has settled, and registers its
 *  own place before starting, so a call made while it runs queues behind it instead of racing it. */
function serializeTokenWork<T>(key: string, work: () => Promise<T>): Promise<T> {
  const earlier = tokenQueues.get(key) ?? Promise.resolve()
  let release = (): void => {}
  const holds = new Promise<void>((resolve) => {
    release = resolve
  })
  const run = () => work()
  const mine = earlier.then(run, run)
  // Registered synchronously, before `run` can start: this is what a nested call reads as its place.
  const tail = earlier.then(
    () => holds,
    () => holds
  )
  tokenQueues.set(key, tail)
  void mine
    .catch(() => undefined)
    .then(() => {
      release()
      if (tokenQueues.get(key) === tail) {
        tokenQueues.delete(key)
      }
    })
  return mine
}

const queueKey = (bot: TokenBot, profilePath: string): string => `${profilePath}\u0000${bot.id}`

/** Same length and bytes, compared in constant time: a token is a secret, not a name. */
function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8')
  const b = Buffer.from(right, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Mints a token for `bot`: its hash is saved outside the bot's home as the only local token the bot
 * accepts, and the token itself is saved beside it for the program that presents it. Any earlier token
 * of the same bot stops working, and nothing else on this host changes.
 *
 * `stillAllowed` is asked once the queue reaches this issue, so an issue queued behind a switch-off
 * revoke writes nothing: it throws instead of resurrecting a token the owner just turned off.
 */
export function issueLocalBotToken(
  bot: TokenBot,
  profilePath = getProfileUserDataPath(),
  stillAllowed?: () => boolean
): Promise<{ token: string; tokenFile: string; hashFile: string }> {
  return serializeTokenWork(queueKey(bot, profilePath), async () => {
    if (stillAllowed && !stillAllowed()) {
      throw new Error('The owner turned this off before the token was written.')
    }
    const token = randomBytes(32).toString('base64url')
    const hashFile = botLocalTokenHashFile(bot, profilePath)
    const tokenFile = botLocalTokenFile(bot, profilePath)
    // Owner-only or nothing: a Windows build that cannot restrict these files must not write them.
    await writeOwnerOnlyFileDurable(hashFile, `${hashOf(token)}\n`, { requireOwnerOnly: true })
    await writeOwnerOnlyFileDurable(tokenFile, `${token}\n`, { requireOwnerOnly: true })
    return { token, tokenFile, hashFile }
  })
}

/**
 * Ends the bot's local write token and removes both of its files. It reads no owner setting and no bots
 * switch: a token stays revocable after the switch that allowed it is turned back off.
 */
export function revokeLocalBotToken(
  bot: TokenBot,
  profilePath = getProfileUserDataPath()
): Promise<{ tokenFile: string; hashFile: string }> {
  return serializeTokenWork(queueKey(bot, profilePath), async () => {
    const hashFile = botLocalTokenHashFile(bot, profilePath)
    const tokenFile = botLocalTokenFile(bot, profilePath)
    await Promise.all([rm(hashFile, { force: true }), rm(tokenFile, { force: true })])
    return { tokenFile, hashFile }
  })
}

/** Its token files go with it, so a recreated bot never inherits the deleted one's token. */
export function revokeDeletedBotLocalToken(botId: string): void {
  void revokeLocalBotToken({ id: botId }).catch((error: unknown) =>
    console.warn('[bots] could not remove a deleted bot’s local token', error)
  )
}

/**
 * The bot a token names, among `bots`: the one whose saved hash is this token's. Null for a token no bot
 * on this host holds — never minted here, already revoked, or ended with its hash file. Nothing in any
 * bot's home is read, so a token written there names no bot.
 */
export async function botOfLocalToken<B extends TokenBot>(
  bots: readonly B[],
  token: string,
  profilePath = getProfileUserDataPath()
): Promise<B | null> {
  const hash = hashOf(token)
  for (const bot of bots) {
    const filed = await readFile(botLocalTokenHashFile(bot, profilePath), 'utf8').catch(() => null)
    const saved = filed?.trim()
    if (saved && sameSecret(saved, hash)) {
      return bot
    }
  }
  return null
}
