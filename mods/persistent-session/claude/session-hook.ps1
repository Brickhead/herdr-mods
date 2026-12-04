# Claude Code SessionStart + SessionEnd hook for Herdr's persistent-session mod.
# Installed copy: ~/.claude/hooks/persistent-session-hook.ps1 (both events in ~/.claude/settings.json).
#
# SessionStart (startup, resume, clear, compact):
#   writes ~/.config/herdr-app/persistent-session/live/<terminal>.json
#   { session_id, cwd, transcript, at, source }: which session this Herdr terminal runs now.
# SessionEnd:
#   writes ~/.config/herdr-app/persistent-session/ended/<session_id>.json { session_id, reason, at, terminal }
#   and removes live/<terminal>.json if it still names this session.
#   A deliberate end (anything but "other") is not replaced by a later "other": the close dialog
#   writes "closed" / "archived" / "deleted" just before the pane is killed.
# Keep this file ASCII-only.

$ErrorActionPreference = 'Stop'
trap { exit 0 }
[Console]::InputEncoding = [Text.Encoding]::UTF8
$utf8 = [Text.UTF8Encoding]::new($false)
$in = [Console]::In.ReadToEnd() | ConvertFrom-Json
if (-not $in.session_id) { exit 0 }
$root = Join-Path $HOME '.config\herdr-app\persistent-session'
$now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$term = "$env:HC_TERMINAL_ID"

function Write-Atomic($path, $text) {
  $tmp = "$path.$PID.tmp"
  [IO.File]::WriteAllText($tmp, $text, $utf8)
  Move-Item -LiteralPath $tmp -Destination $path -Force
}

if ($in.hook_event_name -eq 'SessionStart') {
  if (-not $term -or $term.Contains('/')) { exit 0 }
  $dir = Join-Path $root 'live'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $body = [ordered]@{ session_id = $in.session_id; cwd = "$($in.cwd)"; transcript = "$($in.transcript_path)"; at = $now; source = "$($in.source)" }
  Write-Atomic (Join-Path $dir "$term.json") ($body | ConvertTo-Json -Compress)
  exit 0
}

if ($in.hook_event_name -eq 'SessionEnd') {
  $dir = Join-Path $root 'ended'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $file = Join-Path $dir "$($in.session_id).json"
  $reason = "$($in.reason)"
  $keep = $false
  if ($reason -eq 'other' -and (Test-Path -LiteralPath $file)) {
    try { $old = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json; if ($old.reason -ne 'other') { $keep = $true } } catch {}
  }
  if (-not $keep) {
    $body = [ordered]@{ session_id = $in.session_id; reason = $reason; at = $now; terminal = $term }
    Write-Atomic $file ($body | ConvertTo-Json -Compress)
  }
  if ($term) {
    $live = Join-Path $root "live\$term.json"
    try { if ((Get-Content -LiteralPath $live -Raw | ConvertFrom-Json).session_id -eq $in.session_id) { Remove-Item -LiteralPath $live } } catch {}
  }
}
exit 0
