import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { ORCA_BOT_TERMINAL_ENV } from '../../../shared/bots/bot-terminal'
import { ORCA_BOT_LOCAL_TOKEN_FILE_ENV } from '../../../shared/bots/bot-local-token'
import { BOT_TOOLS_TOKEN_ENV } from '../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { botHomeFolder } from '../bot-home'
import { botLocalTokenFile, botLocalTokenHashFile } from '../bot-local-token'
import { SessionMcpTools } from '../../mcp-servers/session-mcp-tools'
import { dropAgentLaunch } from '../../ipc/pty/host-env/saved-resume-admission'
import { buildRuntimePtySpawnOptions } from '../../ipc/pty/runtime/spawn-options'
import {
  createRuntimePtySpawnState,
  type RuntimePtySpawnArgs
} from '../../ipc/pty/runtime/spawn-state'
import { makeRuntimePtySpawnTestDeps } from '../../ipc/pty/runtime/spawn-preflight-test-deps-fixture'
import { TERMINAL_LIFECYCLE_METHODS } from '../../runtime/rpc/methods/terminal/terminal-lifecycle-methods'
import {
  REPO,
  WORKTREE_ID,
  setupMainOwnedWorkspace
} from '../../runtime/terminal/layout/main-owned-workspace-runtime-fixture'
import {
  preserveBotTerminalMarker,
  withBotTerminalLaunch,
  type BotTerminalLaunchDeps
} from './bot-terminal-launch'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeBot(id: string, name: string, folderWorkspaceId: string): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId,
    agent: 'antigravity',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeDeps(
  userDataPath: string,
  agent: 'claude' | 'antigravity' | 'codex'
): BotTerminalLaunchDeps {
  return {
    userDataPath,
    fs: {
      readText: async (filePath) => {
        if (filePath.endsWith('SOUL.md')) {
          return 'Test bot persona.'
        }
        if (filePath.endsWith('MEMORY.md')) {
          return '- Durable fact.'
        }
        return null
      }
    },
    sessionMcpLaunchTools: async (bot) => ({
      tools: await SessionMcpTools.for(
        {
          grant: async () => ({
            origin: 'http://127.0.0.1:41234',
            token: `token-for-${bot?.id ?? 'none'}`
          })
        },
        { bot: bot ? { botId: bot.id, folder: '/tmp/bot-home' } : null, agent },
        {}
      ),
      launched: null
    }),
    cliDelivery: {
      claudeRefusesMcpConfig: async () => false,
      readCodexStdioToolNames: async () => new Set()
    }
  }
}

