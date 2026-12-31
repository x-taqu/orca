import type {
  EarlyBunAotSafetyState,
  PreparedBunAotBootOutcome
} from '../runtime/bun-aot-runtime-early-safety'
import type { createBunAotRuntimeLifecycleController } from '../runtime/bun-aot-runtime-lifecycle'
import type { BunAotRuntimeManager } from '../runtime/bun-aot-runtime-manager'

export type BunAotRuntimeLifecycleController = ReturnType<
  typeof createBunAotRuntimeLifecycleController
>

export type BunAotRuntimeBootState = EarlyBunAotSafetyState & {
  manager: BunAotRuntimeManager | null
  lifecycle: BunAotRuntimeLifecycleController | null
  lifecycleStarted: boolean
  handlersRegistered: boolean
  bootTracked: boolean
  checkedAtBoot: boolean
  hydrateCachedPolicy: (() => Promise<void>) | null
  resourcesPath: string | undefined
  preparePromise: Promise<PreparedBunAotBootOutcome>
}
