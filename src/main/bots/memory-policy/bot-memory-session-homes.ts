// The bot home and agent each structured session launched with: a turn end hands them to a memory
// review, and a rules update is rendered for that agent, not the bot's own.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { botHomeFolder } from '../bot-home'
import type { BotCurrentRules } from '../bot-turn-context-types'
import { runPostTurnMemoryReview } from './bot-memory-policy'

/** Each session's bot, home and the agent it runs on, set at launch. */
export function createBotMemorySessionHomes(
  botById: (botId: string) => Bot | undefined,
  rulesBlock: (agent: BotAgent) => string
) {
  const homes = new BoundedMap<string, { botId: string; folder: string; agent: BotAgent }>({
    maxEntries: 2_000
  })
  return {
    remember: (sessionId: string, bot: Bot, agent: BotAgent): void => {
      homes.set(sessionId, { botId: bot.id, folder: botHomeFolder(bot), agent })
    },
    /** The bot as this host has it now, so a rename or a mid-chat memory setting reaches its next turn.
     *  `rulesBlock` reads the owner's memory policy itself. */
    rulesNow: (botId: string, sessionId: string): BotCurrentRules => {
      const bot = botById(botId)
      const agent = homes.get(sessionId)?.agent ?? bot?.agent
      return { name: bot?.name ?? null, block: agent ? rulesBlock(agent) : null }
    },
    /** A turn that ended in a session this host launched from a bot home may get a memory review. */
    reviewEndedTurn: (sessionId: string, outcome: string | undefined): void => {
      const home = homes.get(sessionId)
      if (home) {
        void runPostTurnMemoryReview({ ...home, sessionId, outcome })
      }
    }
  }
}
