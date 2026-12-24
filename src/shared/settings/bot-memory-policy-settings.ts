import * as z from 'zod'
import { BOT_MEMORY_MANAGEMENT_MODES } from '../bots-global-settings'

/** Host-owned schema fields for the owner's bot memory management settings. */
export const BOT_MEMORY_HOST_SHAPE = {
  botMemoryManagementMode: z.enum(BOT_MEMORY_MANAGEMENT_MODES),
  botMemoryAllowDirectEdit: z.boolean(),
  botMemoryPreserveAgentsMd: z.boolean(),
  botMemoryDisableJournalAppend: z.boolean()
}

/** What a host without saved bot memory settings acts on: Orca's own management. */
export const BOT_MEMORY_HOST_FALLBACKS = {
  botMemoryManagementMode: 'orca',
  botMemoryAllowDirectEdit: true,
  botMemoryPreserveAgentsMd: true,
  botMemoryDisableJournalAppend: true
} as const
