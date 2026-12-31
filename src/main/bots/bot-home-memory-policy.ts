import type { Bot } from '../../shared/bot-types'
import { currentBotMemoryPolicy } from './memory-policy/bot-memory-policy'

/** Apostrophes in single quotes, in the shells a bot's agent runs here; cmd.exe has none. */
export const BOT_SHELL_QUOTING =
  process.platform === 'win32'
    ? "write an apostrophe as `''` in PowerShell or `'\\''` in Bash; cmd.exe has no single quotes, so use double quotes there"
    : "write an apostrophe as `'\\''`"

/** The memory rule Orca's own management needs, and the one a custom setup (direct edits) does. */
const AGENTS_MEMORY_RULE = `- Keep it current: date new lines, never store secrets. Remove or replace a line with \`orca bot memory forget --fact '<its words>'\` (single quotes, so the shell runs nothing in them; ${BOT_SHELL_QUOTING}); a line taken out any other way is put back.`
const AGENTS_MEMORY_RULE_DIRECT_EDIT =
  '- Keep it current: date new lines, never store secrets. Edit or remove lines in MEMORY.md directly.'
const AGENTS_OWNED_LINE =
  'Orca writes this file, CLAUDE.md and bot.json; edits to them are replaced.'
const AGENTS_OWNED_LINE_PRESERVED =
  'Orca writes CLAUDE.md and bot.json; edits to them are replaced. This file is yours to edit.'
const AGENTS_SOUL_RULE =
  '- SOUL.md says who you are and how you work. When your owner changes how you work, update it to match.'
const AGENTS_SOUL_RULE_V1_4_315 =
  '- SOUL.md says who you are and how you work. Change it only when your owner asks.'
const AGENTS_SOUL_RULES = [AGENTS_SOUL_RULE, AGENTS_SOUL_RULE_V1_4_315] as const

function generatedAgentsTextWithSoulRule(
  bot: Bot,
  allowDirectEdit: boolean,
  preserveAgentsMd: boolean,
  soulRule: string
): string {
  return [
    `# ${bot.name}`,
    '',
    `You are ${bot.name}, a bot that runs in Orca. This folder is your home.`,
    '',
    soulRule,
    '- MEMORY.md is your memory: one line per fact, details in memory/<topic>.md.',
    allowDirectEdit ? AGENTS_MEMORY_RULE_DIRECT_EDIT : AGENTS_MEMORY_RULE,
    '',
    preserveAgentsMd ? AGENTS_OWNED_LINE_PRESERVED : AGENTS_OWNED_LINE,
    ''
  ].join('\n')
}

/** The AGENTS.md Orca writes for `bot` under each memory policy, by whether edits are direct. */
export function generatedAgentsText(
  bot: Bot,
  allowDirectEdit: boolean,
  preserveAgentsMd: boolean
): string {
  return generatedAgentsTextWithSoulRule(bot, allowDirectEdit, preserveAgentsMd, AGENTS_SOUL_RULE)
}

/** A preserved AGENTS.md that is the owner's: present, and not exactly what Orca wrote. */
export function isPreservedAgentsText(bot: Bot, path: string, text: string): boolean {
  return (
    path === 'AGENTS.md' &&
    currentBotMemoryPolicy().preserveAgentsMd &&
    !isGeneratedAgentsText(bot, text)
  )
}

/** Whether `text` is some AGENTS.md Orca itself generated for this bot, unchanged since. */
export function isGeneratedAgentsText(bot: Bot, text: string): boolean {
  return AGENTS_SOUL_RULES.some((soulRule) =>
    [false, true].some((allowDirectEdit) =>
      [false, true].some(
        (preserveAgentsMd) =>
          generatedAgentsTextWithSoulRule(bot, allowDirectEdit, preserveAgentsMd, soulRule) === text
      )
    )
  )
}
