import { homedir } from 'node:os'
import type { BotTerminalAgent } from '../../../shared/bots/bot-terminal'
import { ORCA_BOT_LOCAL_TOKEN_FILE_ENV } from '../../../shared/bots/bot-local-token'
import type { AgentStartupShell } from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { claudeLaunchServers } from '../bot-tools-claude'
import { readCodexStdioToolNames } from '../bot-tools-codex'
import { codexSourceHome } from '../../mcp-servers/agent-configs/agent-mcp-config-locations'
import { withLoopbackNoProxy, type SessionMcpTools } from '../../mcp-servers/session-mcp-tools'
import {
  claudeRefusesMcpConfig,
  effectiveLaunchEnv,
  withArgs,
  type TerminalMcpLaunch
} from '../../mcp-servers/terminal/terminal-mcp-delivery'
import {
  buildAgyMcpConfig,
  buildCodexBotTerminalProfileToml,
  CODEX_EXECUTABLES,
  findExecutableToken,
  hasCodexProfileFlag
} from './bot-terminal-cli-config'
import {
  writeAgyBotTerminalFiles,
  writeClaudeBotTerminalFiles,
  writeCodexBotTerminalProfile
} from './bot-terminal-files'

export { buildCodexBotTerminalProfileToml, hasCodexProfileFlag }

const CLAUDE_EXECUTABLES = ['claude'] as const
const AGY_EXECUTABLES = ['agy'] as const
const CLAUDE_MCP_REFUSED_REASON = "your organization's Claude Code managed settings refuse them"
const AGY_MCP_WRITE_FAILED_REASON = 'their configuration could not be written securely'

function relayedNoProxyEnv(
  env: Readonly<Record<string, string>>,
  envToDelete: readonly string[],
  tools: SessionMcpTools
): Record<string, string> {
  if (!tools.relayed) {
    return {}
  }
  const readKey = (key: 'NO_PROXY' | 'no_proxy'): Record<string, string> => {
    const value = env[key] ?? (envToDelete.includes(key) ? undefined : process.env[key])
    return value === undefined ? {} : { [key]: value }
  }
  const merged = withLoopbackNoProxy({ ...readKey('NO_PROXY'), ...readKey('no_proxy') })
  return { NO_PROXY: merged.NO_PROXY!, no_proxy: merged.no_proxy! }
}

function applyEnvAdditions(
  env: Record<string, string>,
  envToDelete: string[],
  additions: Readonly<Record<string, string>>
): void {
  Object.assign(env, additions)
  const win32 = process.platform === 'win32'
  for (const key of Object.keys(additions)) {
    const target = win32 ? key.toUpperCase() : key
    for (let i = envToDelete.length - 1; i >= 0; i -= 1) {
      if ((win32 ? envToDelete[i]!.toUpperCase() : envToDelete[i]!) === target) {
        envToDelete.splice(i, 1)
      }
    }
  }
}

export type BotTerminalCliDeliveryInput = {
  agent: BotTerminalAgent
  botId: string
  buildPreamble: (extraToolsOffReason?: string) => string
  tools: SessionMcpTools
  localTokenFile: string | null
  command: string
  shell: AgentStartupShell
  env: Record<string, string>
  envToDelete: string[]
  cwd: string | undefined
  selectedCodexHomePath: string | null
  userDataPath?: string
}

export type BotTerminalCliDeliveryDeps = {
  claudeRefusesMcpConfig?: typeof claudeRefusesMcpConfig
  readCodexStdioToolNames?: typeof readCodexStdioToolNames
  requireOwnerOnlySecrets?: boolean
}

export async function deliverBotTerminalCli(
  input: BotTerminalCliDeliveryInput,
  deps: BotTerminalCliDeliveryDeps = {}
): Promise<{ command: string; codexHomeUsed?: string }> {
  const terminalLaunch: TerminalMcpLaunch = {
    servers: input.tools.servers,
    token: null,
    command: input.command,
    shell: input.shell,
    env: input.env,
    envToDelete: input.envToDelete,
    cwd: input.cwd
  }
  if (input.agent === 'claude') {
    return deliverClaude(input, terminalLaunch, deps)
  }
  if (input.agent === 'antigravity') {
    return deliverAntigravity(input, terminalLaunch, deps)
  }
  return deliverCodex(input, terminalLaunch, deps)
}

