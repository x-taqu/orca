import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { ORCA_BOT_LOCAL_TOKEN_FILE_ENV } from '../../shared/bots/bot-local-token'
import type { CommandSpec } from '../discovery/command-spec'

const NOTES = [
  'Run this on the computer that runs Orca; a paired device never issues or revokes a local bot token, and only your owner runs it — never a bot, its chats, its runs or its workers.',
  `Both files live in Orca’s own data folder, outside the bot’s home, so the bot’s tools can never mint or revive a token. The token file lets a local program (a voice session, say) write that bot’s items when Settings > Bots > Allow local sessions to write items as a bot is on: name it in ${ORCA_BOT_LOCAL_TOKEN_FILE_ENV}. Issue needs that switch on, and turning the switch off ends the token; revoke always works, so a token can be ended after the switch is turned off. Orca adds no token to a process it did not launch.`,
  'The token is this computer’s local write token only: it reaches none of the bot’s tools, and issuing or revoking it never changes a running chat. Revoke it when the program no longer needs it.'
]

export const BOT_LOCAL_TOKEN_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'local-token', 'issue'],
    hidden: true,
    summary: "Write a bot's local write token where a local program can read it",
    usage: 'orca bot local-token issue --bot <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: NOTES
  },
  {
    path: ['bot', 'local-token', 'revoke'],
    hidden: true,
    summary: "Revoke a bot's local token and remove both of its files",
    usage: 'orca bot local-token revoke --bot <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: NOTES
  }
]
