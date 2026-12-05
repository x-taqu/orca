import { translate } from '@/i18n/i18n'
import type { SettingsSearchEntry } from '../search/settings-search'
import { translateSearchKeyword } from '../search/settings-search-keywords'

/** The Memory management row, found by what it changes in a bot's home. */
export function getBotMemoryManagementSearchParts(): SettingsSearchEntry {
  return {
    title: translate('settings.bots.memoryManagement.custom', 'Custom memory management'),
    description: translate(
      'settings.bots.memoryManagement.customDescription',
      'Let bots and you own MEMORY.md, AGENTS.md and memory/journal the way you set up. Applies to every bot, including new ones. Off, Orca manages memory itself.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.bots.memoryManagement.search.memory', 'memory'),
      ...translateSearchKeyword('settings.bots.memoryManagement.search.memoryFile', 'MEMORY.md', {
        englishOnly: true
      }),
      ...translateSearchKeyword('settings.bots.memoryManagement.search.agentsFile', 'AGENTS.md', {
        englishOnly: true
      }),
      ...translateSearchKeyword('settings.bots.memoryManagement.search.journal', 'journal')
    ]
  }
}
