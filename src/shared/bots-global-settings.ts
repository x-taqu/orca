import type { AvatarImageAgent } from './avatar-generation/avatar-generation-contract'

/** How every bot's memory is managed: Orca's own, or a custom setup (see the flags below). */
export const BOT_MEMORY_MANAGEMENT_MODES = ['orca', 'custom'] as const
export type BotMemoryManagementMode = (typeof BOT_MEMORY_MANAGEMENT_MODES)[number]

/** Settings › Bots for a host that never changed them. */
export const BOT_GLOBAL_SETTING_DEFAULTS = {
  botsEnabled: true,
  allowLocalBotSurfaceWrites: false,
  botMemoryManagementMode: 'orca',
  botMemoryAllowDirectEdit: true,
  botMemoryPreserveAgentsMd: true,
  botMemoryDisableJournalAppend: true
} as const

/** The switches a custom setup turns on; each is ignored while the mode is 'orca'. */
export type BotMemoryPolicySettings = {
  /** MEMORY.md is the bot's own: Orca stops putting back lines it removed and stops tagging `· from:`. */
  botMemoryAllowDirectEdit?: boolean
  /** A bot's AGENTS.md is written only when missing, so the owner's edits survive. */
  botMemoryPreserveAgentsMd?: boolean
  /** Closing an item no longer appends memory/journal/YYYY-MM.md. */
  botMemoryDisableJournalAppend?: boolean
}

/** Settings › Bots. */
export type BotsGlobalSettings = BotMemoryPolicySettings & {
  /**
   * Bots (Settings › Bots), on unless turned off. Off hides every bot surface and skips bot runs; bot folders stay on disk.
   * The first-bot card's Skip turns this off too, so Enable bots is the one switch that brings them back.
   */
  botsEnabled?: boolean
  /** Lets a local process outside a bot's chats (a voice session in its home, say) write that bot's
   *  items when it presents the bot's own Orca token. Off unless set; paired devices never may. */
  allowLocalBotSurfaceWrites?: boolean
  /** Legacy preference kept optional for backwards compatibility with existing settings files. */
  skipNewHomeChatConfirm?: boolean
  /** Switching the agent in a bot's own Home Chat switches without asking, once Don't ask again was ticked. */
  skipBotAgentSwitchConfirm?: boolean
  /** Remove access (Share dialog and People panel) removes without asking, once the owner ticked Don't ask again. */
  skipRemoveAccessConfirm?: boolean
  /** A person's message to a busy bot in Orca: `steer` joins its running turn, `queue` waits for it to end. Absent means steer. */
  botFollowUps?: 'steer' | 'queue'
  /** The agent the avatar Generate tab used last; it opens on that agent while it can still run. */
  avatarGenerationAgent?: AvatarImageAgent
  /** The description that made a bot's saved picture, by `host|bot|avatar`; shown as its caption. */
  generatedAvatarDescriptions?: Record<string, string>
  /** Orca's memory management for every bot unless a custom setup is chosen. */
  botMemoryManagementMode?: BotMemoryManagementMode
}

/** The Settings › Bots values the runtime store's settings snapshot exposes. */
export type BotRuntimeSettings = Pick<
  BotsGlobalSettings,
  | 'allowLocalBotSurfaceWrites'
  | 'botMemoryManagementMode'
  | 'botMemoryAllowDirectEdit'
  | 'botMemoryPreserveAgentsMd'
  | 'botMemoryDisableJournalAppend'
>
