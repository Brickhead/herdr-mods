# Claude Code PreToolUse hook for AskUserQuestion: answer Claude's questions in Herdr's
# form-questions dialog instead of the terminal form.
#
# 1. Writes the questions to ~/.config/herdr-app/questions/<id>.json (with the asking terminal).
# 2. Waits for Herdr's form-questions mod: it writes <id>.seen at once, then <id>.answer.json.
# 3. Returns the answers to Claude (permissionDecision "allow" + updatedInput {questions, answers}).
# Falls back to Claude's own terminal form (exit 0, no output) when: not in a Herdr terminal,
# nothing picks the question up within 3 s, the person picks "Answer in terminal", or time runs out.
# While waiting it writes <id>.alive (a timestamp) every 2 s so Herdr can tell it's still there.
# Keep this file ASCII-only.

$ErrorActionPreference = 'Stop'
trap { exit 0 } # any failure: let Claude show its own terminal form
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$utf8 = [Text.UTF8Encoding]::new($false)

$in = [Console]::In.ReadToEnd() | ConvertFrom-Json -Depth 64
if ($in.tool_name -ne 'AskUserQuestion' -or -not $in.tool_input.questions) { exit 0 }
if (-not $env:HC_TERMINAL_ID) { exit 0 }

$dir = Join-Path $HOME '.config\herdr-app\questions'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$now = { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
$id = "q-$(& $now)-$(Get-Random -Maximum 100000)"
$req = Join-Path $dir "$id.json"
$seen = Join-Path $dir "$id.seen"
$ans = Join-Path $dir "$id.answer.json"
$alive = Join-Path $dir "$id.alive"

$request = [ordered]@{
  id        = $id
  terminal  = $env:HC_TERMINAL_ID
  session   = $in.session_id
  cwd       = $in.cwd
  at        = (& $now)
  questions = @($in.tool_input.questions)
}
[IO.File]::WriteAllText($alive, "$(& $now)", $utf8)
[IO.File]::WriteAllText($req, ($request | ConvertTo-Json -Depth 64 -Compress), $utf8)

$answer = $null
try {
  $start = Get-Date
  $lastBeat = $start
  while ($true) {
    if (Test-Path -LiteralPath $ans) {
      Start-Sleep -Milliseconds 50 # let the writer finish
      $answer = Get-Content -LiteralPath $ans -Raw -Encoding UTF8 | ConvertFrom-Json -Depth 64 -AsHashtable
      break
    }
    $elapsed = ((Get-Date) - $start).TotalSeconds
    if ($elapsed -gt 3 -and -not (Test-Path -LiteralPath $seen)) { break } # Herdr didn't take it
    if ($elapsed -gt 1780) { break }                                    # under the hook's timeout
    if (((Get-Date) - $lastBeat).TotalSeconds -ge 2) {
      [IO.File]::WriteAllText($alive, "$(& $now)", $utf8)
      $lastBeat = Get-Date
    }
    Start-Sleep -Milliseconds 250
  }
}
finally {
  Remove-Item -LiteralPath $req, $seen, $ans, $alive -ErrorAction SilentlyContinue
}

if (-not $answer -or $answer.cancel -or -not $answer.answers) { exit 0 }

$out = @{
  hookSpecificOutput = @{
    hookEventName      = 'PreToolUse'
    permissionDecision = 'allow'
    updatedInput       = @{
      questions = @($in.tool_input.questions)
      answers   = $answer.answers
    }
  }
}
[Console]::Out.Write(($out | ConvertTo-Json -Depth 64 -Compress))
exit 0
