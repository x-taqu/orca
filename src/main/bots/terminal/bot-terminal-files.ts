import { chmod, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BOT_TERMINAL_CODEX_PROFILE_PREFIX,
  BOT_TERMINAL_CODEX_PROFILE_SUFFIX,
  BOT_TERMINAL_FOLDER,
  botTerminalCodexProfileFileName,
  botTerminalCodexProfileName,
  botTerminalFolderName
} from '../../../shared/bots/bot-terminal'
import { restrictWindowsDirectory } from '../../../shared/secure-storage/secure-path-windows-acl'
import { writeOwnerOnlyFileDurable } from '../../filesystem/owner-only-durable-file-write'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import {
  AGY_RULE_FILE_MAX_BYTES,
  AGY_RULE_FRONTMATTER,
  AGY_RULE_WARN_TOTAL_BYTES,
  splitAgyRulePreamble
} from './bot-terminal-agy-rules'

export { AGY_RULE_FILE_MAX_BYTES, AGY_RULE_FRONTMATTER, splitAgyRulePreamble }

const AGY_RULE_FILE_PREFIX = '10-orca-bot-'
const AGY_RULE_FILE_PATTERN = /^10-orca-bot-.*\.md$/

const botWriteQueues = new Map<string, Promise<unknown>>()

export function botTerminalRootFolder(userDataPath = getProfileUserDataPath()): string {
  return join(userDataPath, BOT_TERMINAL_FOLDER)
}

export function botTerminalBotFolder(
  botId: string,
  userDataPath = getProfileUserDataPath()
): string {
  return join(botTerminalRootFolder(userDataPath), botTerminalFolderName(botId))
}

export function serializeBotTerminalWrite<T>(
  botId: string,
  userDataPath: string,
  work: () => Promise<T>
): Promise<T> {
  const key = `${userDataPath}\u0000${botId}`
  const earlier = botWriteQueues.get(key) ?? Promise.resolve()
  let release = (): void => {}
  const holds = new Promise<void>((resolve) => {
    release = resolve
  })
  const run = () => work()
  const mine = earlier.then(run, run)
  const tail = earlier.then(
    () => holds,
    () => holds
  )
  botWriteQueues.set(key, tail)
  void mine
    .catch(() => undefined)
    .then(() => {
      release()
      if (botWriteQueues.get(key) === tail) {
        botWriteQueues.delete(key)
      }
    })
  return mine
}

async function ensureOwnerOnlyDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await (process.platform === 'win32'
    ? restrictWindowsDirectory(dir).catch(() => false)
    : chmod(dir, 0o700).catch(() => {}))
}

export async function writeClaudeBotTerminalFiles(input: {
  botId: string
  preamble: string
  mcpConfig: Record<string, unknown> | null
  userDataPath?: string
}): Promise<{ dir: string; preamblePath: string; mcpPath: string | null }> {
  const userDataPath = input.userDataPath ?? getProfileUserDataPath()
  return serializeBotTerminalWrite(input.botId, userDataPath, async () => {
    const rootDir = botTerminalRootFolder(userDataPath)
    const botDir = botTerminalBotFolder(input.botId, userDataPath)
    const dir = join(botDir, 'claude')
    await ensureOwnerOnlyDir(rootDir)
    await ensureOwnerOnlyDir(botDir)
    await ensureOwnerOnlyDir(dir)

    const preamblePath = join(dir, 'preamble.md')
    const mcpPath = join(dir, 'mcp.json')
    await writeOwnerOnlyFileDurable(preamblePath, input.preamble)
    if (input.mcpConfig !== null) {
      await writeOwnerOnlyFileDurable(mcpPath, `${JSON.stringify(input.mcpConfig, null, 2)}\n`)
      return { dir, preamblePath, mcpPath }
    }
    await rm(mcpPath, { force: true })
    return { dir, preamblePath, mcpPath: null }
  })
}

