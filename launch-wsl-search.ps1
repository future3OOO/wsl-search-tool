$ErrorActionPreference = "Stop"

$appDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$electron = Join-Path $appDir "node_modules\.bin\electron.cmd"

if (-not (Test-Path $electron)) {
  throw "Electron is not installed. Run npm install in $appDir first."
}

$logDir = Join-Path $env:LOCALAPPDATA "WSL Search Tool\Logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

Start-Process `
  -FilePath $electron `
  -ArgumentList "." `
  -WorkingDirectory $appDir `
  -WindowStyle Hidden `
  -RedirectStandardOutput (Join-Path $logDir "launcher.out.log") `
  -RedirectStandardError (Join-Path $logDir "launcher.err.log")
