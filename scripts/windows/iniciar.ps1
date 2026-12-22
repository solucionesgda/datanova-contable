# Starts datanova-fiscal (production) and datanova-contable in the background, without windows. Services that
# are already running are left alone, so it is safe to run any number of times. Messages are ASCII on purpose:
# Windows PowerShell 5.1 misreads accents in files without a BOM.
#   -Abrir   also opens the app in the browser (desktop icon). Without it, only starts (when Windows starts).
param([switch]$Abrir)
$ErrorActionPreference = 'Stop'

$Contable = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$Fiscal = Join-Path (Split-Path $Contable -Parent) 'datanova-fiscal'
$EnvFiscal = Join-Path (Join-Path $HOME 'datanova-produccion') 'produccion.env'
$Registros = Join-Path (Join-Path $HOME 'datanova-contable-datos') 'registros'
$Url = 'http://127.0.0.1:8790'

function Test-Puerto([int]$Puerto) {
  $c = New-Object System.Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $Puerto); return $true } catch { return $false } finally { $c.Close() }
}

function Wait-Puerto([int]$Puerto) {
  foreach ($i in 1..60) {
    if (Test-Puerto $Puerto) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

# Version managers put a launcher named node.exe on the PATH: ask it for the real one, from the service folder
# because the version may depend on it (.nvmrc).
function Get-Node([string]$Carpeta) {
  $enPath = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -eq $enPath) { throw 'No se encontro Node en esta PC.' }
  Push-Location $Carpeta
  try { $real = & $enPath.Source -p process.execPath | Select-Object -Last 1 } finally { Pop-Location }
  if ($real -and (Test-Path $real)) { return $real }
  return $enPath.Source
}

function Start-Servicio([string]$Nombre, [string]$Carpeta, [string]$ArchivoEnv, [int]$Puerto) {
  if (Test-Puerto $Puerto) { return }
  $log = Join-Path $Registros "$Nombre.log"
  $err = Join-Path $Registros "$Nombre.error.log"
  foreach ($f in $log, $err) { if (Test-Path $f) { Move-Item $f "$f.anterior" -Force } }
  $node = Get-Node $Carpeta
  Start-Process -FilePath $node -ArgumentList "--env-file=`"$ArchivoEnv`"", 'dist/main.js' -WorkingDirectory $Carpeta `
    -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $err
}

function Show-Aviso([string]$Texto) {
  if (-not $Abrir) { return }
  Add-Type -AssemblyName System.Windows.Forms
  [void][System.Windows.Forms.MessageBox]::Show($Texto, 'Mis cuentas')
}

# --env-file does not override variables that already exist: values left over from a manual session (for
# example the homologacion ones) must not reach the production service.
Get-ChildItem Env: | Where-Object { $_.Name -like 'FISCAL_*' -or $_.Name -like 'CONTABLE_*' } |
  ForEach-Object { Remove-Item "Env:$($_.Name)" }

try {
  New-Item -ItemType Directory -Force $Registros | Out-Null
  if (Test-Path $EnvFiscal) { Start-Servicio 'fiscal' $Fiscal $EnvFiscal 8788 }
  Start-Servicio 'contable' $Contable (Join-Path $Contable '.env') 8790
  if (-not (Wait-Puerto 8790)) {
    Show-Aviso "La app no pudo arrancar. El detalle quedo en $Registros"
    exit 1
  }
  # The app works without fiscal and says so on the Facturar screen, so it opens either way.
  if ($Abrir) { Start-Process $Url }
} catch {
  Show-Aviso "La app no pudo arrancar: $($_.Exception.Message)"
  exit 1
}
