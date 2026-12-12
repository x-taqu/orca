// The bot home and agent each structured session launched with: a turn end hands them to a memory
// review, and a rules update is rendered for that agent, not the bot's own. The host installs both
// sources, as it does for the policy itself.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { botSessionAgent } from '../bot-preamble'
import type { BotCurrentRules } from '../bot-turn-context-types'
import { runPostTurnMemoryReview } from './bot-memory-policy'

type SessionHome = { botId: string; folder: string; agent: BotAgent }

type SessionHomeSources = {
  /** The bots this host has now, so a rename or a mid-chat memory setting reaches the next turn. */
  botById: (botId: string) => Bot | undefined
  /** The Tools and Rules this host renders for an agent; it reads the owner's policy itself. */
  rulesBlock: (agent: BotAgent) => string
}

let sources: SessionHomeSources = {
  botById: () => undefined,
  rulesBlock: () => ''
}
const homes = new BoundedMap<string, SessionHome>({ maxEntries: 2_000 })

/** What the host's bot wiring reads these sessions through; the host sets it once it has bots. */
export function configureBotMemorySessionHomes(next: SessionHomeSources): void {
  sources = next
}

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

/** The bot as this host has it now, so a rename or a mid-chat memory setting reaches its next turn. */
export function botRulesNow(botId: string, sessionId: string): BotCurrentRules {
  const bot = sources.botById(botId)
  const agent = homes.get(sessionId)?.agent ?? bot?.agent
  return { name: bot?.name ?? null, block: agent ? sources.rulesBlock(agent) : null }
}

/** A turn that ended in a session this host launched from a bot home may get a memory review. */
export function reviewBotTurnEnd(sessionId: string, outcome: string | undefined): void {
  const home = homes.get(sessionId)
  if (home) {
    void runPostTurnMemoryReview({ ...home, sessionId, outcome })
  }
}
