import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FORK_DISABLES_UPSTREAM_UPDATES } from '../../updater/releases/updater-fork-policy'
import {
  getRemoteServerUpdaterSnapshot,
  resetRemoteServerUpdaterForTests
} from '../../runtime/hosts/management/remote-server-updater'
import {
  configureOrcadRemoteUpdaterForLaunch,
  orcadRemoteUpdaterLaunchArch
} from './orcad-remote-updater-eligibility'

const roots: string[] = []

afterEach(async () => {
  resetRemoteServerUpdaterForTests()
  while (roots.length > 0) {
    await rm(roots.pop()!, { recursive: true, force: true })
  }
})

describe('orcad remote updater on a fork build', () => {
  it('disables upstream remote updates for a supervised standalone Linux x64 server', async () => {
    expect(FORK_DISABLES_UPSTREAM_UPDATES).toBe(true)
    const launch = {
      platform: 'linux',
      arch: 'x64',
      supervisorOwned: true,
      managed: false
    } as const
    expect(orcadRemoteUpdaterLaunchArch(launch)).toBeNull()

    const root = await mkdtemp(join(tmpdir(), 'orcad-fork-eligibility-'))
    roots.push(root)
    await mkdir(join(root, 'orca-server', 'bin'), { recursive: true })
    await mkdir(join(root, 'orca-server', 'orcad'))
    await writeFile(join(root, 'orca-server', 'bin', 'orca-ide'), '#!/bin/sh\n')
    await writeFile(
      join(root, 'orca-server', 'VERSION'),
      'orca 1.4.300\norcad 0.1.0+aaaaaaaaaaaa\ntarget linux-x64-glibc\nnode 24.1.0\n'
    )
    const data = join(root, 'data')
    await mkdir(data)

    await expect(
      configureOrcadRemoteUpdaterForLaunch(launch, {
        userDataPath: data,
        installRoot: join(root, 'orca-server', 'orcad'),
        getShutdownTrigger: () => null
      })
    ).resolves.toBe(false)

    expect((await getRemoteServerUpdaterSnapshot('rt-1')).support).toEqual({
      installMode: 'unsupported-headless-serve',
      automatic: false,
      reason: 'upstream-updates-disabled'
    })
  })
})
