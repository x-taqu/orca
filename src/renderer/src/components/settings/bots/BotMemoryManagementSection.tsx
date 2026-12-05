import { useTranslate } from '@/i18n/use-translate'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'

/**
 * How every bot's memory is managed. Off 'custom' each switch is ignored, so Orca's own handling
 * (put-back, `· from:` tags, a rewritten AGENTS.md, the item journal) is what bots get.
 */
export function BotMemoryManagementSection({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const custom = settings.botMemoryManagementMode === 'custom'
  return (
    <SettingsGroup
      title={t('settings.bots.memoryManagement.title', 'Memory management')}
      description={t(
        'settings.bots.memoryManagement.description',
        'For every bot on this computer, new ones included.'
      )}
    >
      <SettingsSwitchRow
        label={t('settings.bots.memoryManagement.custom', 'Custom memory management')}
        description={t(
          'settings.bots.memoryManagement.customDescription',
          'Let bots and you own MEMORY.md, AGENTS.md and memory/journal the way you set up. Applies to every bot, including new ones. Off, Orca manages memory itself.'
        )}
        checked={custom}
        onChange={() =>
          updateSettings({
            botMemoryManagementMode: custom ? 'orca' : 'custom'
          })
        }
      />
      {custom ? (
        <>
          <SettingsSwitchRow
            label={t(
              'settings.bots.memoryManagement.allowDirectEdit',
              'Allow direct MEMORY.md edits'
            )}
            description={t(
              'settings.bots.memoryManagement.allowDirectEditDescription',
              'A line a bot removes stays removed, and new lines carry no “· from:” tag. Bots are told to edit MEMORY.md directly.'
            )}
            checked={settings.botMemoryAllowDirectEdit === true}
            onChange={() =>
              updateSettings({
                botMemoryAllowDirectEdit: settings.botMemoryAllowDirectEdit !== true
              })
            }
          />
          <SettingsSwitchRow
            label={t(
              'settings.bots.memoryManagement.preserveAgentsMd',
              'Preserve existing AGENTS.md'
            )}
            description={t(
              'settings.bots.memoryManagement.preserveAgentsMdDescription',
              'AGENTS.md is written only when a bot has none, so edits you make to it stay.'
            )}
            checked={settings.botMemoryPreserveAgentsMd === true}
            onChange={() =>
              updateSettings({
                botMemoryPreserveAgentsMd: settings.botMemoryPreserveAgentsMd !== true
              })
            }
          />
          <SettingsSwitchRow
            label={t(
              'settings.bots.memoryManagement.disableJournalAppend',
              'Disable automatic item journal'
            )}
            description={t(
              'settings.bots.memoryManagement.disableJournalAppendDescription',
              'Closing an item adds nothing to memory/journal/YYYY-MM.md. Bots note what finished however you set up.'
            )}
            checked={settings.botMemoryDisableJournalAppend === true}
            onChange={() =>
              updateSettings({
                botMemoryDisableJournalAppend: settings.botMemoryDisableJournalAppend !== true
              })
            }
          />
        </>
      ) : null}
    </SettingsGroup>
  )
}
