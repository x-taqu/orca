// How every bot's memory is managed, and the two hooks future memory features plug into.
// Orca's own behaviour is the default: a 'custom' mode turns on only the flags it is set to.
import {
  BOT_MEMORY_MANAGEMENT_MODES,
  type BotMemoryManagementMode,
  type BotMemoryPolicySettings
} from '../../../shared/bots-global-settings'

export type BotMemoryPolicy = Readonly<{
  /** Keep MEMORY.md exactly as the bot wrote it: no put-back of removed lines, no `· from:` tags. */
  allowDirectEdit: boolean
  /** Write AGENTS.md only when missing, so the owner's own edits survive. */
  preserveAgentsMd: boolean
  /** Closing an item appends nothing to memory/journal/YYYY-MM.md. */
  disableJournalAppend: boolean
}>

/** Every bot exactly as Orca manages memory today. */
export const ORCA_BOT_MEMORY_POLICY: BotMemoryPolicy = Object.freeze({
  allowDirectEdit: false,
  preserveAgentsMd: false,
  disableJournalAppend: false
})

type BotMemorySettings = BotMemoryPolicySettings & { botMemoryManagementMode?: unknown }

export function isBotMemoryManagementMode(value: unknown): value is BotMemoryManagementMode {
  return BOT_MEMORY_MANAGEMENT_MODES.some((mode) => mode === value)
}

/** Stored text that names no known mode reads as Orca's own. */
export function normalizeBotMemoryManagementMode(value: unknown): BotMemoryManagementMode {
  return isBotMemoryManagementMode(value) ? value : 'orca'
}

/** The policy these settings ask for. Off 'custom', every flag reads false whatever it holds, so
 *  Orca's standard behaviour is what every bot gets. */
export function resolveBotMemoryPolicy(
  settings: BotMemorySettings | null | undefined
): BotMemoryPolicy {
  if (normalizeBotMemoryManagementMode(settings?.botMemoryManagementMode) !== 'custom') {
    return ORCA_BOT_MEMORY_POLICY
  }
  return {
    allowDirectEdit: settings?.botMemoryAllowDirectEdit === true,
    preserveAgentsMd: settings?.botMemoryPreserveAgentsMd === true,
    disableJournalAppend: settings?.botMemoryDisableJournalAppend === true
  }
}

/** What a hook is told about: the bot, its home, and the turn a review follows. */
export type BotMemoryHookContext = Readonly<{
  botId: string
  folder: string
  sessionId: string
  /** A review's turn end, when the host reports one. */
  outcome?: string | undefined
}>

/** Where a future feature plugs in. Both default to doing nothing. */
export type BotMemoryHooks = Readonly<{
  /** Extra lines a turn's context carries, such as injections from memory/. */
  collectExtraMemoryContextUpdates: (context: BotMemoryHookContext) => readonly string[]
  /** Runs after a turn ends, outside the turn, such as an outside model reviewing the turn. */
  runPostTurnMemoryReview: (context: BotMemoryHookContext) => Promise<void>
}>

export const ORCA_BOT_MEMORY_HOOKS: BotMemoryHooks = Object.freeze({
  collectExtraMemoryContextUpdates: () => [],
  runPostTurnMemoryReview: async () => {}
})

let hooks: BotMemoryHooks = ORCA_BOT_MEMORY_HOOKS
let settingsSource: () => BotMemorySettings | null | undefined = () => null

/** Replaces the hooks a build ships with (a plugin, or a test); null puts Orca's own back. */
export function setBotMemoryHooks(next: Partial<BotMemoryHooks> | null): void {
  hooks = next ? { ...ORCA_BOT_MEMORY_HOOKS, ...next } : ORCA_BOT_MEMORY_HOOKS
}

/** Where the owner's settings are read from, installed by the host; null reads Orca's own. */
export function setBotMemoryPolicySettingsSource(
  source: (() => BotMemorySettings | null | undefined) | null
): void {
  settingsSource = source ?? (() => null)
}

/** The policy in force for every bot right now, as its host's settings say. */
export function currentBotMemoryPolicy(): BotMemoryPolicy {
  return resolveBotMemoryPolicy(settingsSource())
}

/** Whether closing an item appends nothing to a bot's journal. */
export const journalAppendDisabled = (): boolean => currentBotMemoryPolicy().disableJournalAppend

/** Lines to add to a turn's context: none until a hook is installed, and never a blank one. A hook
 *  that throws adds nothing, so it can never fail the turn that asks. */
export function collectExtraMemoryContextUpdates(context: BotMemoryHookContext): readonly string[] {
  try {
    return hooks
      .collectExtraMemoryContextUpdates(context)
      .filter((line) => Boolean(line && line.trim()))
  } catch (error) {
    console.warn('[bots] a memory context hook failed', error)
    return []
  }
}

/** Runs outside the turn it reviews; a hook that throws or rejects is swallowed, so a review never
 *  fails the turn end that started it. */
export async function runPostTurnMemoryReview(context: BotMemoryHookContext): Promise<void> {
  try {
    await hooks.runPostTurnMemoryReview(context)
  } catch (error) {
    console.warn('[bots] a memory review failed', error)
  }
}
