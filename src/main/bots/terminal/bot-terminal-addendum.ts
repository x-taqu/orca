// Terminal-specific differences appended after the shared bot preamble so a CLI side session knows
// what differs from a native bot chat.
import { BOT_ORCA_CLI } from '../bot-preamble'
import { botToolsOffInstruction } from '../bot-launch-tools'

export type BotTerminalLocalTokenStatus = 'available' | 'unissued' | 'disabled'

export type BotTerminalAddendumInput = {
  botName: string
  localTokenStatus: BotTerminalLocalTokenStatus
  toolsOffReason?: string | null
}

/** Appended to a bot's preamble when started as a CLI terminal side session. */
export function buildBotTerminalAddendum(input: BotTerminalAddendumInput): string {
  const quotedName =
    process.platform === 'win32'
      ? `'${input.botName.replaceAll("'", "''")}'`
      : `'${input.botName.replaceAll("'", "'\\''")}'`
  const lines: string[] = [
    `- You are running in a terminal side session, not a native chat. Per-turn status notes are not injected automatically; run commands such as \`${BOT_ORCA_CLI} bot item list --bot ${quotedName}\` whenever you need current state.`,
    '- Item writes made from this terminal are recorded as writes from your Home Chat.',
    `- There is no external thread waiting on \`${BOT_ORCA_CLI} bot reply\`; write your reply directly in this terminal.`,
    '- Read your own skills from `skills/<name>/SKILL.md` whenever you need them.',
    '- Orca manages the generated `bot-terminal` directory outside your home; never modify or write files there.'
  ]

  if (input.localTokenStatus === 'unissued') {
    lines.push(
      `- Bot item writes are unavailable in this terminal because no local write token has been issued yet. Your owner can enable them on this computer by running \`${BOT_ORCA_CLI} bot local-token issue --bot ${quotedName}\` and reopening this terminal.`
    )
  } else if (input.localTokenStatus === 'disabled') {
    lines.push(
      '- Bot item writes are off for local terminals on this computer (Settings › Bots › Allow local sessions to write items as a bot). Read-only commands still work.'
    )
  }

  const sections = [`## Terminal side session\n\n${lines.join('\n')}`]
  if (input.toolsOffReason) {
    sections.push(botToolsOffInstruction(input.toolsOffReason))
  }
  return sections.join('\n\n')
}
