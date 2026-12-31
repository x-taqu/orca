import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getInstalledBunAotRuntimePath,
  resolveDesktopBunAotRuntimePath,
  setInstalledBunAotRuntimePath
} from '../../shared/runtime/desktop-bun-aot-runtime'
import { setMainHttpClient } from '../network/http-client'
import type { Store } from '../persistence/loading-store/store'
import { initializeInstalledBunAotRuntime } from './bun-aot-runtime-boot'
import {
  bunAotCliEnabledMarkerPath,
  bunAotRuntimeBundledPath,
  bunAotRuntimeInstallPath,
  createBunAotCliMarkerSync,
  downloadAndVerifyBunAotBinary,
  resolveAvailableBunAotBinary,
  resolveBunAotTarget
} from './bun-aot-runtime-download'
import {
  evaluateStoreBunAotRollout,
  scheduleBunAotPolicyLiveUpdates,
  shouldReadBunAotAtBoot
} from './bun-aot-runtime-early-safety'
import { startBunAotPolicyLiveUpdates } from './bun-aot-rollout-policy-live-update'

const roots: string[] = []

afterEach(async () => {
  setMainHttpClient(null)
  setInstalledBunAotRuntimePath(null)
  vi.useRealTimers()
  while (roots.length > 0) {
    await rm(roots.pop()!, { recursive: true, force: true })
  }
})

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

describe('fork disables the Bun AOT runtime', () => {
  it('ignores installed and bundled binaries, refuses downloads, and boots inactive', async () => {
    const root = await tempDir('bun-aot-fork-files-')
    const userDataPath = join(root, 'data')
    const resourcesPath = join(root, 'resources')
    const appVersion = '1.4.321'
    const installPath = bunAotRuntimeInstallPath(userDataPath, appVersion)
    const bundledPath = bunAotRuntimeBundledPath(resourcesPath)
    if (!bundledPath) {
      throw new Error('Expected bundled path for absolute resourcesPath')
    }
    for (const path of [installPath, bundledPath]) {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, '#!/bin/sh\n', { mode: 0o755 })
      await writeFile(`${path}.libsqlite3.dylib`, '')
    }
    const markerPath = bunAotCliEnabledMarkerPath(userDataPath, appVersion)
    await writeFile(markerPath, '1\n')

    expect(resolveBunAotTarget()).toBeNull()
    expect(
      await resolveAvailableBunAotBinary({ userDataPath, appVersion, resourcesPath })
    ).toBeNull()

    const fetch = vi.fn(async () => {
      throw new Error('a fork build must never download a Bun AOT runtime')
    })
    setMainHttpClient({ fetch, proxySession: () => null })
    await expect(
      downloadAndVerifyBunAotBinary({
        url: 'https://example.invalid/orca-runtime',
        installPath: join(root, 'downloaded', 'orca-runtime'),
        platform: 'linux',
        signal: new AbortController().signal,
        onProgress: () => {},
        onVerifying: () => {}
      })
    ).rejects.toMatchObject({ code: 'fork_disabled' })
    expect(fetch).not.toHaveBeenCalled()

    const boot = await initializeInstalledBunAotRuntime({
      enabled: true,
      userDataPath,
      appVersion,
      resourcesPath,
      trackBoot: false
    })
    expect(boot).toEqual({ active: false, bundled: false, disabledAfterFailure: false })
    expect(getInstalledBunAotRuntimePath()).toBeNull()
    setInstalledBunAotRuntimePath(installPath)
    expect(resolveDesktopBunAotRuntimePath()).toBeNull()
  })

  it('removes CLI markers instead of enabling them', async () => {
    const userDataPath = await tempDir('bun-aot-fork-marker-')
    const appVersion = '1.4.321'
    const markerPath = bunAotCliEnabledMarkerPath(userDataPath, appVersion)
    await mkdir(dirname(markerPath), { recursive: true })
    await writeFile(markerPath, '1\n')

    const sync = createBunAotCliMarkerSync({
      userDataPath,
      appVersion,
      isEnabled: () => true
    })
    await sync(true)
    expect(await exists(markerPath)).toBe(false)
  })

  it('keeps opt-in settings and live policy updates from starting acquisition', async () => {
    const settings = {
      experimentalBunAotRuntime: true,
      experimentalBunAotRuntimeOptOut: false,
      bunAotRolloutEnrolledChannels: { stable: true }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these fork-policy decisions only read settings from the store.
    const store = { getSettings: () => settings } as unknown as Store

    expect(evaluateStoreBunAotRollout(store, null)).toEqual({
      enabled: false,
      enrollment: 'off',
      enrolledByRollout: false,
      killSwitched: false
    })
    expect(shouldReadBunAotAtBoot({ store, appVersion: '1.4.321', isPackaged: true })).toBe(false)

    vi.useFakeTimers()
    const onWillQuit = vi.fn()
    scheduleBunAotPolicyLiveUpdates({
      store,
      appVersion: '1.4.321',
      isPackaged: true,
      onWillQuit
    })
    expect(vi.getTimerCount()).toBe(0)
    expect(onWillQuit).not.toHaveBeenCalled()
    expect(() => startBunAotPolicyLiveUpdates()).not.toThrow()
  })
})
