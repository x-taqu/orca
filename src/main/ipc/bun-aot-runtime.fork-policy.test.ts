import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setMainHttpClient } from '../network/http-client'
import type { Store } from '../persistence/loading-store/store'
import {
  bunAotCliEnabledMarkerPath,
  bunAotRuntimeInstallPath
} from '../runtime/bun-aot-runtime-download'

const environment = vi.hoisted(() => ({ userDataPath: '' }))
vi.mock('electron', () => ({
  app: {
    getPath: () => environment.userDataPath,
    getVersion: () => '1.4.321',
    isPackaged: true,
    once: vi.fn()
  },
  ipcMain: { handle: vi.fn() }
}))
vi.mock('./ui', () => ({ isFullTrustUIRenderer: () => true }))
vi.mock('../window/app-window-routing', () => ({ sendToAllFullWindows: vi.fn() }))

import { prepareBunAotRuntimeForBoot, startBunAotRuntimeLifecycle } from './bun-aot-runtime'

const roots: string[] = []

afterEach(async () => {
  setMainHttpClient(null)
  while (roots.length > 0) {
    await rm(roots.pop()!, { recursive: true, force: true })
  }
})

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

describe('Bun AOT IPC startup on a fork build', () => {
  it('stays inactive, removes stale CLI markers, and downloads nothing even with opt-in and files present', async () => {
    const root = await mkdtemp(join(tmpdir(), 'bun-aot-ipc-fork-'))
    roots.push(root)
    const userDataPath = join(root, 'profile')
    environment.userDataPath = userDataPath
    const appVersion = '1.4.321'
    const installPath = bunAotRuntimeInstallPath(userDataPath, appVersion)
    const markerPath = bunAotCliEnabledMarkerPath(userDataPath, appVersion)
    await mkdir(dirname(installPath), { recursive: true })
    await writeFile(installPath, '#!/bin/sh\n', { mode: 0o755 })
    await writeFile(`${installPath}.libsqlite3.dylib`, '')
    await writeFile(markerPath, '1\n')

    const fetch = vi.fn(async () => {
      throw new Error('a fork build must not download a Bun AOT runtime at startup')
    })
    setMainHttpClient({ fetch, proxySession: () => null })
    const settings = {
      experimentalBunAotRuntime: true,
      experimentalBunAotRuntimeOptOut: false,
      bunAotRolloutEnrolledChannels: { stable: true }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Bun AOT boot only reads settings from the store.
    const store = { getSettings: () => settings } as unknown as Store

    await expect(prepareBunAotRuntimeForBoot(store)).resolves.toBe(false)
    const manager = await startBunAotRuntimeLifecycle(store)
    expect((await manager.getStatus()).state).toBe('unsupported')
    await expect.poll(() => exists(markerPath)).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    expect(await exists(join(dirname(installPath), 'orca-runtime.download.tmp'))).toBe(false)
  })
})
