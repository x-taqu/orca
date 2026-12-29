import { stat } from 'node:fs/promises'
import type { Bot } from '../../../shared/bot-types'
import { isBotTerminalAgent, ORCA_BOT_TERMINAL_ENV } from '../../../shared/bots/bot-terminal'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { AgentStartupShell } from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import type { SleepingAgentLaunchConfig } from '../../../shared/agent-session/lifecycle/agent-session-resume'
import { SETUP_AGENT_SEQUENCE_STARTUP_COMMAND_ENV } from '../../../shared/agent-launch/startup/setup-agent-sequencing'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { botHomeFolder, type BotHomeFilesystem } from '../bot-home'
import { botLocalTokenFile, botLocalTokenHashFile } from '../bot-local-token'
import { botSessionPreamble } from '../bot-preamble'
import type { BotProjectRuntimeEnvStore } from '../bot-project-runtime-env'
import {
  appendBotBoundProjectInstructions,
  getBotMcpWorkspaceKey
} from '../bot-project-session-context'
import { sessionMcpLaunchTools } from '../../mcp-servers/session-mcp-launch'
import { SessionMcpTools } from '../../mcp-servers/session-mcp-tools'
import type { TerminalMcpPaneLaunch } from '../../mcp-servers/terminal/terminal-mcp-launch'
import { withSpawnTerminalMcpServers } from '../../mcp-servers/terminal/terminal-mcp-spawn-step'
import { buildBotTerminalAddendum, type BotTerminalLocalTokenStatus } from './bot-terminal-addendum'
import { deliverBotTerminalCli, type BotTerminalCliDeliveryDeps } from './bot-terminal-cli-delivery'
import { cleanupStaleBotTerminalFiles } from './bot-terminal-files'

type BotStore = {
  getBots: () => readonly Bot[]
} & BotProjectRuntimeEnvStore

function hasBotStore(store: unknown): store is BotStore {
  return (
    Boolean(store) &&
    typeof store === 'object' &&
    store !== null &&
    'getBots' in store &&
    typeof store.getBots === 'function'
  )
}

function readBotTerminalMarker(
  env: Readonly<Record<string, string | undefined>> | null | undefined
): string | undefined {
  if (!env) {
    return undefined
  }
  if (process.platform !== 'win32') {
    return env[ORCA_BOT_TERMINAL_ENV]
  }
  const upper = ORCA_BOT_TERMINAL_ENV.toUpperCase()
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === upper && value !== undefined) {
      return value
    }
  }
  return undefined
}

export function hasBotTerminalMarker(
  env: Readonly<Record<string, string | undefined>> | null | undefined
): boolean {
  return readBotTerminalMarker(env) !== undefined
}

/** Keeps `ORCA_BOT_TERMINAL` when restarting a pane before any provider conversation id exists. */
export function preserveBotTerminalMarker<
  T extends {
    env?: Record<string, string>
    launchConfig?: SleepingAgentLaunchConfig
  }
>(source: Pick<SleepingAgentLaunchConfig, 'agentEnv'> | null | undefined, startup: T): T {
  const marker = readBotTerminalMarker(source?.agentEnv)
  if (marker === undefined) {
    return startup
  }
  const env = { ...startup.env, [ORCA_BOT_TERMINAL_ENV]: marker }
  const launchConfig = startup.launchConfig
    ? {
        ...startup.launchConfig,
        agentEnv: { ...startup.launchConfig.agentEnv, [ORCA_BOT_TERMINAL_ENV]: marker }
      }
    : undefined
  return { ...startup, env, ...(launchConfig ? { launchConfig } : {}) }
}

function ensureEnvToDelete(envToDelete: string[], key: string): void {
  const win32 = process.platform === 'win32'
  const target = win32 ? key.toUpperCase() : key
  if (!envToDelete.some((existing) => (win32 ? existing.toUpperCase() : existing) === target)) {
    envToDelete.push(key)
  }
}

