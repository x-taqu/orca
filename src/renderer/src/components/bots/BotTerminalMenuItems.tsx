import React from 'react'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator
} from '@/components/ui/dropdown-menu'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { useTranslate } from '@/i18n/use-translate'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Bot } from '../../../../shared/bot-types'
import {
  BOT_TERMINAL_AGENTS,
  ORCA_BOT_TERMINAL_ENV,
  type BotTerminalAgent
} from '../../../../shared/bots/bot-terminal'
import type { NewTabAgentMenuModel } from '../agent/launch-menu/new-tab-agent-menu-model'
import { botAgentLabel } from './bot-presentation'

/** The + menu's CLI terminal items in a local bot's home (Claude, Antigravity, Codex). */
export function BotTerminalMenuItems({
  bot,
  workspaceId,
  groupId,
  model,
  onFocusTerminal
}: {
  bot: Bot
  workspaceId: string
  groupId: string
  model: NewTabAgentMenuModel
  onFocusTerminal: (tabId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()

  if (
    bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
    workspaceId !== folderWorkspaceKey(bot.folderWorkspaceId) ||
    model.state !== 'settled'
  ) {
    return null
  }
  const detected = new Set<string>(model.detection.detectedIds ?? [])
  const enabled = new Set<string>(model.rows.map((row) => row.agent))
  const installed = BOT_TERMINAL_AGENTS.filter((agent) => detected.has(agent) && enabled.has(agent))
  if (installed.length === 0) {
    return null
  }
  const ordered: BotTerminalAgent[] = [
    ...installed.filter((agent) => agent === bot.agent),
    ...installed.filter((agent) => agent !== bot.agent)
  ]

  const startBotTerminal = (agent: BotTerminalAgent): void => {
    if (model.terminalPending) {
      return
    }
    const result = launchAgentInNewTabWithOutcome({
      requestId: createNonSecureContextUuid(),
      requestedSurface: 'terminal',
      selectedExecutionHostId: LOCAL_EXECUTION_HOST_ID,
      agent,
      worktreeId: workspaceId,
      groupId,
      quickCommandLabel: bot.name,
      launchEnv: { [ORCA_BOT_TERMINAL_ENV]: bot.id }
    })
    if (result && !('refused' in result) && result.surface.kind === 'local-terminal') {
      onFocusTerminal(result.surface.tabId)
    }
  }

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel variant="create">
        <span className="min-w-0 truncate font-medium">{bot.name}</span>
        <span className="shrink-0 whitespace-nowrap opacity-75">
          · {t('bots.terminal', 'Terminal')}
        </span>
      </DropdownMenuLabel>
      <div>
        {ordered.map((agent) => {
          const label = botAgentLabel(agent)
          const fullLabel = t(
            'bots.newTerminalWithAgent',
            'New terminal with {{name}} · {{agent}}',
            {
              name: bot.name,
              agent: label
            }
          )
          return (
            <DropdownMenuItem
              key={agent}
              variant="create"
              disabled={model.terminalPending}
              onSelect={() => startBotTerminal(agent)}
              onKeyDown={sendTypingToSearch}
              aria-label={fullLabel}
              title={fullLabel}
            >
              <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                <AgentIcon agent={agent} size={14} className="size-3.5 text-current" />
              </span>
              <span className="min-w-0 flex-1 truncate">{label}</span>
            </DropdownMenuItem>
          )
        })}
      </div>
    </>
  )
}

/** Typing still searches: the keystroke goes to the menu's search field, not the menu's typeahead. */
function sendTypingToSearch(event: React.KeyboardEvent<HTMLDivElement>): void {
  const search = event.currentTarget.closest('[role="menu"]')?.querySelector('input')
  if (
    search &&
    event.key.length === 1 &&
    event.key !== ' ' &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey
  ) {
    event.stopPropagation()
    search.focus()
  }
}
