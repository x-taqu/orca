import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { SessionMcpTools } from '../../mcp-servers/session-mcp-tools'
import { BOT_TOOLS_TOKEN_ENV } from '../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { ORCA_BOT_LOCAL_TOKEN_FILE_ENV } from '../../../shared/bots/bot-local-token'
import {
  buildCodexBotTerminalProfileToml,
  deliverBotTerminalCli,
  hasCodexProfileFlag
} from './bot-terminal-cli-delivery'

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

async function makeBotTools(agent: 'claude' | 'antigravity' | 'codex'): Promise<SessionMcpTools> {
  return SessionMcpTools.for(
    {
      grant: async () => ({
        origin: 'http://127.0.0.1:43123',
        token: 'relay-secret-token'
      })
    },
    { bot: { botId: 'bot-1', folder: '/tmp/bot-home' }, agent },
    {
      own: [
        {
          name: 'relay_tool',
          url: 'https://example.test/mcp',
          credential: 'cred-1'
        },
        {
          name: 'stdio_tool',
          command: 'node',
          args: ['server.js'],
          env: { TOOL_MODE: 'demo' }
        },
        {
          name: 'colliding_stdio',
          url: 'https://example.test/collide',
          credential: 'cred-2'
        }
      ]
    }
  )
}

describe('buildCodexBotTerminalProfileToml', () => {
  it('round-trips Japanese, newlines, quotes, backslashes, MCP servers, and token env policy through smol-toml', async () => {
    const tools = await makeBotTools('codex')
    const instructions = [
      'あなたはテスト用ボットです。',
      '引用符: "double" と \'single\' と """triple"""',
      'パス: C:\\Users\\demo\\notes\\file.txt',
      '改行の次の行。'
    ].join('\n')
    const localTokenPath = 'C:\\Users\\demo\\AppData\\Roaming\\orca\\bot-local-tokens\\bot-1.token'

    const toml = buildCodexBotTerminalProfileToml({
      instructions,
      tools,
      ownerStdioNames: new Set(['colliding_stdio']),
      localTokenFile: localTokenPath
    })
    expect(parseToml(toml)).toEqual({
      developer_instructions: instructions,
      mcp_servers: {
        relay_tool: {
          url: 'http://127.0.0.1:43123/bot-tools/cred-1/mcp',
          http_headers: { authorization: 'Bearer relay-secret-token' }
        },
        stdio_tool: {
          command: 'node',
          args: ['server.js'],
          env: { TOOL_MODE: 'demo' }
        }
      },
      shell_environment_policy: {
        set: {
          [BOT_TOOLS_TOKEN_ENV]: 'relay-secret-token',
          [ORCA_BOT_LOCAL_TOKEN_FILE_ENV]: localTokenPath
        }
      }
    })
  })
})

