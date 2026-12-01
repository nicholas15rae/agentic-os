<#
 remote-readiness-admin.ps1 - the Windows settings for "leave the house, use the phone" that need admin.
 Run once from an elevated PowerShell (right-click > Run as administrator):
     powershell -NoProfile -ExecutionPolicy Bypass -File "G:\agentic os\scripts\remote-readiness-admin.ps1"
 Safe to re-run. Prints each setting before and after. Changes:
   1. Wired / Wi-Fi adapters: Windows may not turn them off to save power.
   2. Windows Update: no automatic restart while you are signed in (installs still happen; the
      restart waits for you). Active hours stay as they are.
   3. NetBird service: starts with Windows (already Automatic) and restarts itself if it crashes.
   4. Sleep and hibernate on AC: never (already set without admin; re-applied here).
 Undo: see the matching "undo" line printed for each change.
 Keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI).
#>
$ErrorActionPreference = 'Continue'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Write-Host 'Run this from an elevated PowerShell (Run as administrator).' -ForegroundColor Red; exit 1 }

Write-Host '== 1. Network adapters: no power-saving turn-off' -ForegroundColor Cyan
Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | ForEach-Object {
    $name = $_.Name
    try {
        $before = (Get-NetAdapterPowerManagement -Name $name -ErrorAction Stop).AllowComputerToTurnOffDevice
        Set-NetAdapterPowerManagement -Name $name -AllowComputerToTurnOffDevice Disabled -ErrorAction Stop
        $after = (Get-NetAdapterPowerManagement -Name $name).AllowComputerToTurnOffDevice
        Write-Host ("  {0}: AllowComputerToTurnOffDevice {1} -> {2}   (undo: Set-NetAdapterPowerManagement -Name '{0}' -AllowComputerToTurnOffDevice Enabled)" -f $name, $before, $after)
    } catch { Write-Host "  ${name}: could not change ($($_.Exception.Message))" -ForegroundColor Yellow }
}

Write-Host '== 2. Windows Update: no automatic restart while signed in' -ForegroundColor Cyan
$au = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU'
if (-not (Test-Path $au)) { New-Item -Path $au -Force | Out-Null }
$before = (Get-ItemProperty $au -ErrorAction SilentlyContinue).NoAutoRebootWithLoggedOnUsers
Set-ItemProperty -Path $au -Name NoAutoRebootWithLoggedOnUsers -Type DWord -Value 1
Write-Host "  NoAutoRebootWithLoggedOnUsers $before -> 1   (undo: Remove-ItemProperty '$au' NoAutoRebootWithLoggedOnUsers)"
$ux = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings' -ErrorAction SilentlyContinue
Write-Host ("  Active hours (unchanged): {0}:00 to {1}:00" -f $ux.ActiveHoursStart, $ux.ActiveHoursEnd)

Write-Host '== 3. NetBird service: automatic start, restart on crash' -ForegroundColor Cyan
$svc = Get-Service -Name NetBird -ErrorAction SilentlyContinue
if ($svc) {
    if ($svc.StartType -ne 'Automatic') { Set-Service -Name NetBird -StartupType Automatic }
    & sc.exe failure NetBird reset= 86400 actions= restart/5000/restart/10000/restart/30000 | Out-Null
    Write-Host ("  NetBird: StartType {0}, status {1}; on failure: restart after 5 s, 10 s, 30 s   (undo: sc.exe failure NetBird reset= 0 actions= //)" -f (Get-Service NetBird).StartType, (Get-Service NetBird).Status)
} else { Write-Host '  NetBird service not found' -ForegroundColor Yellow }

Write-Host '== 4. Sleep / hibernate on AC: never' -ForegroundColor Cyan
powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP STANDBYIDLE 0
powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP HIBERNATEIDLE 0
powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP UNATTENDSLEEP 0
powercfg /setactive SCHEME_CURRENT
Write-Host '  sleep, hibernate and unattended sleep on AC: never (the screen may still turn off)'

Write-Host ''
Write-Host 'Done. Also check in app.netbird.io: Peers > this PC > turn OFF "Login expiration" so the mesh never asks this PC to log in again while you are out.' -ForegroundColor Green
