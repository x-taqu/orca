import type { AvatarImageAgent } from './avatar-generation/avatar-generation-contract'

/** Settings › Bots. */
export type BotsGlobalSettings = {
  /** Bots (Settings › Bots), on unless turned off. Off hides every bot surface and skips bot runs; bot folders stay on disk. */
  botsEnabled?: boolean
  /** Lets a local process outside a bot's chats (a voice session in its home, say) write that bot's
   *  items when it presents the bot's own Orca token. Off unless set; paired devices never may. */
  allowLocalBotSurfaceWrites?: boolean
  /** New Home Chat starts without asking, once the owner ticked Don't ask again. */
  skipNewHomeChatConfirm?: boolean
  /** The sidebar's first-bot card stays hidden once Skip or its menu's Hide from sidebar was picked. */
  botsOnboardingCardHidden?: boolean
  /** The agent the avatar Generate tab used last; it opens on that agent while it can still run. */
  avatarGenerationAgent?: AvatarImageAgent
  /** The description that made a bot's saved picture, by `host|bot|avatar`; shown as its caption. */
  generatedAvatarDescriptions?: Record<string, string>
}
