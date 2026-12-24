// The bot home and agent each structured session launched with: a turn end hands them to a memory
// review.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { botSessionAgent } from '../bot-preamble'
import { runPostTurnMemoryReview } from './bot-memory-policy'

type SessionHome = { botId: string; folder: string; agent: BotAgent }

const homes = new BoundedMap<string, SessionHome>({ maxEntries: 2_000 })

/** Remember the bot home and agent a session launched with; no bot launched it, so nothing to review. */
export function rememberBotSessionHome(
  sessionId: string,
  bot: Pick<Bot, 'id' | 'agent'> | undefined,
  homeFolder: string,
  provider: string | undefined
): void {
  if (bot) {
    homes.set(sessionId, {
      botId: bot.id,
      folder: homeFolder,
      agent: botSessionAgent(bot.agent, provider)
    })
  }
}

/** A turn that ended in a session this host launched from a bot home may get a memory review. */
export function reviewBotTurnEnd(sessionId: string, outcome: string | undefined): void {
  const home = homes.get(sessionId)
  if (home) {
    void runPostTurnMemoryReview({ ...home, sessionId, outcome })
  }
}
