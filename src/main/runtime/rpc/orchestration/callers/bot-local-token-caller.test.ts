// `bots.localToken.issue|revoke` through the real dispatcher: a call carrying an Orca session id is
// resolved to that session and then refused, so a bot's own CLI can never mint or end any bot's token.
// This is the whole point of registering both methods for session-caller resolution on each side; with
// either side missing, the host reads the call as the owner's and lets it through.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type * as ProfilePathsModule from '../../../../orca-profiles/profile-storage-paths'
import { BOT_LOCAL_TOKEN_METHOD_NAMES } from '../../../../../shared/bots/bot-local-token'
import { BOT_RPC_METHODS } from '../../methods/bot-rpc-methods'
import { makeTestBot } from '../../../../bots/bot.test-fixture'
import {
  botLocalTokenFile,
  botLocalTokenHashFile,
  issueLocalBotToken
} from '../../../../bots/bot-local-token'
import type { RpcDispatchStreamingOptions } from '../../dispatch/dispatcher-stream-options'
import { RpcDispatcher } from '../../dispatcher'
import { createSessionCallerHarness, orchestrationRequest, SESSION_X } from './session.test-fixture'

const HOME = '11111111-1111-4111-8111-111111111111'
const BOT_ID = 'bot-1'

const hostRef = vi.hoisted((): { current: object | null } => ({ current: null }))
vi.mock(
  '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry',
  () => ({
    getStructuredAgentSessionHost: () => hostRef.current,
    onStructuredAgentSessionHostChanged: () => () => {}
  })
)

const profileBox = vi.hoisted(() => ({ directory: '' }))
vi.mock('../../../../orca-profiles/profile-storage-paths', async (actual) => ({
  ...(await actual<typeof ProfilePathsModule>()),
  getProfileUserDataPath: () => profileBox.directory
}))

type IssueResult = { botId: string; tokenFile: string }

/** A saved hash: 64 lowercase hex digits. */
const HASH_FILE = new RegExp('^[0-9a-f]{64}$')

describe.each(BOT_LOCAL_TOKEN_METHOD_NAMES)('%s through the dispatcher', (methodName) => {
  let h: ReturnType<typeof createSessionCallerHarness>
  let dispatcher: RpcDispatcher
  let profile: string

  beforeEach(async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    profile = await mkdtemp(join(tmpdir(), 'orca-profile-'))
    profileBox.directory = profile
    h = createSessionCallerHarness(hostRef)
    const bot = makeTestBot({ id: BOT_ID, name: 'Scout', chatSessionId: HOME })
    vi.spyOn(h.runtime.bots, 'list').mockReturnValue([bot])
    vi.spyOn(h.runtime.bots, 'enabled').mockReturnValue(true)
    vi.spyOn(h.runtime.bots, 'assertEnabled').mockImplementation(() => {})
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only getSettings from the store.
    vi.spyOn(h.runtime, 'requireStore').mockReturnValue({
      getSettings: () => ({ allowLocalBotSurfaceWrites: true })
    } as ReturnType<ReturnType<typeof createSessionCallerHarness>['runtime']['requireStore']>)
    dispatcher = new RpcDispatcher({ runtime: h.runtime, methods: BOT_RPC_METHODS })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    h.close()
    await rm(profile, { recursive: true, force: true })
  })

  /** What the real CLI sends: the method, its bot, and the session id from its environment. */
  const call = (options: { sessionId?: string } = {}) =>
    dispatcher.dispatch(orchestrationRequest(methodName, { botId: BOT_ID }, options))

  it('refuses a bot chat’s own CLI instead of minting or ending a token', async () => {
    // A token already exists, so a revoke would otherwise leave a visible trail.
    const existing = await issueLocalBotToken({ id: BOT_ID })
    const response = await call({ sessionId: SESSION_X })
    expect(response).toMatchObject({
      ok: false,
      error: { message: expect.stringMatching(/Only your owner issues or revokes/) }
    })
    // Nothing was minted or removed: both files still hold what the owner's issue wrote.
    await expect(readFile(existing.tokenFile, 'utf8')).resolves.toContain(existing.token)
    const savedHash = await readFile(existing.hashFile, 'utf8')
    expect(savedHash.trim()).toMatch(HASH_FILE)
  })

  it('still answers the owner’s own CLI, which carries no session id', async () => {
    const response = await call()
    expect(response).toMatchObject({ ok: true, result: { botId: BOT_ID } })
    // The owner's issue wrote the token file; its revoke is the call that removed it.
    if (!response.ok) {
      throw new Error(`expected the owner's call to succeed, got ${JSON.stringify(response)}`)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the local-token issue answers with exactly this result.
    const { tokenFile } = response.result as IssueResult
    const read = readFile(tokenFile, 'utf8')
    await (methodName === 'bots.localToken.issue'
      ? expect(read).resolves.toMatch(/\S/)
      : expect(read).rejects.toThrow())
  })
})

describe('a local-token method refuses a paired client too', () => {
  it.each(BOT_LOCAL_TOKEN_METHOD_NAMES)('never lets a phone run %s', async (methodName) => {
    const profile = await mkdtemp(join(tmpdir(), 'orca-profile-'))
    profileBox.directory = profile
    const h = createSessionCallerHarness(hostRef)
    try {
      vi.spyOn(h.runtime.bots, 'list').mockReturnValue([makeTestBot({ id: BOT_ID, name: 'Scout' })])
      vi.spyOn(h.runtime.bots, 'enabled').mockReturnValue(true)
      vi.spyOn(h.runtime.bots, 'assertEnabled').mockImplementation(() => {})
      const dispatcher = new RpcDispatcher({ runtime: h.runtime, methods: BOT_RPC_METHODS })
      const response = await dispatcher.dispatch(
        orchestrationRequest(methodName, { botId: BOT_ID }),
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the dispatcher reads only the paired route from it.
        { pairedDeviceId: 'phone-1' } as RpcDispatchStreamingOptions
      )
      expect(response).toMatchObject({
        ok: false,
        error: { message: expect.stringMatching(/paired device/) }
      })
      // A phone's call left no token files at all.
      await expect(readFile(botLocalTokenFile({ id: BOT_ID }), 'utf8')).rejects.toThrow()
      await expect(readFile(botLocalTokenHashFile({ id: BOT_ID }), 'utf8')).rejects.toThrow()
    } finally {
      h.close()
      await rm(profile, { recursive: true, force: true })
    }
  })
})
