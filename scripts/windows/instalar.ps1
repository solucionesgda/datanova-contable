# Installs or updates everything on this PC: downloads the latest version of both services, builds them, creates
# the shortcuts (desktop, and start with Windows) and opens the app. Safe to run again: that is how it updates.
# Data, certificates and keys are not touched. No administrator rights needed.
$ErrorActionPreference = 'Stop'

$Contable = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$Fiscal = Join-Path (Split-Path $Contable -Parent) 'datanova-fiscal'
$Produccion = Join-Path $HOME 'datanova-produccion'
$PowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

function Invoke-Paso([string]$Programa, [string[]]$Argumentos) {
  # Native programs write progress to stderr; only the exit code says whether they failed.
  $ErrorActionPreference = 'Continue'
  & $Programa @Argumentos
  if ($LASTEXITCODE -ne 0) { throw "Fallo: $Programa $($Argumentos -join ' ')" }
}

# npm is npm.cmd with the official Node installer and npm.exe with some version managers. npm.ps1 is skipped:
# the execution policy may block it.
function Get-Programa([string]$Nombre) {
  $p = Get-Command $Nombre -All -CommandType Application -ErrorAction SilentlyContinue |
    Where-Object { $_.Source -match '\.(exe|cmd)$' } | Select-Object -First 1
  if ($null -eq $p) { throw "No se encontro $Nombre en esta PC." }
  return $p.Source
}

function Stop-Servicio([int]$Puerto) {
  $ids = Get-NetTCPConnection -LocalPort $Puerto -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
  foreach ($id in $ids) {
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($null -eq $p) { continue }
    if ($p.ProcessName -ne 'node') { throw "El puerto $Puerto lo usa otro programa: $($p.ProcessName)" }
    Stop-Process -Id $id -Force
    [void]$p.WaitForExit(10000)
  }
}

function New-Acceso([string]$Carpeta, [string]$Nombre, [string]$Script, [string]$Extra, [bool]$Oculto) {
  $a = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $Carpeta "$Nombre.lnk"))
  $a.TargetPath = $PowerShell
  $ventana = if ($Oculto) { '-WindowStyle Hidden ' } else { '' }
  $a.Arguments = "-NoProfile -ExecutionPolicy Bypass $ventana-File `"$(Join-Path $PSScriptRoot $Script)`" $Extra".Trim()
  $a.WorkingDirectory = $Contable
  $a.WindowStyle = if ($Oculto) { 7 } else { 1 }
  $a.IconLocation = "$env:SystemRoot\System32\shell32.dll,$(if ($Oculto) { 21 } else { 238 })"
  $a.Save()
}

$detenido = $false
try {
  if (-not (Test-Path (Join-Path $Contable '.env'))) { throw 'Falta el archivo .env de datanova-contable.' }

  # Checked before stopping anything.
  $git = Get-Programa 'git'
  $npm = Get-Programa 'npm'
  [void](Get-Programa 'node')

  $facturar = (Test-Path $Fiscal) -and (Test-Path (Join-Path $Produccion 'emisor.json')) -and
    (Test-Path (Join-Path $Produccion 'apikey.txt'))
  $archivoEnv = Join-Path $Produccion 'produccion.env'
  if ($facturar -and -not (Test-Path $archivoEnv)) {
    # UTF-8 without BOM: the user folder may have accents.
    [System.IO.File]::WriteAllLines($archivoEnv, [string[]]@(
        "FISCAL_DATA_DIR=$Produccion",
        "FISCAL_CONFIG_PATH=$(Join-Path $Produccion 'emisor.json')",
        'FISCAL_ARCA_MODE=wsfe',
        'FISCAL_PORT=8788',
        "FISCAL_API_KEY=$((Get-Content (Join-Path $Produccion 'apikey.txt') -Raw).Trim())"))
  }

  Write-Host 'Deteniendo la version anterior...'
  $detenido = $true
  Stop-Servicio 8790
  Stop-Servicio 8788

  $carpetas = @($Contable)
  if ($facturar) { $carpetas += $Fiscal }
  foreach ($carpeta in $carpetas) {
    Write-Host "Actualizando $(Split-Path $carpeta -Leaf)..."
    Push-Location $carpeta
    try {
      Invoke-Paso $git @('pull', '--ff-only')
      Invoke-Paso $npm @('install', '--no-fund', '--no-audit')
      Invoke-Paso $npm @('run', 'build')
    } finally { Pop-Location }
  }

  $escritorio = [Environment]::GetFolderPath('Desktop')
  New-Acceso $escritorio 'Mis cuentas' 'iniciar.ps1' '-Abrir' $true
  New-Acceso $escritorio 'Actualizar Mis cuentas' 'instalar.ps1' '' $false
  New-Acceso ([Environment]::GetFolderPath('Startup')) 'Mis cuentas (inicio)' 'iniciar.ps1' '' $true

  Write-Host 'Abriendo la app...'
  & $PowerShell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'iniciar.ps1') -Abrir
  if ($LASTEXITCODE -ne 0) { throw 'La app no arranco.' }
  Write-Host ''
  Write-Host 'Listo. Desde ahora se abre con el icono "Mis cuentas" del escritorio.' -ForegroundColor Green
  if (-not $facturar) {
    Write-Host 'Facturar no quedo activado: falta datanova-fiscal o su configuracion de produccion.' -ForegroundColor Yellow
  }
} catch {
  Write-Host ''
  Write-Host "No se pudo terminar: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Tus datos no se tocaron. Manda una captura de esta ventana.'
  # Best effort: leave the services running, as they were before the update.
  if ($detenido) { & $PowerShell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'iniciar.ps1') }
}
Read-Host 'Enter para cerrar'
