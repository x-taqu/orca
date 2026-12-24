import type { InstalledTelegramHost, TelegramHostService } from './telegram-host-install'

/** Forgets a deleted bot's Telegram host, starting the host first if needed. */
export function forgetTelegramHostForBot(
  botId: string,
  host: TelegramHostService | null,
  lifecycle: Omit<InstalledTelegramHost, 'stop'> | null
): void {
  void (
    host ? host.forgetBot(botId) : lifecycle?.startIfConfigured().then((h) => h?.forgetBot(botId))
  )?.catch(() => undefined)
}
