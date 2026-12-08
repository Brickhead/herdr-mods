# File work for the persistent-session mod: Claude Code transcripts in and out of the archive.
# Prints one JSON object. Keep this file ASCII-only.
#
#   -Action archive   -Transcript <path.jsonl> [-Name <label>] [-Cwd <folder>]
#       moves <id>.jsonl and its <id>/ folder (subagents, tool results) from ~/.claude/projects/<proj>/
#       to ~/.claude/archive/<proj>/, and writes <id>.meta.json beside it.
#   -Action delete    -Transcript <path.jsonl>    (also works on an archived one)
#       sends <id>.jsonl, <id>/ and <id>.meta.json to the Recycle Bin.
#   -Action unarchive -Transcript <archived path.jsonl>
#       moves it back to ~/.claude/projects/<proj>/ (claude --resume finds it again).
#   -Action list      archived sessions, newest first: [{ id, transcript, name, cwd, project, archived_at, first, size }]
#   -Action search    -Query <text>   archived sessions whose transcript contains it: [{ id, hit }]
#
# The transcript may still be held by a Claude process that is ending, so moves retry for ~15 s.
# Nothing is ever overwritten: a name already at the destination fails the action.

param(
  [Parameter(Mandatory)][ValidateSet('archive', 'delete', 'unarchive', 'list', 'search')][string]$Action,
  [string]$Transcript,
  [string]$Name,
  [string]$Cwd,
  [string]$Query
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$utf8 = [Text.UTF8Encoding]::new($false)
$claude = Join-Path $HOME '.claude'
$projects = Join-Path $claude 'projects'
$archive = Join-Path $claude 'archive'

function Out-Json($o) { $o | ConvertTo-Json -Depth 6 -Compress; exit 0 }
function Fail($msg) { Out-Json @{ ok = $false; error = "$msg" } }

function Retry([scriptblock]$work) {
  for ($i = 0; ; $i++) {
    try { & $work; return }
    catch { if ($i -ge 50) { throw }; Start-Sleep -Milliseconds 300 }
  }
}

# The first thing the person typed, for the archive list.
function First-Prompt($file) {
  try {
    foreach ($line in [IO.File]::ReadLines($file)) {
      if ($line -notmatch '"type":"user"') { continue }
      $j = $line | ConvertFrom-Json -Depth 32
      $c = $j.message.content
      $text = if ($c -is [string]) { $c } else { ($c | Where-Object { $_.type -eq 'text' } | Select-Object -First 1).text }
      if (-not $text) { continue }
      if ($text -match '^\s*<(command-|local-command|system-reminder)') { continue }
      $text = ($text -replace '<[^>]+>', ' ' -replace '\s+', ' ').Trim()
      if ($text) { return $text.Substring(0, [Math]::Min(200, $text.Length)) }
    }
  } catch {}
  return ''
}

# Recycle Bin without any UI: SHFileOperation with FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI |
# FOF_SILENT. A failure (file in use) throws, so Retry tries again; nothing ever opens a dialog.
Add-Type -Namespace PS -Name Shell -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct SHFILEOPSTRUCT { public IntPtr hwnd; public uint wFunc; public string pFrom; public string pTo; public ushort fFlags; public bool fAnyOperationsAborted; public IntPtr hNameMappings; public string lpszProgressTitle; }
[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SHFileOperation(ref SHFILEOPSTRUCT op);
'@
function Send-ToBin($path) {
  if (-not (Test-Path -LiteralPath $path)) { return }
  $op = New-Object PS.Shell+SHFILEOPSTRUCT
  $op.wFunc = 3 # FO_DELETE
  $op.pFrom = (Resolve-Path -LiteralPath $path).ProviderPath + "`0`0"
  $op.fFlags = 0x40 -bor 0x10 -bor 0x400 -bor 0x4
  $r = [PS.Shell]::SHFileOperation([ref]$op)
  if ($r -ne 0 -or $op.fAnyOperationsAborted -or (Test-Path -LiteralPath $path)) { throw "Couldn't move $path to the Recycle Bin (code $r)" }
}

# Moves <id>.jsonl and its <id>/ folder from $from to $to. Refuses to overwrite either; if the folder
# can't follow, the transcript goes back. Retries while a dying Claude still holds the files.
function Move-Session($from, $to, $id) {
  $srcFile = Join-Path $from "$id.jsonl"; $dstFile = Join-Path $to "$id.jsonl"
  $srcDir = Join-Path $from $id; $dstDir = Join-Path $to $id
  if (Test-Path -LiteralPath $dstFile) { Fail "There's already a transcript $id in $to" }
  if ((Test-Path -LiteralPath $srcDir) -and (Test-Path -LiteralPath $dstDir)) { Fail "There's already a folder $id in $to" }
  New-Item -ItemType Directory -Force -Path $to | Out-Null
  Retry { Move-Item -LiteralPath $srcFile -Destination $dstFile }
  if (Test-Path -LiteralPath $srcDir) {
    try { Retry { Move-Item -LiteralPath $srcDir -Destination $dstDir } }
    catch {
      try { Move-Item -LiteralPath $dstFile -Destination $srcFile } catch {}
      throw "Couldn't move the session's folder ($($_.Exception.Message)); nothing was moved"
    }
  }
  return $dstFile
}

try {
  switch ($Action) {
    'archive' {
      # No transcript: the session never saved a message (a fork or new session left unused). Nothing to keep.
      if (-not (Test-Path -LiteralPath $Transcript)) { Out-Json @{ ok = $true; empty = $true } }
      $src = Split-Path -Parent $Transcript
      $id = [IO.Path]::GetFileNameWithoutExtension($Transcript)
      $proj = Split-Path -Leaf $src
      $dst = Join-Path $archive $proj
      $meta = [ordered]@{
        id = $id; name = "$Name"; cwd = "$Cwd"; project = $proj
        archived_at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        first = (First-Prompt $Transcript)
        last_at = [DateTimeOffset]::new((Get-Item -LiteralPath $Transcript).LastWriteTimeUtc).ToUnixTimeMilliseconds()
      }
      $target = Move-Session $src $dst $id
      [IO.File]::WriteAllText((Join-Path $dst "$id.meta.json"), ($meta | ConvertTo-Json -Compress), $utf8)
      Out-Json @{ ok = $true; transcript = $target }
    }
    'delete' {
      # No transcript (never saved a message): bin whatever else it left, and call it done.
      $dir = Split-Path -Parent $Transcript
      $id = [IO.Path]::GetFileNameWithoutExtension($Transcript)
      Retry { Send-ToBin $Transcript }
      Retry { Send-ToBin (Join-Path $dir $id) }
      Retry { Send-ToBin (Join-Path $dir "$id.meta.json") }
      Out-Json @{ ok = $true }
    }
    'unarchive' {
      if (-not (Test-Path -LiteralPath $Transcript)) { Fail "Archived transcript not found: $Transcript" }
      $dir = Split-Path -Parent $Transcript
      $id = [IO.Path]::GetFileNameWithoutExtension($Transcript)
      $target = Move-Session $dir (Join-Path $projects (Split-Path -Leaf $dir)) $id
      Remove-Item -LiteralPath (Join-Path $dir "$id.meta.json") -ErrorAction SilentlyContinue
      Out-Json @{ ok = $true; transcript = $target }
    }
    'list' {
      $out = @()
      if (Test-Path $archive) {
        foreach ($f in Get-ChildItem -Path $archive -Filter '*.jsonl' -Recurse -File) {
          if ($f.Directory.Parent.FullName -ne $archive) { continue } # skip subagent transcripts
          $metaFile = Join-Path $f.DirectoryName "$($f.BaseName).meta.json"
          $m = if (Test-Path -LiteralPath $metaFile) { Get-Content -LiteralPath $metaFile -Raw | ConvertFrom-Json } else { $null }
          $out += [ordered]@{
            id = $f.BaseName; transcript = $f.FullName; size = $f.Length
            name = "$($m.name)"; cwd = "$($m.cwd)"; project = $f.Directory.Name
            archived_at = if ($m.archived_at) { [int64]$m.archived_at } else { [DateTimeOffset]::new($f.LastWriteTimeUtc).ToUnixTimeMilliseconds() }
            first = if ($m) { "$($m.first)" } else { First-Prompt $f.FullName }
          }
        }
      }
      Out-Json @{ ok = $true; sessions = @($out | Sort-Object { $_.archived_at } -Descending) }
    }
    'search' {
      $hits = @()
      if ($Query -and (Test-Path $archive)) {
        $files = Get-ChildItem -Path $archive -Filter '*.jsonl' -Recurse -File | Where-Object { $_.Directory.Parent.FullName -eq $archive }
        foreach ($m in ($files | Select-String -SimpleMatch -Pattern $Query -List)) {
          $line = $m.Line
          $at = $line.IndexOf($Query, [StringComparison]::OrdinalIgnoreCase)
          $from = [Math]::Max(0, $at - 60)
          $snip = $line.Substring($from, [Math]::Min(160, $line.Length - $from)) -replace '\\[nrt]', ' ' -replace '\\"', '"' -replace '"[A-Za-z_]+":', ' ' -replace '[{}\[\]"]', ' ' -replace '\s+', ' '
          $hits += [ordered]@{ id = [IO.Path]::GetFileNameWithoutExtension($m.Path); hit = $snip }
        }
      }
      Out-Json @{ ok = $true; hits = @($hits) }
    }
  }
} catch { Fail $_.Exception.Message }