function takeBotTerminalMarker(
  env: Record<string, string>,
  envToDelete: string[]
): string | undefined {
  const win32 = process.platform === 'win32'
  const target = win32 ? ORCA_BOT_TERMINAL_ENV.toUpperCase() : ORCA_BOT_TERMINAL_ENV
  let value: string | undefined
  for (const key of Object.keys(env)) {
    if ((win32 ? key.toUpperCase() : key) === target) {
      value = env[key]
      delete env[key]
    }
  }
  if (value !== undefined || readBotTerminalMarker(process.env) !== undefined) {
    ensureEnvToDelete(envToDelete, ORCA_BOT_TERMINAL_ENV)
  }
  return value
}

async function isNonEmptyFile(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath)
    return info.isFile() && info.size > 0
  } catch {
    return false
  }
}

async function resolveExistingLocalBotToken(
  bot: Pick<Bot, 'id'>,
  allowLocalBotSurfaceWrites: boolean,
  userDataPath?: string
): Promise<{ status: BotTerminalLocalTokenStatus; tokenFile: string | null }> {
  if (!allowLocalBotSurfaceWrites) {
    return { status: 'disabled', tokenFile: null }
  }
  const hashFile = botLocalTokenHashFile(bot, userDataPath)
  const tokenFile = botLocalTokenFile(bot, userDataPath)
  const [hasHash, hasToken] = await Promise.all([
    isNonEmptyFile(hashFile),
    isNonEmptyFile(tokenFile)
  ])
  return hasHash && hasToken
    ? { status: 'available', tokenFile }
    : { status: 'unissued', tokenFile: null }
}

export type BotTerminalSpawnInput = {
  args: { worktreeId?: string }
  envToDelete: string[]
  cwd: string | undefined
  preAdoptedStablePane: boolean
  codexRuntime: 'host' | 'wsl' | undefined
  expectedWslDistro: string | null
  selectedCodexHomePath: string | null
  allowBotTerminal?: boolean
  getSettings?: () => Pick<GlobalSettings, 'allowLocalBotSurfaceWrites'> | undefined
  store: unknown
}

export type BotTerminalLaunchContext = {
  launchAgent: TuiAgent | undefined
  command: string | undefined
  env: Record<string, string>
  shell: AgentStartupShell
  connectionId: string | undefined
}

export type BotTerminalLaunchDeps = {
  userDataPath?: string
  fs?: Pick<BotHomeFilesystem, 'readText'>
  sessionMcpLaunchTools?: typeof sessionMcpLaunchTools
  cliDelivery?: BotTerminalCliDeliveryDeps
}

