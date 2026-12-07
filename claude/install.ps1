# Installs the Claude Code side of these mods into ~/.claude (Windows, PowerShell 7):
#
#   statusline.ps1                     -> ~/.claude/statusline.ps1
#       the status line; also writes ~/.config/herdr-app/claude-status/<session_id>.json, which
#       project-tags, claude-subagents and persistent-session read (which session runs in which terminal)
#   mods/form-questions/claude/form-questions.ps1   -> ~/.claude/hooks/form-questions.ps1
#       PreToolUse hook for AskUserQuestion (questions as a Herdr dialog)
#   mods/persistent-session/claude/session-hook.ps1 -> ~/.claude/hooks/persistent-session-hook.ps1
#       SessionStart + SessionEnd hook (resume after reboot)
#
# and registers them in ~/.claude/settings.json (backed up first). Safe to run again: it updates the
# scripts and adds only what's missing. An existing status line of your own is kept unless -Force.
#
#   pwsh -NoProfile -File claude/install.ps1 [-Force]   (-ClaudeDir <folder> to try it elsewhere)
#
# Afterwards start new Claude sessions (or open /hooks once in a running one): Claude Code picks up new
# hooks only then. Keep this file ASCII-only.

param([switch]$Force, [string]$ClaudeDir = (Join-Path $HOME '.claude'))
$ErrorActionPreference = 'Stop'

if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Run this with PowerShell 7: pwsh -NoProfile -File claude/install.ps1' }

$repo = Split-Path -Parent $PSScriptRoot
$claude = $ClaudeDir
$hooks = Join-Path $claude 'hooks'
New-Item -ItemType Directory -Force -Path $hooks | Out-Null
$fwd = { param($p) $p -replace '\\', '/' }

function Copy-Script($from, $to) {
  if (-not (Test-Path -LiteralPath $from)) { throw "Missing $from (run this from the repo, next to mods/)" }
  if ((Test-Path -LiteralPath $to) -and ((Get-FileHash $from).Hash -ne (Get-FileHash $to).Hash)) {
    Copy-Item -LiteralPath $to -Destination "$to.bak-$(Get-Date -Format yyyyMMdd-HHmmss)"
  }
  Copy-Item -LiteralPath $from -Destination $to -Force
  "  copied $(Split-Path -Leaf $to)"
}

"Scripts:"
$statusline = Join-Path $claude 'statusline.ps1'
$formHook = Join-Path $hooks 'form-questions.ps1'
$sessionHook = Join-Path $hooks 'persistent-session-hook.ps1'
Copy-Script (Join-Path $PSScriptRoot 'statusline.ps1') $statusline
Copy-Script (Join-Path $repo 'mods\form-questions\claude\form-questions.ps1') $formHook
Copy-Script (Join-Path $repo 'mods\persistent-session\claude\session-hook.ps1') $sessionHook

# --- settings.json -----------------------------------------------------------
$settingsFile = Join-Path $claude 'settings.json'
$settings = if (Test-Path -LiteralPath $settingsFile) { Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json -AsHashtable } else { $null }
if ($null -eq $settings) { $settings = [ordered]@{} }
$before = $settings | ConvertTo-Json -Depth 32
"Settings ($settingsFile):"

# Status line: powershell 5.1 on purpose (starts faster than pwsh; the script is ASCII-only for it).
$wantStatus = "powershell -NoProfile -ExecutionPolicy Bypass -File `"$statusline`""
$current = $settings['statusLine']
if (-not $current -or "$($current.command)" -like '*statusline.ps1*' -or $Force) {
  $settings['statusLine'] = [ordered]@{ type = 'command'; command = $wantStatus }
  "  statusLine: this repo's statusline.ps1"
} else {
  "  statusLine: KEPT your own ($($current.command)). The mods need it to write claude-status/<session_id>.json;"
  "              run again with -Force to replace it, or add that part of statusline.ps1 to yours."
}

if (-not $settings['hooks']) { $settings['hooks'] = [ordered]@{} }
function Add-Hook($event, $matcher, $script, $timeout) {
  $list = @($settings['hooks'][$event] | Where-Object { $_ })
  $name = Split-Path -Leaf $script
  $have = $list | Where-Object { $_.hooks | Where-Object { "$($_.command)" -like "*$name*" } }
  if ($have) { "  ${event}: $name already registered"; return }
  $entry = [ordered]@{}
  if ($matcher) { $entry['matcher'] = $matcher }
  $entry['hooks'] = @([ordered]@{ type = 'command'; command = "pwsh -NoProfile -File `"$(& $fwd $script)`""; timeout = $timeout })
  $settings['hooks'][$event] = @($list) + @($entry)
  "  ${event}: added $name"
}
Add-Hook 'PreToolUse' 'AskUserQuestion' $formHook 1800
Add-Hook 'SessionStart' $null $sessionHook 10
Add-Hook 'SessionEnd' $null $sessionHook 10

$after = $settings | ConvertTo-Json -Depth 32
if ($after -ne $before) {
  if (Test-Path -LiteralPath $settingsFile) { Copy-Item -LiteralPath $settingsFile -Destination "$settingsFile.bak-$(Get-Date -Format yyyyMMdd-HHmmss)" }
  [IO.File]::WriteAllText($settingsFile, $after, [Text.UTF8Encoding]::new($false))
  "  saved (old one kept as settings.json.bak-*)"
} else { "  nothing to change" }

""
"Done. Start new Claude sessions (or open /hooks once in a running one) so Claude Code loads the hooks."
