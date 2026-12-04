// `orca bot item` writes present a bot's local token only when `ORCA_BOT_LOCAL_TOKEN_FILE` names it:
// no bot home, and no inherited launch token, is read as one. A named file that is missing or empty is
// reported with its path, never silently skipped.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCA_BOT_LOCAL_TOKEN_FILE_ENV } from '../../shared/bots/bot-local-token'
import type { HandlerContext } from '../dispatch/dispatch'
import { BOT_ITEM_HANDLERS } from './bot-items'

const requests = vi.hoisted(() => new Array<Record<string, unknown>>())

vi.mock('./bot', () => ({
  findBot: async (_client: unknown, selector: string) => ({ id: `id-${selector}`, name: selector }),
  callBots: async (_client: unknown, _method: string, params: Record<string, unknown>) => {
    requests.push(params)
    return { result: { item: { number: 1 }, links: [] } }
  }
}))
vi.mock('../output/command-result-output', () => ({ printResult: () => {} }))

/** A client that is local unless a test says otherwise. */
function context(cwd: string, remote = false): HandlerContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the write handlers read only isRemote and call.
  const client = {
    isRemote: remote,
    call: async (_method: string, params: Record<string, unknown>) => {
      requests.push(params)
      return { result: { item: { number: 1 }, links: [] } }
    }
  } as unknown as HandlerContext['client']
  return { flags: new Map([['title', 'From a voice session']]), client, cwd, json: true }
}

async function add(cwd: string, remote = false): Promise<void> {
  await BOT_ITEM_HANDLERS['bot item add']!(context(cwd, remote))
}

describe('orca bot item add local token', () => {
  let root: string

  beforeEach(async () => {
    requests.length = 0
    root = await mkdtemp(join(tmpdir(), 'orca-cli-bot-token-'))
    delete process.env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV]
  })

  afterEach(async () => {
    delete process.env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV]
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  })

  it('sends no token when the variable names nothing, even with a token file in the folder', async () => {
    await writeFile(join(root, '.orca-bot-token'), 'home-token\n', 'utf8')
    await add(root)
    expect(requests[0]).not.toHaveProperty('botToken')
  })

  it('sends no inherited launch token when the variable names nothing', async () => {
    vi.stubEnv('ORCA_BOT_TOOLS_TOKEN', 'launch-token')
    await add(root)
    expect(requests[0]).not.toHaveProperty('botToken')
  })

  it('reads the token file the variable names, from any folder', async () => {
    const tokenFile = join(root, 'shared.token')
    await writeFile(tokenFile, 'named-token\n', 'utf8')
    process.env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV] = tokenFile
    await add(root)
    expect(requests[0]).toMatchObject({ botToken: 'named-token', title: 'From a voice session' })
  })

  it('names the path and reason when the named file is missing or empty', async () => {
    const missing = join(root, 'missing.token')
    process.env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV] = missing
    await expect(add(root)).rejects.toThrow(
      new RegExp(`${ORCA_BOT_LOCAL_TOKEN_FILE_ENV} names .*missing\\.token.*could not be read`)
    )

    const empty = join(root, 'empty.token')
    await writeFile(empty, '  \n', 'utf8')
    process.env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV] = empty
    await expect(add(root)).rejects.toThrow(/empty/)
  })

  it('never reads the named file for a remote environment', async () => {
    const tokenFile = join(root, 'shared.token')
    await writeFile(tokenFile, 'named-token\n', 'utf8')
    process.env[ORCA_BOT_LOCAL_TOKEN_FILE_ENV] = tokenFile
    await add(root, true)
    expect(requests[0]).not.toHaveProperty('botToken')
  })
})
