// The bot-wide memory policy: Orca's own handling by default, and each part of it the owner can hand
// back to the bot's own files under 'custom'.
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { botConnectedChatApps } from '../../../shared/connectors/chat-app-registry'
import { makeTestBot } from '../bot.test-fixture'
import { botRulesBlock } from '../bot-preamble'
import { BOT_SHELL_QUOTING, isGeneratedAgentsText } from '../bot-home-memory-policy'
import { generatedBotHomeFiles, writeBotHome } from '../bot-home'
import { createBotMemoryJournal } from '../bot-memory-journal-runtime'
import { readdGuard } from '../bot-memory-readd-guard'
import { createBotMemoryRecord, tagBotMemoryFile } from '../bot-memory-record'
import { createBotTurnContext } from '../bot-turn-context'
import {
  collectExtraMemoryContextUpdates,
  journalAppendDisabled,
  ORCA_BOT_MEMORY_POLICY,
  resolveBotMemoryPolicy,
  runPostTurnMemoryReview,
  setBotMemoryHooks,
  setBotMemoryPolicySettingsSource
} from './bot-memory-policy'

const FOLDER = '/home/me/.orca/bots/scout'
const MEMORY = join(FOLDER, 'MEMORY.md')
const AGENTS = join(FOLDER, 'AGENTS.md')
const JOURNAL = join(FOLDER, 'memory', 'journal', '2026-11.md')
const CLOSED_AT = new Date(2026, 10, 21, 15, 0).getTime()
const WHERE = { botId: 'bot-1', folder: FOLDER, sessionId: 's1' }

/** The owner's settings as a host holds them; null is a host that never set them. */
let ownerSettings: Parameters<typeof resolveBotMemoryPolicy>[0] = null
const custom = (flags: Record<string, boolean> = {}) => {
  ownerSettings = {
    botMemoryManagementMode: 'custom',
    botMemoryAllowDirectEdit: true,
    botMemoryPreserveAgentsMd: true,
    botMemoryDisableJournalAppend: true,
    ...flags
  }
}

setBotMemoryPolicySettingsSource(() => ownerSettings)
afterEach(() => {
  ownerSettings = null
  setBotMemoryHooks(null)
})

function homeFs(files: Record<string, string> = {}) {
  const written = new Map(Object.entries(files))
  return {
    written,
    readText: async (path: string) => written.get(path) ?? null,
    readBytes: async () => null,
    listNames: async () => [...written.keys()],
    statFile: async () => null,
    fileMissing: async (path: string) => !written.has(path),
    writeBytes: async () => {},
    replaceBytes: async () => {},
    writeText: async (path: string, text: string, options?: { exclusive?: boolean }) => {
      if (options?.exclusive && written.has(path)) {
        return false
      }
      written.set(path, text)
      return true
    },
    replaceText: async (path: string, expected: string, text: string) =>
      written.get(path) === expected && (written.set(path, text), true),
    reserveDirectory: async () => true,
    makeDirectory: async () => {},
    removeTree: async () => {}
  }
}

const said = (): AgentJournalMessageItem => ({
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'go' }]
})

/** A launched chat; `bot` is what this host has now, as the wiring's does. */
function launchTurn(
  fs: ReturnType<typeof homeFs>,
  /** The files its agent's launch prompt carried; the default matches a home with neither file. */
  launched: { soul: string | null; memory: string | null } = { soul: null, memory: null },
  options: { agent?: 'claude' | 'codex'; bot?: ReturnType<typeof makeTestBot> } = {}
) {
  const agent = options.agent ?? 'claude'
  const bot = options.bot ?? null
  const block = bot ? botRulesBlock(agent, bot, botConnectedChatApps(bot)) : '## Rules\n\n- one'
  const turn = createBotTurnContext(
    fs,
    undefined,
    undefined,
    undefined,
    createBotMemoryRecord(fs),
    undefined,
    undefined,
    undefined,
    () => bot
  )
  turn.launched(
    's1',
    'bot-1',
    FOLDER,
    launched,
    true,
    {
      block,
      agent,
      name: 'Scout',
      delivered: true,
      recorded: null,
      rebuilt: false
    },
    false
  )
  return turn
}

