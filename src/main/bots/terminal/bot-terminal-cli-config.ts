// Pure CLI config builders and flag detection for bot terminal launches (Antigravity & Codex).
import { stringify as stringifyToml } from 'smol-toml'
import { ORCA_BOT_LOCAL_TOKEN_FILE_ENV } from '../../../shared/bots/bot-local-token'
import { BOT_TOOLS_TOKEN_ENV } from '../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  findAgentExecutableIndex,
  isAgentExecutableToken,
  unwrapAgentCommandSlice
} from '../../../shared/agent-launch/startup/agent-executable-args'
import {
  tokenizeStartupCommand,
  type AgentStartupShell
} from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { cmdShimmedCommand } from '../bot-tools-claude'
import { codexBotToolsThreadConfig } from '../bot-tools-codex'
import type { SessionMcpTools } from '../../mcp-servers/session-mcp-tools'

export const CODEX_EXECUTABLES = ['codex'] as const

export function findExecutableToken(
  command: string,
  shell: AgentStartupShell,
  executables: readonly string[]
): { executable: string; tokens: readonly string[]; index: number } | null {
  const slice = unwrapAgentCommandSlice(command, shell)
  const parsed = tokenizeStartupCommand(command.slice(slice.start, slice.end), shell)
  if (!parsed.ok) {
    return null
  }
  const index = findAgentExecutableIndex(parsed.tokens, shell, (token) =>
    isAgentExecutableToken(token, executables)
  )
  return index >= 0 ? { executable: parsed.tokens[index]!, tokens: parsed.tokens, index } : null
}

/** Whether a Codex command already passes `-p` or `--profile` before `--`. */
export function hasCodexProfileFlag(command: string, shell: AgentStartupShell): boolean {
  const found = findExecutableToken(command, shell, CODEX_EXECUTABLES)
  if (!found) {
    return false
  }
  for (let i = found.index + 1; i < found.tokens.length; i += 1) {
    const token = found.tokens[i]!
    if (token === '--') {
      break
    }
    if (
      token === '-p' ||
      token === '--profile' ||
      token.startsWith('--profile=') ||
      (token.startsWith('-p') && token.length > 2 && !token.startsWith('--'))
    ) {
      return true
    }
  }
  return false
}

/** Formats resolved MCP servers for Antigravity's `.agents/mcp_config.json` (literal headers). */
export function buildAgyMcpConfig(
  tools: SessionMcpTools,
  platform: NodeJS.Platform = process.platform
): Record<string, unknown> | null {
  if (tools.servers.length === 0) {
    return null
  }
  const mcpServers = Object.fromEntries(
    tools.servers.map((server) => [
      server.name,
      'url' in server
        ? { url: server.url, ...(server.headers ? { headers: server.headers } : {}) }
        : { ...cmdShimmedCommand(server, platform), ...(server.env ? { env: server.env } : {}) }
    ])
  )
  return { mcpServers }
}

/** Generates `$CODEX_HOME/orca-bot-<botId>.config.toml` content with `smol-toml`. */
export function buildCodexBotTerminalProfileToml(input: {
  instructions: string
  tools: SessionMcpTools
  ownerStdioNames: ReadonlySet<string>
  localTokenFile: string | null
}): string {
  const flatServers = codexBotToolsThreadConfig(input.tools, input.ownerStdioNames)
  const mcpServers: Record<string, Record<string, unknown>> = {}
  for (const [dottedKey, value] of Object.entries(flatServers)) {
    if (!dottedKey.startsWith('mcp_servers.')) {
      continue
    }
    const rest = dottedKey.slice('mcp_servers.'.length)
    const dot = rest.indexOf('.')
    if (dot <= 0) {
      continue
    }
    const serverName = rest.slice(0, dot)
    mcpServers[serverName] ??= {}
    mcpServers[serverName]![rest.slice(dot + 1)] = value
  }
  const shellEnvSet: Record<string, string> = {}
  const botToolsToken =
    input.tools.commandEnv[BOT_TOOLS_TOKEN_ENV] ?? input.tools.env[BOT_TOOLS_TOKEN_ENV]
  if (botToolsToken) {
    shellEnvSet[BOT_TOOLS_TOKEN_ENV] = botToolsToken
  }
  if (input.localTokenFile) {
    shellEnvSet[ORCA_BOT_LOCAL_TOKEN_FILE_ENV] = input.localTokenFile
  }
  const doc: Record<string, unknown> = {
    developer_instructions: input.instructions,
    ...(Object.keys(mcpServers).length > 0 ? { mcp_servers: mcpServers } : {}),
    ...(Object.keys(shellEnvSet).length > 0
      ? { shell_environment_policy: { set: shellEnvSet } }
      : {})
  }
  return `${stringifyToml(doc).trimEnd()}\n`
}