describe('withBotTerminalLaunch identity boundaries', () => {
  it('returns null without bot config or tokens when ORCA_BOT_TERMINAL marker is absent', async () => {
    const userData = makeTempDir('orca-bot-boundary-none-')
    const bot = makeBot('bot-alpha', 'Alpha', 'fw-alpha')
    const env: Record<string, string> = {}
    const envToDelete: string[] = []

    const result = await withBotTerminalLaunch(
      {
        args: { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId) },
        envToDelete,
        cwd: '/tmp/bot-alpha',
        preAdoptedStablePane: false,
        codexRuntime: 'host',
        expectedWslDistro: null,
        selectedCodexHomePath: null,
        allowBotTerminal: true,
        store: { getBots: () => [bot] }
      },
      {
        launchAgent: 'claude',
        command: 'claude',
        env,
        shell: 'posix',
        connectionId: undefined
      },
      makeDeps(userData, 'claude')
    )

    expect(result).toBeNull()
    expect(env[BOT_TOOLS_TOKEN_ENV]).toBeUndefined()
    expect(env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV]).toBeUndefined()
  })

  it('rejects launches outside window/saved-restore and strips ORCA_BOT_TERMINAL from env', async () => {
    const userData = makeTempDir('orca-bot-boundary-unauth-')
    const bot = makeBot('bot-alpha', 'Alpha', 'fw-alpha')
    const env: Record<string, string> = { [ORCA_BOT_TERMINAL_ENV]: bot.id }
    const envToDelete: string[] = []

    await expect(
      withBotTerminalLaunch(
        {
          args: { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId) },
          envToDelete,
          cwd: '/tmp/bot-alpha',
          preAdoptedStablePane: false,
          codexRuntime: 'host',
          expectedWslDistro: null,
          selectedCodexHomePath: null,
          allowBotTerminal: false,
          store: { getBots: () => [bot] }
        },
        {
          launchAgent: 'claude',
          command: 'claude',
          env,
          shell: 'posix',
          connectionId: undefined
        },
        makeDeps(userData, 'claude')
      )
    ).rejects.toThrow(/only allowed from the Orca window or saved tab restore/i)

    expect(env[ORCA_BOT_TERMINAL_ENV]).toBeUndefined()
    expect(env[BOT_TOOLS_TOKEN_ENV]).toBeUndefined()
    expect(envToDelete).toContain(ORCA_BOT_TERMINAL_ENV)
  })

  it('rejects mismatched botId or non-bot workspaces and strips ORCA_BOT_TERMINAL', async () => {
    const userData = makeTempDir('orca-bot-boundary-mismatch-')
    const botA = makeBot('bot-alpha', 'Alpha', 'fw-alpha')
    const botB = makeBot('bot-beta', 'Beta', 'fw-beta')
    const envMismatch: Record<string, string> = { [ORCA_BOT_TERMINAL_ENV]: botB.id }
    const envToDeleteMismatch: string[] = []

    await expect(
      withBotTerminalLaunch(
        {
          args: { worktreeId: folderWorkspaceKey(botA.folderWorkspaceId) },
          envToDelete: envToDeleteMismatch,
          cwd: '/tmp/bot-alpha',
          preAdoptedStablePane: false,
          codexRuntime: 'host',
          expectedWslDistro: null,
          selectedCodexHomePath: null,
          allowBotTerminal: true,
          store: { getBots: () => [botA, botB] }
        },
        {
          launchAgent: 'antigravity',
          command: 'agy',
          env: envMismatch,
          shell: 'posix',
          connectionId: undefined
        },
        makeDeps(userData, 'antigravity')
      )
    ).rejects.toThrow(/does not match/i)
    expect(envMismatch[ORCA_BOT_TERMINAL_ENV]).toBeUndefined()
    expect(envToDeleteMismatch).toContain(ORCA_BOT_TERMINAL_ENV)

    const envNonBot: Record<string, string> = { [ORCA_BOT_TERMINAL_ENV]: botA.id }
    await expect(
      withBotTerminalLaunch(
        {
          args: { worktreeId: 'repo-1::/tmp/repo' },
          envToDelete: [],
          cwd: '/tmp/repo',
          preAdoptedStablePane: false,
          codexRuntime: 'host',
          expectedWslDistro: null,
          selectedCodexHomePath: null,
          allowBotTerminal: true,
          store: { getBots: () => [botA] }
        },
        {
          launchAgent: 'antigravity',
          command: 'agy',
          env: envNonBot,
          shell: 'posix',
          connectionId: undefined
        },
        makeDeps(userData, 'antigravity')
      )
    ).rejects.toThrow(/does not match/i)
    expect(envNonBot[ORCA_BOT_TERMINAL_ENV]).toBeUndefined()
  })

  it('never auto-issues local tokens when missing, passes tokens via TOML for Codex, and strips marker', async () => {
    const userData = makeTempDir('orca-bot-launch-ok-ud-')
    const codexHome = makeTempDir('orca-bot-launch-ok-codex-')
    const bot = makeBot('bot-alpha', 'Alpha', 'fw-alpha')

    // 1. Local token enabled in settings but unissued: must not auto-issue, must add guidance.
    const unissuedEnv: Record<string, string> = { [ORCA_BOT_TERMINAL_ENV]: bot.id }
    const unissuedDelete: string[] = []
    const claudeResult = await withBotTerminalLaunch(
      {
        args: { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId) },
        envToDelete: unissuedDelete,
        cwd: '/tmp/bot-alpha',
        preAdoptedStablePane: false,
        codexRuntime: 'host',
        expectedWslDistro: null,
        selectedCodexHomePath: null,
        allowBotTerminal: true,
        getSettings: () => ({ allowLocalBotSurfaceWrites: true }),
        store: { getBots: () => [bot] }
      },
      {
        launchAgent: 'claude',
        command: 'claude',
        env: unissuedEnv,
        shell: 'posix',
        connectionId: undefined
      },
      makeDeps(userData, 'claude')
    )

    expect(claudeResult?.pane).toBeNull()
    expect(claudeResult?.command).toContain('--append-system-prompt-file=')
    expect(unissuedEnv[ORCA_BOT_TERMINAL_ENV]).toBeUndefined()
    expect(unissuedDelete).toContain(ORCA_BOT_TERMINAL_ENV)
    expect(unissuedEnv[BOT_TOOLS_TOKEN_ENV]).toBe('token-for-bot-alpha')
    expect(unissuedEnv[ORCA_BOT_LOCAL_TOKEN_FILE_ENV]).toBeUndefined()
    await expect(stat(botLocalTokenFile(bot, userData))).rejects.toThrow()

    const preambleText = await readFile(
      join(userData, 'bot-terminal', 'bot-alpha', 'claude', 'preamble.md'),
      'utf8'
    )
    expect(preambleText).toContain('Test bot persona.')
    expect(preambleText).toContain('orca bot local-token issue')

    // 2. Issued local token + Codex: tokens go in profile TOML shell_environment_policy.set, not PTY env.
    await mkdir(join(userData, 'bot-local-tokens'), { recursive: true })
    await writeFile(botLocalTokenHashFile(bot, userData), 'deadbeef\n', 'utf8')
    await writeFile(botLocalTokenFile(bot, userData), 'local-secret\n', 'utf8')

    const codexEnv: Record<string, string> = { [ORCA_BOT_TERMINAL_ENV]: bot.id }
    const codexDelete: string[] = []
    const codexResult = await withBotTerminalLaunch(
      {
        args: { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId) },
        envToDelete: codexDelete,
        cwd: '/tmp/bot-alpha',
        preAdoptedStablePane: false,
        codexRuntime: 'host',
        expectedWslDistro: null,
        selectedCodexHomePath: codexHome,
        allowBotTerminal: true,
        getSettings: () => ({ allowLocalBotSurfaceWrites: true }),
        store: { getBots: () => [bot] }
      },
      {
        launchAgent: 'codex',
        command: 'codex',
        env: codexEnv,
        shell: 'posix',
        connectionId: undefined
      },
      makeDeps(userData, 'codex')
    )

    expect(codexResult?.command).toBe("codex '-p' 'orca-bot-bot-alpha'")
    expect(codexEnv[ORCA_BOT_TERMINAL_ENV]).toBeUndefined()
    expect(codexEnv[BOT_TOOLS_TOKEN_ENV]).toBeUndefined()
    expect(codexEnv[ORCA_BOT_LOCAL_TOKEN_FILE_ENV]).toBeUndefined()
    expect(codexDelete).toContain(ORCA_BOT_TERMINAL_ENV)

    const profileToml = await readFile(join(codexHome, 'orca-bot-bot-alpha.config.toml'), 'utf8')
    expect(parseToml(profileToml)).toMatchObject({
      developer_instructions: expect.stringContaining('Test bot persona.'),
      shell_environment_policy: {
        set: {
          [BOT_TOOLS_TOKEN_ENV]: 'token-for-bot-alpha',
          [ORCA_BOT_LOCAL_TOKEN_FILE_ENV]: botLocalTokenFile(bot, userData)
        }
      }
    })
  })

  it('omits local token when disabled and still launches when MCP loading fails', async () => {
    const userData = makeTempDir('orca-bot-launch-degraded-')
    const bot = makeBot('bot-alpha', 'Alpha', 'fw-alpha')
    await mkdir(join(userData, 'bot-local-tokens'), { recursive: true })
    await writeFile(botLocalTokenHashFile(bot, userData), 'deadbeef\n', 'utf8')
    await writeFile(botLocalTokenFile(bot, userData), 'local-secret\n', 'utf8')

    const env: Record<string, string> = { [ORCA_BOT_TERMINAL_ENV]: bot.id }
    const deps = makeDeps(userData, 'antigravity')
    deps.sessionMcpLaunchTools = async () => {
      throw new Error('broken bot-tools.json')
    }

    const result = await withBotTerminalLaunch(
      {
        args: { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId) },
        envToDelete: [],
        cwd: '/tmp/bot-alpha',
        preAdoptedStablePane: false,
        codexRuntime: 'host',
        expectedWslDistro: null,
        selectedCodexHomePath: null,
        allowBotTerminal: true,
        getSettings: () => ({ allowLocalBotSurfaceWrites: false }),
        store: { getBots: () => [bot] }
      },
      {
        launchAgent: 'antigravity',
        command: 'agy',
        env,
        shell: 'posix',
        connectionId: undefined
      },
      deps
    )

    expect(result?.command).toContain("'--add-dir'")
    expect(env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV]).toBeUndefined()
    expect(env[ORCA_BOT_TERMINAL_ENV]).toBeUndefined()
    const rule = await readFile(
      join(userData, 'bot-terminal', 'bot-alpha', 'agy', '.agents', 'rules', '10-orca-bot-01.md'),
      'utf8'
    )
    expect(rule).toContain('Allow local sessions to write items as a bot')
    expect(rule).toContain('Your own tools (MCP servers) are off')
  })

  it('reads SOUL/MEMORY and resolves MCP from canonical botHomeFolder even when spawn cwd is a subfolder', async () => {
    const userData = makeTempDir('orca-bot-canonical-home-')
    const bot = makeBot('bot-alpha', 'Alpha', 'fw-alpha')
    const expectedHome = botHomeFolder(bot)
    const readPaths: string[] = []
    let mcpFolder: string | undefined

    const deps = makeDeps(userData, 'claude')
    deps.fs = {
      readText: async (filePath) => {
        readPaths.push(filePath)
        return filePath.endsWith('SOUL.md') ? 'Canonical persona.' : null
      }
    }
    deps.sessionMcpLaunchTools = async (resolvedBot, _session, folder) => {
      mcpFolder = folder
      return {
        tools: await SessionMcpTools.for(
          { grant: async () => ({ origin: 'http://127.0.0.1:41234', token: 'tok' }) },
          { bot: resolvedBot ? { botId: resolvedBot.id, folder } : null, agent: 'claude' },
          {}
        ),
        launched: null
      }
    }

    await withBotTerminalLaunch(
      {
        args: { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId) },
        envToDelete: [],
        cwd: join(expectedHome, 'skills'),
        preAdoptedStablePane: false,
        codexRuntime: 'host',
        expectedWslDistro: null,
        selectedCodexHomePath: null,
        allowBotTerminal: true,
        store: { getBots: () => [bot] }
      },
      {
        launchAgent: 'claude',
        command: 'claude',
        env: { [ORCA_BOT_TERMINAL_ENV]: bot.id },
        shell: 'posix',
        connectionId: undefined
      },
      deps
    )

    expect(readPaths).toEqual([join(expectedHome, 'SOUL.md'), join(expectedHome, 'MEMORY.md')])
    expect(mcpFolder).toBe(expectedHome)
  })

  it('strips bot tokens when a refused saved resume falls back to a plain shell', () => {
    const spawnArgs = {
      command: 'claude --resume abc',
      launchAgent: 'claude' as const,
      launchConfig: { agentCommand: 'claude', agentArgs: '', agentEnv: { EXISTING: '1' } },
      env: {
        EXISTING: '1',
        KEEP_ME: 'ok',
        [BOT_TOOLS_TOKEN_ENV]: 'secret-relay-token',
        [ORCA_BOT_LOCAL_TOKEN_FILE_ENV]: '/tmp/bot-1.token',
        [ORCA_BOT_TERMINAL_ENV]: 'bot-alpha'
      }
    }

    dropAgentLaunch(spawnArgs)

    expect(spawnArgs.command).toBeUndefined()
    expect(spawnArgs.env).toEqual({ KEEP_ME: 'ok' })
  })

  it('preserves ORCA_BOT_TERMINAL when restarting a pane before any conversation id exists', () => {
    const preserved = preserveBotTerminalMarker(
      { agentEnv: { [ORCA_BOT_TERMINAL_ENV]: 'bot-alpha' } },
      {
        command: 'codex',
        env: { TERM: 'xterm-256color' },
        launchConfig: { agentCommand: 'codex', agentArgs: '', agentEnv: { TERM: 'xterm-256color' } }
      }
    )
    expect(preserved.env).toEqual({
      TERM: 'xterm-256color',
      [ORCA_BOT_TERMINAL_ENV]: 'bot-alpha'
    })
    expect(preserved.launchConfig?.agentEnv).toEqual({
      TERM: 'xterm-256color',
      [ORCA_BOT_TERMINAL_ENV]: 'bot-alpha'
    })

    const untouched = preserveBotTerminalMarker(undefined, { command: 'codex', env: { A: '1' } })
    expect(untouched).toEqual({ command: 'codex', env: { A: '1' } })
  })

  it('authorizes runtime lane only via main-internal allowBotTerminal, rejecting forged resumeOrigin=saved', async () => {
    const bot = makeBot('bot-alpha', 'Alpha', 'fw-alpha')
    const makeCtx = (overrides: Partial<RuntimePtySpawnArgs>) => {
      const ctx = createRuntimePtySpawnState(makeRuntimePtySpawnTestDeps(), {
        cols: 80,
        rows: 24,
        worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
        command: 'claude',
        launchAgent: 'claude',
        ...overrides
      })
      ctx.cwd = '/tmp/bot-alpha'
      ctx.launchCommand = 'claude'
      ctx.env = { [ORCA_BOT_TERMINAL_ENV]: bot.id }
      return ctx
    }

    // Forged caller-supplied resumeOrigin='saved' without main-internal allowBotTerminal is rejected.
    const forged = makeCtx({ resumeOrigin: 'saved' })
    await expect(buildRuntimePtySpawnOptions(forged)).rejects.toThrow(
      /only allowed from the Orca window or saved tab restore/i
    )

    // Trusted main-internal allowBotTerminal passes the lane check and proceeds to bot-store verification.
    const trusted = makeCtx({ allowBotTerminal: true })
    await expect(buildRuntimePtySpawnOptions(trusted)).rejects.toThrow(/bot store is unavailable/i)
  })

  it('wires allowBotTerminal and marker through desktop windowTab create and preserves them on fresh restartPane', async () => {
    const fixture = await setupMainOwnedWorkspace()
    const { runtime } = fixture
    const spawned: {
      allowBotTerminal?: true
      env?: Record<string, string>
      launchConfig?: { agentEnv?: Record<string, string> }
    }[] = []
    let nextId = 0
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: spawn, write, kill and getForegroundProcess are the controller calls create and restartPane make.
    runtime.setPtyController({
      spawn: async (opts: {
        tabId?: string
        leafId?: string
        launchAgent?: 'codex'
        allowBotTerminal?: true
        env?: Record<string, string>
        launchConfig?: {
          agentCommand: string
          agentArgs: string
          agentEnv?: Record<string, string>
        }
      }) => {
        spawned.push({
          allowBotTerminal: opts.allowBotTerminal,
          env: opts.env,
          launchConfig: opts.launchConfig
        })
        const id = `pty-bot-${++nextId}`
        if (opts.tabId && opts.leafId) {
          fixture.bindPane(opts.tabId, opts.leafId, id)
        }
        return { id, launchAgent: opts.launchAgent, launchConfig: opts.launchConfig }
      },
      write: () => true,
      kill: () => true,
      getForegroundProcess: async () => null
    } as never)
    vi.spyOn(runtime, 'resolveTerminalWorkspaceLaunchScope').mockResolvedValue({
      id: WORKTREE_ID,
      path: REPO.path,
      connectionId: null,
      repo: null,
      folderWorkspace: null
    })

    const create = TERMINAL_LIFECYCLE_METHODS.find((method) => method.name === 'terminal.create')!
    const tabId = 'tab-bot-term'
    const leafId = '77777777-7777-4777-8777-777777777777'
    const markerEnv = { [ORCA_BOT_TERMINAL_ENV]: 'bot-alpha' }
    const launchConfig = { agentCommand: 'codex', agentArgs: '', agentEnv: markerEnv }

    // 1. Desktop windowTab create reaches spawn with allowBotTerminal and marker.
    const windowParams = create.params!.parse({
      worktree: `id:${WORKTREE_ID}`,
      windowTab: true,
      tabId,
      leafId,
      command: 'codex',
      launchAgent: 'codex',
      env: markerEnv,
      launchConfig,
      tabCreate: {
        type: 'createTerminalTab',
        workspace: WORKTREE_ID,
        tabId,
        leafId,
        creation: { launchAgent: 'codex' }
      }
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: terminal.create reads runtime and caller from its context.
    await create.handler(windowParams, { runtime, caller: { kind: 'desktop' } } as never)

    expect(spawned).toHaveLength(1)
    expect(spawned[0]?.allowBotTerminal).toBe(true)
    expect(spawned[0]?.env?.[ORCA_BOT_TERMINAL_ENV]).toBe('bot-alpha')

    // 2. restartPane with no conversation yet preserves the marker and allowBotTerminal.
    const paneKey = `${tabId}:${leafId}`
    const restartCommand = {
      type: 'restartPane' as const,
      workspace: WORKTREE_ID,
      tabId,
      paneKey,
      launchAgent: 'codex' as const
    }
    const restartRun = runtime['layoutCommandRun'](restartCommand)
    expect(restartRun?.stopBeforeWrite?.(['pty-bot-1'])).toBe(true)
    fixture.bindPane(tabId, leafId, '')
    await runtime['startLayoutCommandPane'](restartCommand, {
      worktreeId: WORKTREE_ID,
      tabId,
      leafId
    })

    expect(spawned).toHaveLength(2)
    expect(spawned[1]?.allowBotTerminal).toBe(true)
    expect(spawned[1]?.env?.[ORCA_BOT_TERMINAL_ENV]).toBe('bot-alpha')
    expect(spawned[1]?.launchConfig?.agentEnv?.[ORCA_BOT_TERMINAL_ENV]).toBe('bot-alpha')

    // 3. Non-window RPC terminal.create rejects marker in env or planted in launchConfig.agentEnv.
    const plantedParams = create.params!.parse({
      worktree: `id:${WORKTREE_ID}`,
      command: 'codex',
      launchAgent: 'codex',
      launchConfig
    })
    await expect(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: non-window RPC create reads runtime from context.
      create.handler(plantedParams, { runtime } as never)
    ).rejects.toThrow(/only allowed from the Orca window or saved tab restore/i)
  })
})
