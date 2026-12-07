# Claude Code status line.
# Shows: model | folder | git branch | context % | cost | 5h / 7d rate limits | caveman badge.
# Also saves the session's status JSON for the Herdr app to read:
#   ~/.config/herdr-app/claude-status/<session_id>.json

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Esc = [char]27

$raw = [Console]::In.ReadToEnd()
try { $s = $raw | ConvertFrom-Json } catch { exit 0 }

function C($code, $text) { "${Esc}[${code}m${text}${Esc}[0m" }
function PctColor($p) {
    if ($p -ge 80) { '31' } elseif ($p -ge 50) { '33' } else { '32' }
}

$cwd = if ($s.workspace.current_dir) { $s.workspace.current_dir } else { $s.cwd }

# Git branch (no locks, so it never blocks a running git command)
$branch = $null
if ($cwd) {
    $branch = (& git --no-optional-locks -C "$cwd" branch --show-current 2>$null)
    if ($branch) { $branch = "$branch".Trim() }
}

# Context window
$ctx = $null
if ($null -ne $s.context_window.used_percentage) {
    $ctx = [math]::Round([double]$s.context_window.used_percentage)
}
# Tokens in context now = input + cache writes + cache reads of the last request
$ctxSize = $s.context_window.context_window_size
$ctxTokens = $null
$u = $s.context_window.current_usage
if ($u) {
    $ctxTokens = [int64]$u.input_tokens + [int64]$u.cache_creation_input_tokens + [int64]$u.cache_read_input_tokens
}
function Tok($n) {
    $inv = [Globalization.CultureInfo]::InvariantCulture
    $n = [double]$n
    if ($n -ge 1000000) { return ($n / 1000000).ToString('0.#', $inv) + 'M' }
    if ($n -ge 1000) { return [math]::Round($n / 1000).ToString($inv) + 'K' }
    return $n.ToString($inv)
}

# Rate limits (only present on subscription plans, after the first reply)
$five = $s.rate_limits.five_hour.used_percentage
$seven = $s.rate_limits.seven_day.used_percentage

# --- Save for Herdr --------------------------------------------------------
try {
    $dir = Join-Path $HOME '.config\herdr-app\claude-status'
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $id = if ($s.session_id) { $s.session_id } else { 'unknown' }
    $out = [ordered]@{
        updated    = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        terminal   = $env:HC_TERMINAL_ID
        session_id = $s.session_id
        cwd        = $cwd
        branch     = $branch
        model      = $s.model.display_name
        model_id   = $s.model.id
        version    = $s.version
        context    = $ctx
        ctx_tokens = $ctxTokens
        ctx_size   = $ctxSize
        cost_usd   = $s.cost.total_cost_usd
        five_hour  = $s.rate_limits.five_hour
        seven_day  = $s.rate_limits.seven_day
        raw        = $s
    }
    $json = $out | ConvertTo-Json -Depth 10 -Compress
    $tmp = Join-Path $dir ".$id.tmp"
    [System.IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding $false))
    Move-Item -LiteralPath $tmp -Destination (Join-Path $dir "$id.json") -Force
} catch {}

# --- Status line -----------------------------------------------------------
$Bar = [char]0x2502; $Fork = [char]0x2387
$sep = C '90' " $Bar "
$parts = @()
if ($s.model.display_name) { $parts += C '36' $s.model.display_name }
if ($cwd) { $parts += C '34' (Split-Path $cwd -Leaf) }
if ($branch) { $parts += C '35' "$Fork $branch" }
if ($null -ne $ctx) {
    $t = if ($null -ne $ctxTokens -and $ctxSize) { "$(Tok $ctxTokens)/$(Tok $ctxSize) " } else { '' }
    $parts += C (PctColor $ctx) "ctx $t$ctx%"
}
if ($null -ne $s.cost.total_cost_usd) { $parts += C '37' ('$' + ([double]$s.cost.total_cost_usd).ToString('N2', [Globalization.CultureInfo]::InvariantCulture)) }
$lim = @()
if ($null -ne $five) { $p = [math]::Round([double]$five); $lim += C (PctColor $p) "5h $p%" }
if ($null -ne $seven) { $p = [math]::Round([double]$seven); $lim += C (PctColor $p) "7d $p%" }
if ($lim.Count) { $parts += ($lim -join ' ') }

$line = $parts -join $sep

# Caveman badge (same safety checks as the plugin's own status line)
$flag = Join-Path $HOME '.claude\.caveman-active'
try {
    $item = Get-Item -LiteralPath $flag -Force -ErrorAction Stop
    if (-not ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -and $item.Length -le 64) {
        $mode = ([string](Get-Content -LiteralPath $flag -TotalCount 1)).Trim().ToLowerInvariant() -replace '[^a-z0-9-]', ''
        $valid = @('off','lite','full','ultra','wenyan-lite','wenyan','wenyan-full','wenyan-ultra','commit','review','compress')
        if ($valid -contains $mode) {
            $badge = if ($mode -eq 'full' -or -not $mode) { '[CAVEMAN]' } else { "[CAVEMAN:$($mode.ToUpperInvariant())]" }
            $line += ' ' + "${Esc}[38;5;172m$badge${Esc}[0m"
        }
    }
} catch {}

[Console]::Write($line)