describe('resolveBotMemoryPolicy', () => {
  it('leaves every bot on Orca’s own handling unless the owner chose custom', () => {
    expect(resolveBotMemoryPolicy(undefined)).toEqual(ORCA_BOT_MEMORY_POLICY)
    expect(
      resolveBotMemoryPolicy({
        botMemoryAllowDirectEdit: true,
        botMemoryPreserveAgentsMd: true,
        botMemoryDisableJournalAppend: true
      })
    ).toEqual(ORCA_BOT_MEMORY_POLICY)
  })

  it('turns on only the flags a custom setup set', () => {
    expect(
      resolveBotMemoryPolicy({ botMemoryManagementMode: 'custom', botMemoryPreserveAgentsMd: true })
    ).toEqual({ allowDirectEdit: false, preserveAgentsMd: true, disableJournalAppend: false })
  })
})

describe('MEMORY.md at a turn end', () => {
  const before = '- one\n- two\n'
  const written = '- one\n- three\n'

  it('puts back a removed line and tags a new one as Orca does by default', async () => {
    const fs = homeFs({ [MEMORY]: written })
    const tagged = await tagBotMemoryFile(fs, FOLDER, before, async () => 'Slack, Dana')
    expect(tagged?.text).toBe('- one\n- two\n- three · from: Slack, Dana\n')
    expect(fs.written.get(MEMORY)).toBe(tagged?.text)
  })

  it('keeps the file as the bot wrote it: no put-back and no `· from:` tag', async () => {
    custom()
    const fs = homeFs({ [MEMORY]: written })
    const tagged = await tagBotMemoryFile(fs, FOLDER, before, async () => 'Slack, Dana')
    expect(tagged?.text).toBe(written)
    expect(tagged?.kept).toEqual({ added: [], removed: [] })
    expect(fs.written.get(MEMORY)).toBe(written)
  })
})

describe('AGENTS.md', () => {
  const mine = 'my own rules\n'
  const bot = (): ReturnType<typeof makeTestBot> => makeTestBot({ name: 'Scout' })
  const agentsOf = (): string =>
    generatedBotHomeFiles(bot()).find(({ path }) => path === 'AGENTS.md')?.text ?? ''

  it('is rewritten by Orca by default', async () => {
    const fs = homeFs({ [AGENTS]: mine })
    await writeBotHome(fs, FOLDER, bot())
    expect(fs.written.get(AGENTS)).toContain('You are Scout')
  })

  it('keeps a hand-written AGENTS.md when preserved, and still writes a first one', async () => {
    custom()
    const kept = homeFs({ [AGENTS]: mine })
    await writeBotHome(kept, FOLDER, bot())
    expect(kept.written.get(AGENTS)).toBe(mine)
    // CLAUDE.md and bot.json stay Orca's, and a bot without an AGENTS.md still gets one.
    expect(kept.written.get(join(FOLDER, 'CLAUDE.md'))).toBe('@AGENTS.md\n')
    expect(kept.written.has(join(FOLDER, 'bot.json'))).toBe(true)
    const first = homeFs()
    await writeBotHome(first, FOLDER, bot())
    expect(first.written.get(AGENTS)).toContain('You are Scout')
  })

  it('follows the settings while the text is still exactly what Orca wrote', async () => {
    // A bot left on the generated text, now on a custom setup that preserves AGENTS.md.
    const untouched = homeFs({ [AGENTS]: generatedBotHomeFiles(bot())[0].text })
    custom()
    await writeBotHome(untouched, FOLDER, bot())
    expect(untouched.written.get(AGENTS)).toBe(agentsOf())
    // An edited one is the owner's, whichever way the settings move.
    const withMine = `${agentsOf()}more of mine\n`
    const edited = homeFs({ [AGENTS]: withMine })
    await writeBotHome(edited, FOLDER, bot())
    expect(edited.written.get(AGENTS)).toBe(withMine)
  })

  it('tells a bot to edit MEMORY.md directly when direct edits are allowed', () => {
    expect(agentsOf()).toContain('bot memory forget --fact')
    custom()
    expect(agentsOf()).toContain('Edit or remove lines in MEMORY.md directly.')
  })

  it('follows the settings when the file is still the text generated by v1.4.315', async () => {
    const legacyV1_4_315 = [
      '# Scout',
      '',
      'You are Scout, a bot that runs in Orca. This folder is your home.',
      '',
      '- SOUL.md says who you are and how you work. Change it only when your owner asks.',
      '- MEMORY.md is your memory: one line per fact, details in memory/<topic>.md.',
      `- Keep it current: date new lines, never store secrets. Remove or replace a line with \`orca bot memory forget --fact '<its words>'\` (single quotes, so the shell runs nothing in them; ${BOT_SHELL_QUOTING}); a line taken out any other way is put back.`,
      '',
      'Orca writes this file, CLAUDE.md and bot.json; edits to them are replaced.',
      ''
    ].join('\n')
    expect(isGeneratedAgentsText(bot(), legacyV1_4_315)).toBe(true)

    custom()
    const untouched = homeFs({ [AGENTS]: legacyV1_4_315 })
    await writeBotHome(untouched, FOLDER, bot())
    expect(untouched.written.get(AGENTS)).toBe(agentsOf())
  })
})

