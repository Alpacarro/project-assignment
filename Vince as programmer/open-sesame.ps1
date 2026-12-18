# Starts every local website (skipping any already running) and opens them in the browser.
# Usage from any PowerShell window:  Open Sesame!
# Kept ASCII-only and Windows PowerShell 5.1 compatible (Windows Terminal's default shell).

$root = $PSScriptRoot
$logDir = Join-Path $env:LOCALAPPDATA 'OpenSesame\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) {
    Write-Host 'Node.js was not found on PATH. Install Node.js and try again.' -ForegroundColor Red
    return
}

$services = @(
    @{ Name = 'WS retrieval';            Port = 4000; Dir = 'hw-retrieval-lookup\server';   Args = @('src/index.js');    Url = 'http://127.0.0.1:4000' }
    @{ Name = 'FT retrieval';            Port = 4100; Dir = 'ft-retrieval-lookup\server';   Args = @('src/index.js');    Url = 'http://127.0.0.1:4100' }
    @{ Name = 'WS hardware map API';     Port = 4170; Dir = 'ws-hardware-map';              Args = @('server/index.js'); Url = $null }
    @{ Name = 'WS hardware map';         Port = 5180; Dir = 'ws-hardware-map';              Args = @('node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5180', '--strictPort'); Url = 'http://127.0.0.1:5180' }
    @{ Name = 'HWC project planner';     Port = 5181; Dir = 'hwc-project-planner';          Args = @('server.js');       Url = 'http://127.0.0.1:5181'; Env = @{ HW_MAP_URL = 'http://127.0.0.1:5180' } }
    @{ Name = 'HW entry accumulation';   Port = 4200; Dir = 'hw-entry-accumulation\server'; Args = @('src/index.js');    Url = 'http://127.0.0.1:4200' }
)

function Test-Listening([int]$Port) {
    [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

Write-Host ''
Write-Host '  Open Sesame! Starting your websites...' -ForegroundColor Cyan
Write-Host ''

foreach ($s in $services) {
    if (Test-Listening $s.Port) {
        $s.Status = 'already running'
        continue
    }
    $safeName = $s.Name -replace '[^A-Za-z0-9]+', '-'
    $previous = @{}
    if ($s.Env) {
        foreach ($k in $s.Env.Keys) {
            $previous[$k] = [Environment]::GetEnvironmentVariable($k, 'Process')
            [Environment]::SetEnvironmentVariable($k, $s.Env[$k], 'Process')
        }
    }
    try {
        Start-Process -FilePath $node -ArgumentList $s.Args -WorkingDirectory (Join-Path $root $s.Dir) `
            -WindowStyle Hidden `
            -RedirectStandardOutput (Join-Path $logDir "$safeName.out.log") `
            -RedirectStandardError (Join-Path $logDir "$safeName.err.log") | Out-Null
        $s.Status = 'starting'
    } catch {
        $s.Status = "failed to start: $($_.Exception.Message)"
    } finally {
        foreach ($k in $previous.Keys) { [Environment]::SetEnvironmentVariable($k, $previous[$k], 'Process') }
    }
}

$deadline = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $deadline) {
    $waiting = @($services | Where-Object { $_.Status -eq 'starting' -and -not (Test-Listening $_.Port) })
    if ($waiting.Count -eq 0) { break }
    Start-Sleep -Milliseconds 500
}

foreach ($s in $services) {
    if ($s.Status -eq 'starting') {
        if (Test-Listening $s.Port) { $s.Status = 'started' } else { $s.Status = 'NOT responding (see logs)' }
    }
    $color = 'Green'
    if ($s.Status -notin @('started', 'already running')) { $color = 'Red' }
    Write-Host ('  {0,-24} port {1}  {2}' -f $s.Name, $s.Port, $s.Status) -ForegroundColor $color
}

foreach ($s in $services) {
    if ($s.Url -and (Test-Listening $s.Port)) { Start-Process $s.Url }
}

Write-Host ''
Write-Host "  Logs: $logDir" -ForegroundColor DarkGray
Write-Host '  The websites keep running after you close this window (until you sign out or restart).' -ForegroundColor DarkGray
Write-Host ''
