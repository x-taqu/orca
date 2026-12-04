import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

const NOTES = [
  'Run this on the computer that runs Orca; a paired device never issues or revokes a local bot token.',
  'The token file lets a local program or agent started in the bot home (a voice session, say) write that bot’s items when Settings > Bots > Allow local sessions to write items as a bot is on. Issue needs that switch on; revoke always works, so a token can be ended after the switch is turned off. Orca adds no token to a process it did not launch.',
  'The token is this computer’s local write token only: it reaches none of the bot’s tools, and issuing or revoking it never changes a running chat. Revoke it when the program no longer needs it.'
]

export const BOT_LOCAL_TOKEN_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'local-token', 'issue'],
    hidden: true,
    summary: "Write a bot's token file in its home for a local session",
    usage: 'orca bot local-token issue --bot <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: NOTES
  },
  {
    path: ['bot', 'local-token', 'revoke'],
    hidden: true,
    summary: "Revoke a bot's local token and remove its token file",
    usage: 'orca bot local-token revoke --bot <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: NOTES
  }
]