describe('the item journal', () => {
  function journal() {
    const fs = homeFs()
    let now = CLOSED_AT + 60_000
    const running = createBotMemoryJournal({
      bots: () => [makeTestBot({ id: 'bot-1' })],
      closedItems: async () => [
        { number: 1, title: 'Ship it', status: 'done', links: [], closedAt: CLOSED_AT }
      ],
      folder: () => FOLDER,
      serialize: async (_botId, step) => step(),
      fs,
      now: () => now
    })
    return {
      fs,
      /** A pass now, then another `advanceMs` later: what a mode switch would find. */
      pass: async (advanceMs = 0): Promise<void> => {
        now += advanceMs
        running.itemsChanged(['bot-1'])
        await running.settled()
      }
    }
  }

  it('appends the closed item by default', async () => {
    const { fs, pass } = journal()
    await pass()
    expect(fs.written.get(JOURNAL)).toContain('Ship it')
  })

  it('appends nothing while disabled, and never catches up once it is back on', async () => {
    const { fs, pass } = journal()
    custom({ botMemoryDisableJournalAppend: true })
    await pass()
    expect(fs.written.has(JOURNAL)).toBe(false)
    // Orca's own again: the close before the switch is already behind the watermark.
    ownerSettings = null
    await pass(10 * 60_000)
    expect(fs.written.has(JOURNAL)).toBe(false)
  })
})

describe('the prompt', () => {
  const direct = 'Edit or remove lines directly in MEMORY.md.'

  it('carries the direct-edit rule under a custom setup, and Orca’s own otherwise', () => {
    expect(botRulesBlock('claude')).toContain('bot memory forget --fact')
    expect(botRulesBlock('claude')).not.toContain(direct)
    custom()
    expect(botRulesBlock('claude')).toContain(direct)
    expect(botRulesBlock('claude')).not.toContain('bot memory forget --fact')
    // The cache keeps the two policies apart, whichever is built first.
    ownerSettings = null
    expect(botRulesBlock('claude')).not.toContain(direct)
  })
})

describe('the tidy-up guard', () => {
  it('never runs for a file the bot owns', async () => {
    const fs = { ...homeFs(), statFile: async () => ({ size: 0, mtimeMs: 0 }) }
    const record = createBotMemoryRecord(fs)
    const where = { botId: 'bot-1', folder: FOLDER }
    // On the tidy-up pilot it would guard the file; only the policy decides.
    expect(await readdGuard(fs, where, record, [])).toBeTypeOf('function')
    custom()
    expect(await readdGuard(fs, where, record, [])).toBeUndefined()
  })
})

