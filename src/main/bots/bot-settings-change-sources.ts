import { googleSetupRuns } from '../google/google-setup-runs'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import type { Bot } from '../../shared/bot-types'
import { revokeLocalBotToken } from './bot-local-token'
import { onBotToolSignInChanged } from './bot-tool-sign-in-changed'
import { onBotToolCredentialEnded } from './bot-tool-credential-ended'

/** Ends every bot's local write token once the owner's switch goes off, so no token outlives it. The
 *  revokes go through the same per-bot queue as issue, so a timing already in flight cannot resurrect
 *  one: whichever runs last wins, and a later issue also rechecks the switch before it writes. */
export function revokeLocalBotTokensOnSwitchOff(
  store: Pick<RuntimeStore, 'getSettings' | 'onSettingsChanged'> | null,
  bots: () => readonly Pick<Bot, 'id'>[]
): () => void {
  if (!store?.getSettings || !store.onSettingsChanged) {
    return () => {}
  }
  return store.onSettingsChanged((updates, settings) => {
    if (
      !('allowLocalBotSurfaceWrites' in updates) ||
      settings.allowLocalBotSurfaceWrites === true
    ) {
      return
    }
    for (const bot of bots()) {
      void revokeLocalBotToken(bot).catch((error: unknown) =>
        console.warn('[bots] could not revoke a local token after the setting went off', error)
      )
    }
  })
}

/** What a bot's settings rows show that changes outside its settings: setup cards re-read the bot's
 *  Google setup run, and tool rows re-read on a sign-in or a credential that ends (a tool removed, a
 *  sign-in replaced). Returns the stops. */
export function watchBotSettingsChangeSources(changed: (botId?: string) => void): (() => void)[] {
  return [
    googleSetupRuns().onChange((run) => changed(run.botId)),
    onBotToolSignInChanged(() => changed()),
    onBotToolCredentialEnded(() => changed())
  ]
}
