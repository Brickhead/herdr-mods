# What's in a Claude Code session's input box, read WITH styling, for session-cache-refresh's runner.
#
#   pwsh -NoProfile -File box.ps1 -Terminal t7
#   -> {"box":"empty"|"suggestion"|"draft"|"none","text":"..."}
#
# `hc read` gives plain text, where Claude's dim prompt suggestion and a typed draft look the same.
# `hc attach --observe` (watch only: never types or resizes) starts with a first paint that keeps the
# styling. This reads that paint until the output goes quiet, stops the attach, finds Claude's input box
# (a prompt-char line with a box-rule border right above and below) and looks at every character after the prompt char:
#   - dim (SGR 2), or drawn in the border's color (the theme's "subtle" color, whatever the theme):
#     Claude's suggestion or placeholder
#   - anything else that isn't a space: typed by the person (a draft)
# box: "empty" nothing after the prompt | "suggestion" only suggestion text | "draft" someone typed | "none" no
# Claude input box (a picker, a dialog, a shell, a multi-line draft) or the read failed.
# Keep this file ASCII-only (Windows PowerShell reads BOM-less files as ANSI): non-ASCII chars are built
# with [char].

param([Parameter(Mandatory)][string]$Terminal)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Out-Box($box, $text = '') { [ordered]@{ box = $box; text = $text } | ConvertTo-Json -Compress; exit 0 }

$ESC = [char]27; $PROMPT = [char]0x276F; $RULE = [char]0x2500

# 1. The first paint.
try {
  $psi = [Diagnostics.ProcessStartInfo]::new('hc')
  foreach ($a in @('attach', '--observe', $Terminal)) { $psi.ArgumentList.Add($a) }
  $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.RedirectStandardInput = $true
  $psi.UseShellExecute = $false
  $p = [Diagnostics.Process]::Start($psi)
  $stream = $p.StandardOutput.BaseStream
  $ms = [IO.MemoryStream]::new(); $buf = [byte[]]::new(65536)
  $start = [Diagnostics.Stopwatch]::StartNew(); $quiet = [Diagnostics.Stopwatch]::StartNew()
  $task = $stream.ReadAsync($buf, 0, $buf.Length)
  while ($start.ElapsedMilliseconds -lt 3000) {
    if ($task.Wait(50)) {
      $n = $task.Result
      if ($n -le 0) { break }
      $ms.Write($buf, 0, $n); $quiet.Restart()
      $task = $stream.ReadAsync($buf, 0, $buf.Length)
    } elseif ($ms.Length -gt 0 -and $quiet.ElapsedMilliseconds -gt 300) { break }
  }
  try { $p.Kill() } catch {}
  $paint = [Text.Encoding]::UTF8.GetString($ms.ToArray())
} catch { Out-Box 'none' }
if (-not $paint) { Out-Box 'none' }

# 2. Lines as styled runs: each line -> list of @{ ch; dim; fg }.
function Read-Line([string]$line) {
  $cells = [Collections.Generic.List[object]]::new()
  $dim = $false; $fg = ''
  $i = 0
  while ($i -lt $line.Length) {
    $c = $line[$i]
    if ($c -eq $ESC) {
      if ($i + 1 -lt $line.Length -and $line[$i + 1] -eq '[') {
        $j = $i + 2
        while ($j -lt $line.Length -and -not [char]::IsLetter($line[$j]) -and $line[$j] -ne '~') { $j++ }
        if ($j -lt $line.Length -and $line[$j] -eq 'm') {
          $params = $line.Substring($i + 2, $j - $i - 2).Split(';')
          $k = 0
          while ($k -lt $params.Length) {
            $v = $params[$k]
            if ($v -eq '' -or $v -eq '0') { $dim = $false; $fg = '' }
            elseif ($v -eq '2') { $dim = $true }
            elseif ($v -eq '22') { $dim = $false }
            elseif ($v -eq '39') { $fg = '' }
            elseif ($v -eq '38' -and $k + 1 -lt $params.Length) {
              if ($params[$k + 1] -eq '2') { $fg = ($params[($k + 2)..($k + 4)] -join ','); $k += 4 }
              elseif ($params[$k + 1] -eq '5') { $fg = "p" + $params[$k + 2]; $k += 2 }
            }
            elseif ($v -match '^(3[0-7]|9[0-7])$') { $fg = "c$v" }
            $k++
          }
        }
        $i = $j + 1; continue
      }
      $i += 2; continue
    }
    $cells.Add(@{ ch = $c; dim = $dim; fg = $fg }); $i++
  }
  return ,$cells
}
$plain = { param($cells) -join ($cells | ForEach-Object { $_.ch }) }

$lines = $paint -split "`r`n|`n"
$rows = @($lines | ForEach-Object { , (Read-Line $_) })

# 3. Claude's input box: the last prompt-char line with a border right above and below.
$isBorder = { param($cells) ((& $plain $cells).TrimStart()) -match "^$RULE{10,}" }
$at = -1
for ($r = $rows.Count - 1; $r -ge 0; $r--) {
  if (((& $plain $rows[$r]).TrimStart()).StartsWith([string]$PROMPT)) { $at = $r; break }
}
if ($at -lt 1 -or $at + 1 -ge $rows.Count -or -not (& $isBorder $rows[$at - 1]) -or -not (& $isBorder $rows[$at + 1])) { Out-Box 'none' }

# The border's color: the theme's subtle color (Claude draws suggestions in it, or dim).
$subtle = ($rows[$at - 1] | Where-Object { $_.ch -eq $RULE } | Select-Object -First 1).fg

# 4. Every character after the prompt char.
$cells = $rows[$at]
$p0 = 0; while ($p0 -lt $cells.Count -and $cells[$p0].ch -ne $PROMPT) { $p0++ }
$after = @($cells | Select-Object -Skip ($p0 + 1))
$text = (-join ($after | ForEach-Object { $_.ch })).Trim([char]0xA0, ' ')
$typed = @($after | Where-Object { -not [char]::IsWhiteSpace($_.ch) -and $_.ch -ne [char]0xA0 -and -not $_.dim -and -not ($subtle -and $_.fg -eq $subtle) })
if ($typed.Count -gt 0) { Out-Box 'draft' $text }
if ($text) { Out-Box 'suggestion' $text }
Out-Box 'empty'