describe('the hooks', () => {
  it('do nothing until a build installs one, then run with the bot and turn they are for', async () => {
    const calls: string[] = []
    expect(collectExtraMemoryContextUpdates(WHERE)).toEqual([])
    setBotMemoryHooks({
      collectExtraMemoryContextUpdates: ({ botId }) => (calls.push(botId), ['extra']),
      runPostTurnMemoryReview: async ({ sessionId, outcome }) => {
        calls.push(`${sessionId}:${outcome ?? 'unknown'}`)
      }
    })
    expect(collectExtraMemoryContextUpdates(WHERE)).toEqual(['extra'])
    await runPostTurnMemoryReview(WHERE)
    expect(calls).toEqual(['bot-1', 's1:unknown'])
  })

  it('ride a turn’s context as extra updates', async () => {
    const fs = homeFs({ [MEMORY]: '- one\n' })
    setBotMemoryHooks({ collectExtraMemoryContextUpdates: () => ['memory/notes.md: more'] })
    const turn = launchTurn(fs)
    fs.written.set(MEMORY, '- one\n- two\n')
    expect((await turn.plan('s1', said()))?.text).toContain('memory/notes.md: more')
  })

  it('never fail a turn, and drop blank lines a hook returns', async () => {
    const fs = homeFs({ [MEMORY]: '- one\n' })
    setBotMemoryHooks({
      collectExtraMemoryContextUpdates: () => {
        throw new Error('context hook down')
      },
      runPostTurnMemoryReview: () => {
        throw new Error('review hook down')
      }
    })
    expect(collectExtraMemoryContextUpdates(WHERE)).toEqual([])
    await expect(runPostTurnMemoryReview(WHERE)).resolves.toBeUndefined()
    const turn = launchTurn(fs)
    fs.written.set(MEMORY, '- one\n- two\n')
    expect((await turn.plan('s1', said()))?.text).toContain('- one')
    setBotMemoryHooks({ collectExtraMemoryContextUpdates: () => ['', '   ', 'real'] })
    expect(collectExtraMemoryContextUpdates(WHERE)).toEqual(['real'])
  })
})

describe('a running chat', () => {
  it('is sent the new Rules when the memory policy changes mid-chat', async () => {
    const memory = '- one\n'
    const fs = homeFs({ [MEMORY]: memory })
    const bot = makeTestBot({ name: 'Scout', agent: 'claude' })
    const turn = launchTurn(fs, { soul: null, memory }, { bot })
    const before = await turn.plan('s1', said())
    expect(before?.text ?? '').not.toContain('[Orca rules update:')
    before?.given({ instructionsRecorded: true })
    custom()
    const plan = await turn.plan('s1', said())
    expect(plan?.text).toContain('[Orca rules update:')
    expect(plan?.text).toContain('Edit or remove lines directly in MEMORY.md.')
    // Its agent has the block now, so the next turn sends nothing more.
    plan?.given({ instructionsRecorded: true })
    expect((await turn.plan('s1', said()))?.text ?? '').not.toContain('[Orca rules update:')
  })
})

describe('a chat running on another agent', () => {
  it('is sent no rules update in Orca’s own mode when its own agent’s block is unchanged', async () => {
    const memory = '- one\n'
    const fs = homeFs({ [MEMORY]: memory })
    // The bot's own agent is claude; this chat runs on codex, whose block is the one it launched with.
    const bot = makeTestBot({ name: 'Scout', agent: 'claude' })
    const codex = botRulesBlock('codex', bot, botConnectedChatApps(bot))
    const turn = launchTurn(fs, { soul: null, memory }, { agent: 'codex', bot })
    expect((await turn.plan('s1', said()))?.text ?? '').not.toContain('[Orca rules update:')
    // The same turn with the bot's own agent's block would look like a change and be sent.
    expect(botRulesBlock('claude', bot, botConnectedChatApps(bot))).not.toBe(codex)
  })
})

describe('a custom setup only where the owner turned it on', () => {
  it('restores the other parts to Orca’s own when their switches are off', async () => {
    custom({ botMemoryAllowDirectEdit: false, botMemoryPreserveAgentsMd: false })
    const fs = homeFs({ [MEMORY]: '- one\n- three\n', [AGENTS]: 'mine\n' })
    const tagged = await tagBotMemoryFile(fs, FOLDER, '- one\n- two\n', async () => null)
    expect(tagged?.text).toContain('- two')
    await writeBotHome(fs, FOLDER, makeTestBot({ name: 'Scout' }))
    expect(fs.written.get(AGENTS)).toContain('You are Scout')
    // The journal stays off: that switch is still on.
    expect(journalAppendDisabled()).toBe(true)
  })
})