/** Intercepts `ORCA_BOT_TERMINAL` spawns; returns `null` when absent so normal terminal MCP runs. */
export async function withBotTerminalLaunch(
  spawn: BotTerminalSpawnInput,
  launch: BotTerminalLaunchContext,
  deps: BotTerminalLaunchDeps = {}
): Promise<{ command: string | undefined; pane: TerminalMcpPaneLaunch | null } | null> {
  const markerRaw = takeBotTerminalMarker(launch.env, spawn.envToDelete)
  if (markerRaw === undefined) {
    return null
  }
  const markerBotId = markerRaw.trim()
  if (!markerBotId) {
    throw new Error('Bot terminal launch rejected: missing bot identifier.')
  }
  if (spawn.allowBotTerminal !== true) {
    throw new Error(
      'Bot terminal launch rejected: only allowed from the Orca window or saved tab restore.'
    )
  }
  if (launch.connectionId || spawn.codexRuntime === 'wsl' || spawn.expectedWslDistro !== null) {
    throw new Error('Bot terminal launch rejected: only local bots can open as a bot terminal.')
  }
  if (!isBotTerminalAgent(launch.launchAgent)) {
    throw new Error(
      `Bot terminal launch rejected: ${String(launch.launchAgent ?? 'unknown')} is not supported for bot terminals.`
    )
  }
  if (!hasBotStore(spawn.store)) {
    throw new Error('Bot terminal launch rejected: bot store is unavailable.')
  }
  const bots = spawn.store.getBots()
  const bot = botOfHomeWorkspace(bots, spawn.args.worktreeId)
  if (!bot || bot.id !== markerBotId) {
    throw new Error(
      'Bot terminal launch rejected: workspace does not match the requested bot identity.'
    )
  }
  if (spawn.preAdoptedStablePane) {
    return { command: launch.command, pane: null }
  }
  const sequenced = launch.env[SETUP_AGENT_SEQUENCE_STARTUP_COMMAND_ENV]
  const targetCommand = sequenced ?? launch.command
  if (!targetCommand) {
    throw new Error('Bot terminal launch rejected: missing agent launch command.')
  }

  const workspaceId = spawn.args.worktreeId!
  // Always read SOUL/MEMORY and grant relay scope from the bot's canonical home, never a subfolder cwd.
  const botHome = botHomeFolder(bot)
  const basePreamble = await botSessionPreamble(
    bots,
    {
      workspaceId,
      launchDirectory: botHome,
      provider: launch.launchAgent
    },
    deps.fs
  )
  if (!basePreamble) {
    throw new Error('Bot terminal launch rejected: could not assemble bot instructions.')
  }
  const withProject =
    (await appendBotBoundProjectInstructions(basePreamble, bot, spawn.store)) ?? basePreamble

  const settings = spawn.getSettings?.()
  const localToken = await resolveExistingLocalBotToken(
    bot,
    settings?.allowLocalBotSurfaceWrites === true,
    deps.userDataPath
  )

  let tools: SessionMcpTools = SessionMcpTools.none
  let mcpLoadErrorReason: string | null = null
  try {
    const workspaceKey = getBotMcpWorkspaceKey(bot, spawn.store)
    const resolveTools = deps.sessionMcpLaunchTools ?? sessionMcpLaunchTools
    const resolved = await resolveTools(
      bot,
      { provider: launch.launchAgent, location: { workspaceId } },
      botHome,
      {
        isHostMcpEnabled: () =>
          hasBotStore(spawn.store) &&
          spawn.store.getBots().find((entry) => entry.id === bot.id)?.hostMcpServers === true,
        workspaceKey
      }
    )
    tools = resolved.tools
  } catch (error) {
    console.warn(
      '[bot-terminal] bot MCP tools could not be prepared; starting terminal without them',
      error
    )
    mcpLoadErrorReason = 'their configuration could not be loaded'
  }

  const delivered = await deliverBotTerminalCli(
    {
      agent: launch.launchAgent,
      botId: bot.id,
      buildPreamble: (extraToolsOffReason) => {
        const addendum = buildBotTerminalAddendum({
          botName: bot.name,
          localTokenStatus: localToken.status,
          toolsOffReason: extraToolsOffReason ?? mcpLoadErrorReason
        })
        return `${withProject}\n\n${addendum}`
      },
      tools,
      localTokenFile: localToken.tokenFile,
      command: targetCommand,
      shell: launch.shell,
      env: launch.env,
      envToDelete: spawn.envToDelete,
      cwd: spawn.cwd || botHome,
      selectedCodexHomePath: spawn.selectedCodexHomePath,
      userDataPath: deps.userDataPath
    },
    deps.cliDelivery
  )

  void cleanupStaleBotTerminalFiles({
    activeBotIds: new Set(bots.map((entry) => entry.id)),
    userDataPath: deps.userDataPath,
    codexHomes: delivered.codexHomeUsed ? [delivered.codexHomeUsed] : []
  }).catch(() => {})

  if (sequenced !== undefined) {
    launch.env[SETUP_AGENT_SEQUENCE_STARTUP_COMMAND_ENV] = delivered.command
    return { command: launch.command, pane: null }
  }
  return { command: delivered.command, pane: null }
}

export async function withBotTerminalOrMcpServers(
  spawn: BotTerminalSpawnInput & { launchCommand: string | undefined },
  launch: BotTerminalLaunchContext
): Promise<{ command: string | undefined; pane: TerminalMcpPaneLaunch | null }> {
  return (await withBotTerminalLaunch(spawn, launch)) ?? withSpawnTerminalMcpServers(spawn, launch)
}
