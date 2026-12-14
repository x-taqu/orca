import type { runtimeBotItems } from '../bots/runtime-bot-items'

type BotItems = ReturnType<typeof runtimeBotItems>

/** Reads the cleanup holds that keep a Dispatch's items from being written. */
export function botItemDispatchHolds(items: () => BotItems) {
  return {
    writeRevision: () => items().itemWrites.value,
    readHeldDispatches: async (dispatchIds: readonly string[]) => {
      try {
        const store = await items().existingStore(false)
        if (!store) {
          return new Set<string>()
        }
        const holds = await store.activeCleanupHolds({
          dispatches: dispatchIds,
          prs: [],
          automations: []
        })
        return holds.verified ? new Set(holds.dispatches) : ('unverified' as const)
      } catch {
        return 'unverified' as const
      }
    }
  }
}
