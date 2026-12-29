import { BOT_TOOLS_TOKEN_ENV } from '../agent-session/lifecycle/launch/agent-session-caller-env'
import { ORCA_BOT_LOCAL_TOKEN_FILE_ENV } from './bot-local-token'

export const ORCA_BOT_TERMINAL_ENV = 'ORCA_BOT_TERMINAL'
export const BOT_TERMINAL_FOLDER = 'bot-terminal'
export const BOT_TERMINAL_CODEX_PROFILE_PREFIX = 'orca-bot-'
export const BOT_TERMINAL_CODEX_PROFILE_SUFFIX = '.config.toml'

export const BOT_TERMINAL_AGENTS = ['claude', 'antigravity', 'codex'] as const
export type BotTerminalAgent = (typeof BOT_TERMINAL_AGENTS)[number]

export function isBotTerminalAgent(agent: unknown): agent is BotTerminalAgent {
  return typeof agent === 'string' && BOT_TERMINAL_AGENTS.some((entry) => entry === agent)
}

/** Env keys added for a bot terminal that must not leak into a plain shell on refused resume. */
export function isBotTerminalLaunchEnvKey(key: string): boolean {
  const upper = key.toUpperCase()
  return (
    upper === BOT_TOOLS_TOKEN_ENV ||
    upper === ORCA_BOT_LOCAL_TOKEN_FILE_ENV ||
    upper === ORCA_BOT_TERMINAL_ENV
  )
}

export function botTerminalFolderName(botId: string): string {
  return encodeURIComponent(botId)
}

export function botTerminalCodexProfileName(botId: string): string {
  return `${BOT_TERMINAL_CODEX_PROFILE_PREFIX}${encodeURIComponent(botId)}`
}

export function botTerminalCodexProfileFileName(botId: string): string {
  return `${botTerminalCodexProfileName(botId)}${BOT_TERMINAL_CODEX_PROFILE_SUFFIX}`
}