export async function writeAgyBotTerminalFiles(input: {
  botId: string
  preamble: string
  mcpConfig: Record<string, unknown> | null
  userDataPath?: string
  maxRuleFileBytes?: number
  requireOwnerOnlySecrets?: boolean
}): Promise<{ agyDir: string; rulePaths: string[]; mcpPath: string | null }> {
  const userDataPath = input.userDataPath ?? getProfileUserDataPath()
  const totalBytes = Buffer.byteLength(input.preamble, 'utf8')
  if (totalBytes > AGY_RULE_WARN_TOTAL_BYTES) {
    console.warn(
      `[bot-terminal] bot preamble is ${totalBytes} UTF-8 bytes and may approach Antigravity's combined rules budget`
    )
  }
  return serializeBotTerminalWrite(input.botId, userDataPath, async () => {
    const rootDir = botTerminalRootFolder(userDataPath)
    const botDir = botTerminalBotFolder(input.botId, userDataPath)
    const agyDir = join(botDir, 'agy')
    const agentsDir = join(agyDir, '.agents')
    const rulesDir = join(agentsDir, 'rules')
    await ensureOwnerOnlyDir(rootDir)
    await ensureOwnerOnlyDir(botDir)
    await ensureOwnerOnlyDir(agyDir)
    await ensureOwnerOnlyDir(agentsDir)
    await ensureOwnerOnlyDir(rulesDir)

    const contents = splitAgyRulePreamble(input.preamble, input.maxRuleFileBytes)
    const padWidth = Math.max(2, String(contents.length).length)
    const writtenNames = new Set<string>()
    const rulePaths: string[] = []
    for (let i = 0; i < contents.length; i += 1) {
      const fileName = `${AGY_RULE_FILE_PREFIX}${String(i + 1).padStart(padWidth, '0')}.md`
      const filePath = join(rulesDir, fileName)
      await writeOwnerOnlyFileDurable(filePath, contents[i]!)
      writtenNames.add(fileName)
      rulePaths.push(filePath)
    }

    // Drop surplus rule files left over when a bot's preamble shrinks to fewer chunks.
    for (const existing of await readdir(rulesDir).catch(() => [])) {
      if (AGY_RULE_FILE_PATTERN.test(existing) && !writtenNames.has(existing)) {
        await rm(join(rulesDir, existing), { force: true }).catch(() => {})
      }
    }

    const mcpPath = join(agentsDir, 'mcp_config.json')
    if (input.mcpConfig !== null) {
      await writeOwnerOnlyFileDurable(mcpPath, `${JSON.stringify(input.mcpConfig, null, 2)}\n`, {
        requireOwnerOnly: input.requireOwnerOnlySecrets ?? true
      })
      return { agyDir, rulePaths, mcpPath }
    }
    await rm(mcpPath, { force: true })
    return { agyDir, rulePaths, mcpPath: null }
  })
}

export async function writeCodexBotTerminalProfile(input: {
  botId: string
  codexHome: string
  tomlContent: string
  userDataPath?: string
  requireOwnerOnlySecrets?: boolean
}): Promise<{ profileName: string; profilePath: string }> {
  const userDataPath = input.userDataPath ?? getProfileUserDataPath()
  return serializeBotTerminalWrite(input.botId, userDataPath, async () => {
    const profileName = botTerminalCodexProfileName(input.botId)
    const profilePath = join(input.codexHome, botTerminalCodexProfileFileName(input.botId))
    await writeOwnerOnlyFileDurable(profilePath, input.tomlContent, {
      requireOwnerOnly: input.requireOwnerOnlySecrets ?? true
    })
    return { profileName, profilePath }
  })
}

export async function cleanupStaleBotTerminalFiles(input: {
  activeBotIds: ReadonlySet<string>
  userDataPath?: string
  codexHomes?: readonly string[]
}): Promise<void> {
  const userDataPath = input.userDataPath ?? getProfileUserDataPath()
  const activeFolders = new Set([...input.activeBotIds].map(botTerminalFolderName))
  const rootDir = botTerminalRootFolder(userDataPath)
  for (const entry of await readdir(rootDir, { withFileTypes: true }).catch(() => [])) {
    if (entry.name.startsWith('.')) {
      continue
    }
    if (!activeFolders.has(entry.name)) {
      await rm(join(rootDir, entry.name), { recursive: true, force: true }).catch(() => {})
    }
  }

  const activeProfiles = new Set([...input.activeBotIds].map(botTerminalCodexProfileFileName))
  for (const codexHome of new Set(input.codexHomes ?? [])) {
    if (!codexHome) {
      continue
    }
    for (const name of await readdir(codexHome).catch(() => [])) {
      if (
        name.startsWith(BOT_TERMINAL_CODEX_PROFILE_PREFIX) &&
        name.endsWith(BOT_TERMINAL_CODEX_PROFILE_SUFFIX) &&
        !activeProfiles.has(name)
      ) {
        await rm(join(codexHome, name), { force: true }).catch(() => {})
      }
    }
  }
}
