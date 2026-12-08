// Pure state transitions for automatic account switching, next to the settings they read.
import {
  AUTOMATIC_ACCOUNT_SWITCH_PROVIDERS,
  DEFAULT_ACCOUNT_COOLDOWN_MS,
  type AutomaticAccountSwitchFloors,
  type AutomaticAccountSwitchProvider,
  type AutomaticAccountSwitchSettings
} from './host-owned-settings'

const MAX_HANDLED_SWITCH_CUTS = 64

export function automaticAccountSwitchAfter(
  settings: AutomaticAccountSwitchSettings,
  provider?: AutomaticAccountSwitchProvider
): number {
  if (settings.automaticAccountSwitching !== true) {
    return Infinity
  }
  if (!provider) {
    return 0
  }
  return Math.max(
    finiteTimestamp(settings.automaticAccountSwitchHistory?.[provider]?.through),
    finiteTimestamp(settings.automaticAccountSwitchFloors?.[provider])
  )
}
function finiteTimestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}
/** A person decided what the host runs: quota stops that ended by `now` no longer move it. */
export function dismissAutomaticAccountSwitchCuts(
  settings: Pick<AutomaticAccountSwitchSettings, 'automaticAccountSwitchFloors'>,
  providers: readonly AutomaticAccountSwitchProvider[],
  now = Date.now()
): Required<Pick<AutomaticAccountSwitchSettings, 'automaticAccountSwitchFloors'>> {
  const floors: AutomaticAccountSwitchFloors = {}
  for (const provider of AUTOMATIC_ACCOUNT_SWITCH_PROVIDERS) {
    const floor = Math.max(
      finiteTimestamp(settings.automaticAccountSwitchFloors?.[provider]),
      providers.includes(provider) ? now : 0
    )
    if (floor > 0) {
      floors[provider] = floor
    }
  }
  return { automaticAccountSwitchFloors: floors }
}
export function cutCooldownResetAt(
  cut: { resetsAt?: number; turnEndedAt: number },
  now: number
): number {
  return cut.resetsAt !== undefined
    ? cut.resetsAt
    : Math.min(cut.turnEndedAt, now) + DEFAULT_ACCOUNT_COOLDOWN_MS
}
export function readAutomaticAccountSwitchHandledCuts(
  settings: Pick<AutomaticAccountSwitchSettings, 'automaticAccountSwitchHandledCuts'>,
  provider: AutomaticAccountSwitchProvider
): Set<string> {
  const raw = settings.automaticAccountSwitchHandledCuts?.[provider]
  return new Set(Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [])
}
export function restoreAutomaticAccountSwitchProviderMap<T>(
  current: Partial<Record<AutomaticAccountSwitchProvider, T>> | undefined,
  provider: AutomaticAccountSwitchProvider,
  previous: T | undefined
): Partial<Record<AutomaticAccountSwitchProvider, T>> | undefined {
  const next = { ...current }
  if (previous === undefined) {
    delete next[provider]
  } else {
    next[provider] = previous
  }
  return Object.keys(next).length > 0 ? next : undefined
}
export function nextAutomaticAccountSwitchState(
  settings: AutomaticAccountSwitchSettings,
  provider: AutomaticAccountSwitchProvider,
  cooldownKey: string,
  resetAt: number,
  handledCutIds: readonly string[],
  now: number,
  extraCooldowns?: Readonly<Record<string, number>>
): Pick<AutomaticAccountSwitchSettings, 'accountCooldowns' | 'automaticAccountSwitchHandledCuts'> {
  const existing = settings.accountCooldowns?.[provider]
  const nextCooldowns: Record<string, number> = {}
  for (const [key, until] of Object.entries(existing ?? {})) {
    if (Number.isFinite(until) && until > now) {
      nextCooldowns[key] = until
    }
  }
  if (Number.isFinite(resetAt) && resetAt > now) {
    nextCooldowns[cooldownKey] = Math.max(nextCooldowns[cooldownKey] ?? 0, resetAt)
  }
  for (const [key, until] of Object.entries(extraCooldowns ?? {})) {
    if (Number.isFinite(until) && until > now) {
      nextCooldowns[key] = Math.max(nextCooldowns[key] ?? 0, until)
    }
  }
  const seen = readAutomaticAccountSwitchHandledCuts(settings, provider)
  for (const id of handledCutIds) {
    seen.add(id)
  }
  return {
    accountCooldowns: { ...settings.accountCooldowns, [provider]: nextCooldowns },
    automaticAccountSwitchHandledCuts: {
      ...settings.automaticAccountSwitchHandledCuts,
      [provider]: [...seen].slice(-MAX_HANDLED_SWITCH_CUTS)
    }
  }
}