describe('deliverBotTerminalCli', () => {
  it('rejects Codex launch when -p or --profile is already present in the command', async () => {
    const userData = makeTempDir('orca-codex-profile-conflict-ud-')
    const codexHome = makeTempDir('orca-codex-profile-conflict-home-')
    const tools = await makeBotTools('codex')

    expect(hasCodexProfileFlag('codex -p custom', 'posix')).toBe(true)
    expect(hasCodexProfileFlag('codex --profile=custom', 'posix')).toBe(true)
    expect(hasCodexProfileFlag('codex -- -p not-a-flag', 'posix')).toBe(false)

    await expect(
      deliverBotTerminalCli({
        agent: 'codex',
        botId: 'bot-1',
        buildPreamble: () => 'hello',
        tools,
        localTokenFile: null,
        command: 'codex -p existing',
        shell: 'posix',
        env: {},
        envToDelete: [],
        cwd: '/tmp/bot-home',
        selectedCodexHomePath: codexHome,
        userDataPath: userData
      })
    ).rejects.toThrow(/profile/i)
  })

  it('delivers Claude flags with = joining, without --strict-mcp-config, and respects org refusal', async () => {
    const userData = makeTempDir('orca-claude-delivery-')
    const tools = await makeBotTools('claude')
    const env: Record<string, string> = {}
    const envToDelete: string[] = [BOT_TOOLS_TOKEN_ENV]

    const allowed = await deliverBotTerminalCli(
      {
        agent: 'claude',
        botId: 'bot-1',
        buildPreamble: (off) => (off ? `BASE\nOFF:${off}` : 'BASE'),
        tools,
        localTokenFile: '/tmp/bot-1.token',
        command: 'claude --model sonnet',
        shell: 'posix',
        env,
        envToDelete,
        cwd: '/tmp/bot-home',
        selectedCodexHomePath: null,
        userDataPath: userData
      },
      { claudeRefusesMcpConfig: async () => false }
    )

    expect(allowed.command).toContain('--append-system-prompt-file=')
    expect(allowed.command).toContain('--mcp-config=')
    expect(allowed.command).not.toContain('--strict-mcp-config')
    expect(env[BOT_TOOLS_TOKEN_ENV]).toBe('relay-secret-token')
    expect(env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV]).toBe('/tmp/bot-1.token')
    expect(env.NO_PROXY).toContain('127.0.0.1')
    expect(envToDelete).not.toContain(BOT_TOOLS_TOKEN_ENV)

    const mcpText = await readFile(
      join(userData, 'bot-terminal', 'bot-1', 'claude', 'mcp.json'),
      'utf8'
    )
    expect(JSON.parse(mcpText)).toMatchObject({
      mcpServers: {
        relay_tool: {
          headers: { authorization: `Bearer \${${BOT_TOOLS_TOKEN_ENV}}` }
        }
      }
    })

    // When org settings refuse --mcp-config, omit it and note tools are off in preamble.
    const refusedEnv: Record<string, string> = {}
    const refused = await deliverBotTerminalCli(
      {
        agent: 'claude',
        botId: 'bot-1',
        buildPreamble: (off) => (off ? `BASE\nOFF:${off}` : 'BASE'),
        tools,
        localTokenFile: null,
        command: 'claude',
        shell: 'posix',
        env: refusedEnv,
        envToDelete: [],
        cwd: '/tmp/bot-home',
        selectedCodexHomePath: null,
        userDataPath: userData
      },
      { claudeRefusesMcpConfig: async () => true }
    )
    expect(refused.command).toContain('--append-system-prompt-file=')
    expect(refused.command).not.toContain('--mcp-config')
    const preamble = await readFile(
      join(userData, 'bot-terminal', 'bot-1', 'claude', 'preamble.md'),
      'utf8'
    )
    expect(preamble).toContain('OFF:')
    expect(refusedEnv[BOT_TOOLS_TOKEN_ENV]).toBe('relay-secret-token')
  })

  it('delivers Antigravity --add-dir with literal-token mcp_config.json and PTY env tokens', async () => {
    const userData = makeTempDir('orca-agy-delivery-')
    const tools = await makeBotTools('antigravity')
    const env: Record<string, string> = {}
    const envToDelete: string[] = []

    const result = await deliverBotTerminalCli({
      agent: 'antigravity',
      botId: 'bot-1',
      buildPreamble: () => 'Bot instructions for agy',
      tools,
      localTokenFile: '/tmp/bot-1.token',
      command: 'agy --model gemini',
      shell: 'posix',
      env,
      envToDelete,
      cwd: '/tmp/bot-home',
      selectedCodexHomePath: null,
      userDataPath: userData
    })

    expect(result.command).toContain('--add-dir')
    expect(env[BOT_TOOLS_TOKEN_ENV]).toBe('relay-secret-token')
    expect(env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV]).toBe('/tmp/bot-1.token')
    expect(env.NO_PROXY).toContain('127.0.0.1')

    const mcpText = await readFile(
      join(userData, 'bot-terminal', 'bot-1', 'agy', '.agents', 'mcp_config.json'),
      'utf8'
    )
    expect(JSON.parse(mcpText)).toMatchObject({
      mcpServers: {
        relay_tool: {
          url: 'http://127.0.0.1:43123/bot-tools/cred-1/mcp?normalize=array-items',
          headers: { authorization: 'Bearer relay-secret-token' }
        }
      }
    })
  })
})