async function deliverClaude(
  input: BotTerminalCliDeliveryInput,
  terminalLaunch: TerminalMcpLaunch,
  deps: BotTerminalCliDeliveryDeps
): Promise<{ command: string }> {
  const found = findExecutableToken(input.command, input.shell, CLAUDE_EXECUTABLES)
  if (!found) {
    throw new Error(
      'Could not prepare bot terminal for Claude: launch command is not plain claude.'
    )
  }
  const checkRefusal = deps.claudeRefusesMcpConfig ?? claudeRefusesMcpConfig
  const mcpRefused =
    input.tools.servers.length > 0 && (await checkRefusal(terminalLaunch, found.executable))
  const preamble = input.buildPreamble(mcpRefused ? CLAUDE_MCP_REFUSED_REASON : undefined)
  const mcpConfig =
    !mcpRefused && input.tools.servers.length > 0
      ? { mcpServers: claudeLaunchServers(input.tools) }
      : null
  const { preamblePath, mcpPath } = await writeClaudeBotTerminalFiles({
    botId: input.botId,
    preamble,
    mcpConfig,
    userDataPath: input.userDataPath
  })
  const flags = [
    `--append-system-prompt-file=${preamblePath}`,
    ...(mcpPath ? [`--mcp-config=${mcpPath}`] : [])
  ]
  const nextCommand = withArgs(terminalLaunch, CLAUDE_EXECUTABLES, flags, undefined, 'claude')
  if (!nextCommand) {
    throw new Error('Could not inject bot terminal flags into the Claude launch command.')
  }
  applyEnvAdditions(input.env, input.envToDelete, {
    ...input.tools.env,
    ...(input.localTokenFile ? { [ORCA_BOT_LOCAL_TOKEN_FILE_ENV]: input.localTokenFile } : {}),
    ...(mcpPath ? relayedNoProxyEnv(input.env, input.envToDelete, input.tools) : {})
  })
  return { command: nextCommand }
}

async function deliverAntigravity(
  input: BotTerminalCliDeliveryInput,
  terminalLaunch: TerminalMcpLaunch,
  deps: BotTerminalCliDeliveryDeps
): Promise<{ command: string }> {
  if (!findExecutableToken(input.command, input.shell, AGY_EXECUTABLES)) {
    throw new Error(
      'Could not prepare bot terminal for Antigravity: launch command is not plain agy.'
    )
  }
  const mcpConfig = buildAgyMcpConfig(input.tools)
  let agyDir: string
  let mcpWritten = false
  try {
    const written = await writeAgyBotTerminalFiles({
      botId: input.botId,
      preamble: input.buildPreamble(),
      mcpConfig,
      userDataPath: input.userDataPath,
      requireOwnerOnlySecrets: deps.requireOwnerOnlySecrets
    })
    agyDir = written.agyDir
    mcpWritten = written.mcpPath !== null
  } catch (error) {
    if (mcpConfig === null) {
      throw error
    }
    // MCP-only write failure degrades to tools-off rather than blocking the bot terminal.
    console.warn(
      '[bot-terminal] could not write Antigravity MCP config securely; starting without tools',
      error
    )
    const fallback = await writeAgyBotTerminalFiles({
      botId: input.botId,
      preamble: input.buildPreamble(AGY_MCP_WRITE_FAILED_REASON),
      mcpConfig: null,
      userDataPath: input.userDataPath
    })
    agyDir = fallback.agyDir
  }
  const nextCommand = withArgs(terminalLaunch, AGY_EXECUTABLES, ['--add-dir', agyDir])
  if (!nextCommand) {
    throw new Error('Could not inject bot terminal flags into the Antigravity launch command.')
  }
  applyEnvAdditions(input.env, input.envToDelete, {
    ...input.tools.env,
    ...(input.localTokenFile ? { [ORCA_BOT_LOCAL_TOKEN_FILE_ENV]: input.localTokenFile } : {}),
    ...(mcpWritten ? relayedNoProxyEnv(input.env, input.envToDelete, input.tools) : {})
  })
  return { command: nextCommand }
}

async function deliverCodex(
  input: BotTerminalCliDeliveryInput,
  terminalLaunch: TerminalMcpLaunch,
  deps: BotTerminalCliDeliveryDeps
): Promise<{ command: string; codexHomeUsed: string }> {
  if (!findExecutableToken(input.command, input.shell, CODEX_EXECUTABLES)) {
    throw new Error('Could not prepare bot terminal for Codex: launch command is not plain codex.')
  }
  if (hasCodexProfileFlag(input.command, input.shell)) {
    throw new Error(
      'Could not start Codex bot terminal because the launch command already specifies a Codex profile (-p / --profile). Remove that flag and try again.'
    )
  }
  const codexHome =
    input.selectedCodexHomePath?.trim() ||
    codexSourceHome({
      homeDir: homedir(),
      env: effectiveLaunchEnv(terminalLaunch),
      platform: process.platform
    })
  const readStdio = deps.readCodexStdioToolNames ?? readCodexStdioToolNames
  const tomlContent = buildCodexBotTerminalProfileToml({
    instructions: input.buildPreamble(),
    tools: input.tools,
    ownerStdioNames: await readStdio(codexHome),
    localTokenFile: input.localTokenFile
  })
  // Write and verify the profile file before splicing `-p`; Codex silently ignores missing profiles.
  const { profileName } = await writeCodexBotTerminalProfile({
    botId: input.botId,
    codexHome,
    tomlContent,
    userDataPath: input.userDataPath,
    requireOwnerOnlySecrets: deps.requireOwnerOnlySecrets
  })
  const nextCommand = withArgs(terminalLaunch, CODEX_EXECUTABLES, ['-p', profileName])
  if (!nextCommand) {
    throw new Error('Could not inject bot terminal profile flag into the Codex launch command.')
  }
  // Codex receives bot tokens via `shell_environment_policy.set.*`, never directly in PTY env.
  applyEnvAdditions(
    input.env,
    input.envToDelete,
    relayedNoProxyEnv(input.env, input.envToDelete, input.tools)
  )
  return { command: nextCommand, codexHomeUsed: codexHome }
}
