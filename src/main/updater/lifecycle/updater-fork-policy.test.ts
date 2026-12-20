// Security invariant: a fork build never takes an upstream Orca release — not on a background or
// manual check, not as an offer, a download, an install, or a required-team restart.
import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { autoUpdater, powerMonitor } from 'electron'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { FORK_DISABLES_UPSTREAM_UPDATES } from '../releases/updater-fork-policy'
import { runWindowsBridgeOneHop } from '../windows-bridge-onehop/runner'
import { UpdaterSetup } from './updater-setup'

const version = '1.4.273'
const FIXED_NOW = Date.UTC(2026, 11, 1)

const jsUpdater = Object.assign(new EventEmitter(), {
  setFeedURL: vi.fn(),
  checkForUpdates: vi.fn(async () => {
    throw new Error('an upstream check must never start')
  }),
  downloadUpdate: vi.fn(async () => {
    throw new Error('an upstream download must never start')
  }),
  quitAndInstall: vi.fn()
})

vi.mock('electron', async () => {
  const { EventEmitter: FakeEmitter } = await import('node:events')
  return {
    app: Object.assign(new FakeEmitter(), { isPackaged: true, getVersion: () => '1.4.272' }),
    autoUpdater: new FakeEmitter(),
    powerMonitor: new FakeEmitter()
  }
})
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => jsUpdater }))
vi.mock('../mac-install/shipit-leftover-recovery', () => ({
  prepareThisProcessShipItStaging: () => null
}))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({
  configureMacShipItScheduling: () => {}
}))
vi.mock('../releases/updater-prerelease-feed', () => ({
  fetchNewerReleaseTagsWithReadiness: async () => ({ state: 'ready', tags: [`v${version}`] })
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))

class ExposedUpdater extends UpdaterSetup {
  offerUpstreamUpdate(): void {
    this.publishUpdateOffer(
      { state: 'available', version, changelog: null },
      { eligible: true, backgroundCheck: true }
    )
  }
  publishUpstreamDownload(): void {
    this.publishDownloadStatus({ state: 'downloaded', version })
  }
  publishUpstreamRequiredDownload(): void {
    this.publishRequiredDownload({ state: 'downloaded', version, requiredByTeam: true })
  }
  installUpstream(trigger: 'manual' | 'team-policy' | 'automatic' | 'remote'): void {
    this.quitAndInstall(trigger)
  }
  backgroundChecksEnabled(): boolean {
    return this.areBackgroundUpdateChecksEnabled()
  }
  automaticInstallEnabled(): boolean {
    return this.isAutomaticDownloadAndInstallEnabled()
  }
  status(): UpdateStatus {
    return this.getUpdateStatus()
  }
}

function updater(): ExposedUpdater {
  const created = new ExposedUpdater()
  // A fixed stamp keeps the nudge check inside its startup cooldown.
  created.setupAutoUpdater(null, { getLastUpdateCheckAt: () => FIXED_NOW })
  return created
}

afterEach(() => {
  jsUpdater.setFeedURL.mockClear()
  jsUpdater.checkForUpdates.mockClear()
  jsUpdater.downloadUpdate.mockClear()
  jsUpdater.quitAndInstall.mockClear()
  autoUpdater.removeAllListeners()
  powerMonitor.removeAllListeners()
  jsUpdater.removeAllListeners()
})

it.runIf(FORK_DISABLES_UPSTREAM_UPDATES)(
  'never points the updater at the upstream release feed',
  () => {
    updater()
    expect(jsUpdater.setFeedURL).not.toHaveBeenCalled()
  }
)

it.runIf(FORK_DISABLES_UPSTREAM_UPDATES)(
  'turns every automatic check and install off while a manual release check answers with the fork notice',
  () => {
    const created = updater()
    expect(created.backgroundChecksEnabled()).toBe(false)
    expect(created.automaticInstallEnabled()).toBe(false)

    created.checkForUpdatesFromMenu()
    created.downloadUpdate()
    created.installUpstream('manual')

    expect(jsUpdater.checkForUpdates).not.toHaveBeenCalled()
    expect(jsUpdater.downloadUpdate).not.toHaveBeenCalled()
    expect(jsUpdater.quitAndInstall).not.toHaveBeenCalled()
    expect(created.status()).toMatchObject({
      state: 'error',
      messageCode: 'forkUpdatesDisabled',
      userInitiated: true
    })
  }
)

it.runIf(FORK_DISABLES_UPSTREAM_UPDATES)(
  'drops an upstream offer, download and required team download without publishing or restarting',
  () => {
    const created = updater()
    created.offerUpstreamUpdate()
    expect(created.status()).toEqual({ state: 'idle' })

    created.publishUpstreamDownload()
    expect(created.status()).toEqual({ state: 'idle' })

    created.publishUpstreamRequiredDownload()
    expect(created.status()).toEqual({ state: 'idle' })
    expect(jsUpdater.quitAndInstall).not.toHaveBeenCalled()
  }
)

it.runIf(FORK_DISABLES_UPSTREAM_UPDATES)(
  'stops the Windows bridge one-hop update before it reads the release feed',
  async () => {
    const unreachable = (..._args: unknown[]): never => {
      throw new Error('the fork policy must stop the one-hop update first')
    }
    const result = await runWindowsBridgeOneHop({
      arch: 'x64',
      isOrcadSidecar: false,
      currentVersion: '1.4.307',
      originVersion: '1.4.306',
      automaticUpdateMode: 'auto',
      readState: unreachable,
      writeState: unreachable,
      prepareProxy: unreachable,
      resolveFeed: unreachable,
      prepareUpdaterProxy: unreachable,
      loadAutoUpdater: unreachable,
      createUpdaterLogger: unreachable,
      resolveInstallDirectory: unreachable,
      createFinishingWindow: unreachable,
      setStartupUpdateInstallInProgress: () => {},
      armExitWatchdog: () => {},
      disarmExitWatchdog: () => {},
      subscribeBeforeQuit: unreachable
    })
    expect(result).toEqual({ action: 'continue', reason: 'updates-disabled' })
  }
)
