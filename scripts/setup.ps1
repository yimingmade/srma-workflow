<#
srma-workflow setup for Windows 10 22H2 or Windows 11 (x64 or ARM64), Windows PowerShell 5.1 or PowerShell 7.

What it does, in order:
  1. Asks where to set up (default: your Desktop, even when OneDrive moved it) and checks the folder.
  2. Copies Cell Verify Team Copy, the skills, the demo project and helper scripts there.
     Re-running updates them and keeps your projects folder.
  3. Installs uv, Python 3.12, PyMuPDF and pandas into %LOCALAPPDATA%\srma-workflow
     (outside OneDrive, no administrator rights, no PATH or policy change).
  4. Writes this computer's demo path into Cell Verify, installs the skills where Claude Code and
     Codex find them, records the install in %USERPROFILE%\.config\srma-workflow\install.json
     and runs a health check.

Run: powershell -NoProfile -ExecutionPolicy Bypass -File setup.ps1 [-Dest <folder>] [-Yes] [-NoSkills] [-DryRun]
     (-ExecutionPolicy Bypass applies to this one process only)
#>
param(
  [string]$Dest = $env:SRMA_DEST,
  [switch]$Yes,
  [switch]$NoSkills,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$UvVersion = '0.13.15'
$PyVersion = '3.12'
$AppFolderName = 'SRMA-Workflow'
$Repo = Split-Path -Parent $PSScriptRoot
$Runtime = if ($env:SRMA_RUNTIME) { $env:SRMA_RUNTIME } else { Join-Path $env:LOCALAPPDATA 'srma-workflow' }
$ConfigDir = Join-Path $env:USERPROFILE '.config\srma-workflow'
$Desktop = [Environment]::GetFolderPath('Desktop')      # the real Desktop, which may be OneDrive\Desktop
$Documents = [Environment]::GetFolderPath('MyDocuments')
$LogTmp = [IO.Path]::GetTempFileName()

function Log([string]$m) { $line = '{0}  {1}' -f (Get-Date -Format 'HH:mm:ss'), $m; Write-Host $line; Add-Content -LiteralPath $LogTmp -Value $line -Encoding UTF8 }
function Finish([int]$code) {
  if (-not $DryRun -and $script:Dest -and (Test-Path -LiteralPath $script:Dest)) {
    Get-Content -LiteralPath $LogTmp | Add-Content -LiteralPath (Join-Path $script:Dest 'setup-log.txt') -Encoding UTF8
    Write-Host ('Log: ' + (Join-Path $script:Dest 'setup-log.txt'))
  }
  Remove-Item -LiteralPath $LogTmp -ErrorAction SilentlyContinue
  exit $code
}
function Fail([string]$m) { Log "FAIL $m"; Log 'Setup stopped. See docs\TROUBLESHOOTING.md in the srma-workflow folder.'; Finish 1 }
function Native([string]$exe, [string[]]$argList, [string]$what) {
  if ($DryRun) { Log "dry-run: $what"; return 0 }
  # Windows PowerShell 5.1 turns a native program's stderr into errors; 'Stop' would abort on harmless progress text.
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $out = & $exe @argList 2>&1; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $prev }
  foreach ($l in $out) { Add-Content -LiteralPath $LogTmp -Value "$l" -Encoding UTF8 }
  return $code
}
function PyStep([string[]]$argList, [string]$what) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $out = & $script:Py @argList 2>&1; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $prev }
  foreach ($l in $out) { Write-Host "$l"; Add-Content -LiteralPath $LogTmp -Value "$l" -Encoding UTF8 }
  if ($code -ne 0) { Fail $what }
  return $out
}
# Turn what a person types or pastes into a plain path: trims spaces and quotes, expands ~ and %VARS%.
function Clean-Path([string]$p) {
  $p = $p.Trim().Trim('"').Trim("'").Trim()
  if ($p -eq '~') { $p = $env:USERPROFILE } elseif ($p.StartsWith('~\') -or $p.StartsWith('~/')) { $p = Join-Path $env:USERPROFILE $p.Substring(2) }
  $p = [Environment]::ExpandEnvironmentVariables($p)
  return $p.TrimEnd('\', '/')
}

Log "srma-workflow setup (Windows) from: $Repo"

# 1. Preflight ------------------------------------------------------------------------------------
if ($env:OS -ne 'Windows_NT') { Fail 'this is the Windows setup; on a Mac double-click install-mac.command' }
$build = [Environment]::OSVersion.Version.Build
if ($build -lt 19045) { Fail "Windows build $build is too old (needs Windows 10 22H2 = 19045, or Windows 11)" }
Log ('PASS Windows build {0} ({1}), PowerShell {2}' -f $build, $env:PROCESSOR_ARCHITECTURE, $PSVersionTable.PSVersion)
foreach ($f in 'app\cell-verify-team-copy\app.js', 'skills\srma-extract-annotate\SKILL.md', 'demo-project\master-data-extract-annotate\db_exports\master_rows.csv', 'scripts\requirements.txt') {
  if (-not (Test-Path -LiteralPath (Join-Path $Repo $f))) { Fail "download incomplete: $f is missing. Download the repository again (Code > Download ZIP) and choose Extract All before running setup" }
}
$Version = (Get-Content -LiteralPath (Join-Path $Repo 'VERSION') -TotalCount 1)
Log "PASS srma-workflow $Version"

# 2. Where to set up --------------------------------------------------------------------------------
$Prev = ''
$cfgPath = Join-Path $ConfigDir 'install.json'
if (Test-Path -LiteralPath $cfgPath) { try { $Prev = (Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json).install_dir } catch { $Prev = '' } }
$DefaultDest = if ($Prev) { $Prev } else { Join-Path $Desktop $AppFolderName }
if (-not $Dest) {
  if ($Yes -or [Console]::IsInputRedirected) {
    $Dest = $DefaultDest
  } else {
    Write-Host ''
    Write-Host 'Where should srma-workflow be set up?'
    if ($Prev) { Write-Host "  1) Where it is now: $Prev   [press Enter]" } else { Write-Host "  1) Desktop: $(Join-Path $Desktop $AppFolderName)   [press Enter]" }
    Write-Host "  2) Documents: $(Join-Path $Documents $AppFolderName)"
    Write-Host "  3) Choose a folder (srma-workflow goes inside it, in a folder called $AppFolderName)"
    Write-Host '  4) Type or paste a folder'
    $choice = Read-Host 'Choose 1-4'
    if (-not $choice) { $choice = '1' }
    switch ($choice) {
      '1' { $Dest = $DefaultDest }
      '2' { $Dest = Join-Path $Documents $AppFolderName }
      '3' {
        Add-Type -AssemblyName System.Windows.Forms
        $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
        $dlg.Description = "Choose the folder that will hold $AppFolderName"
        if ($dlg.ShowDialog() -ne 'OK') { Fail 'no folder chosen' }
        $Dest = Join-Path $dlg.SelectedPath $AppFolderName
      }
      '4' { $typed = Read-Host 'Folder to set up in (it will be created if needed)'; if (-not $typed) { Fail 'no folder typed' }; $Dest = $typed }
      default { Fail 'please choose 1, 2, 3 or 4' }
    }
  }
}
$Dest = Clean-Path $Dest
if (-not [IO.Path]::IsPathRooted($Dest)) { Fail "the folder must be a full path such as C:\Users\you\Documents\$AppFolderName (you gave: $Dest)" }
if ($Dest -match "['""]") { Fail "the folder path can't contain quotes: $Dest" }
if (($Dest + '\').StartsWith($Repo + '\', [StringComparison]::OrdinalIgnoreCase)) { Fail 'choose a folder outside the downloaded srma-workflow folder, so you can delete the download later' }
if ($Dest.Length -gt 150) { Fail "the folder path is too long ($($Dest.Length) characters); choose a shorter one, such as C:\$AppFolderName" }
if ($Dest -like '*OneDrive*') { Log "NOTE $Dest is in OneDrive. That works; keep Cell Verify projects you edit on one computer at a time." }
$Parent = Split-Path -Parent $Dest
if (-not (Test-Path -LiteralPath $Parent)) { if (-not $DryRun) { New-Item -ItemType Directory -Force -Path $Parent | Out-Null } }
if (-not $DryRun) {
  try { $t = Join-Path $Parent '.srma-write-test'; Set-Content -LiteralPath $t -Value 'x'; Remove-Item -LiteralPath $t }
  catch { Fail "can't write to $Parent. If Windows Security 'Controlled folder access' is on, allow PowerShell in Windows Security > Virus & threat protection > Ransomware protection, or choose another folder" }
  $drive = (Get-Item -LiteralPath $Parent).PSDrive
  if ($drive -and $drive.Free -lt 1GB) { Fail "less than 1 GB free on drive $($drive.Name):" }
}
Log "PASS install folder: $Dest"

# 3. Copy (an update keeps projects) ----------------------------------------------------------------
if (Test-Path -LiteralPath $Dest) { Log "Updating $Dest (your projects folder is kept)" } else { Log "Creating $Dest" }
if (-not $DryRun) {
  New-Item -ItemType Directory -Force -Path (Join-Path $Dest 'projects') | Out-Null
  foreach ($pair in @(@('app\cell-verify-team-copy', 'cell-verify-team-copy'), @('skills', 'skills'), @('scripts', 'scripts'), @('tools', 'tools'), @('docs', 'docs'))) {
    $src = Join-Path $Repo $pair[0]; $dst = Join-Path $Dest $pair[1]
    if (-not (Test-Path -LiteralPath $src)) { continue }
    if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }
    Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
  }
  foreach ($f in 'README.md', 'VERSION', 'CHANGELOG.md') { $src = Join-Path $Repo $f; if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $Dest -Force } }
  $demo = Join-Path $Dest 'projects\demo'
  if (Test-Path -LiteralPath $demo) { Log 'Demo project already present, left as is' } else { Copy-Item -LiteralPath (Join-Path $Repo 'demo-project') -Destination $demo -Recurse -Force }
  Get-ChildItem -LiteralPath $Dest -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
}
Log 'PASS files copied'

# 4. uv, Python and packages, outside OneDrive -----------------------------------------------------
$env:UV_INSTALL_DIR = Join-Path $Runtime 'bin'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $Runtime 'python'
$env:UV_CACHE_DIR = Join-Path $Runtime 'cache'
$env:UV_NO_MODIFY_PATH = '1'
$env:UV_PYTHON_PREFERENCE = 'only-managed'
$uv = Join-Path $env:UV_INSTALL_DIR 'uv.exe'
$Venv = Join-Path $Runtime 'venv'
$script:Py = Join-Path $Venv 'Scripts\python.exe'
if (Test-Path -LiteralPath $uv) {
  Log ('PASS uv already installed (' + (& $uv --version) + ')')
} else {
  if (-not $Yes -and -not $DryRun) {
    Write-Host ''
    Write-Host "Setup needs to download uv $UvVersion (from astral.sh or GitHub) and Python ${PyVersion}: about 60 MB."
    Write-Host "They go into $Runtime and nothing else on this PC changes."
    $ans = Read-Host 'Download now? [y/N]'
    if ($ans -notmatch '^(y|yes)$') { Fail 'download declined' }
  }
  Log "Downloading uv $UvVersion"
  if (-not $DryRun) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    New-Item -ItemType Directory -Force -Path $env:UV_INSTALL_DIR | Out-Null
    $ok = $false
    foreach ($url in "https://astral.sh/uv/$UvVersion/install.ps1", "https://github.com/astral-sh/uv/releases/download/$UvVersion/uv-installer.ps1") {
      try {
        # Run the official installer in its own PowerShell process, so an 'exit' inside it cannot end this script.
        $inst = Join-Path $env:TEMP ('uv-installer-{0}.ps1' -f [guid]::NewGuid())
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $inst
        [void](Native 'powershell.exe' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $inst) 'uv installer')
        Remove-Item -LiteralPath $inst -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $uv) { $ok = $true; break }
      } catch { Add-Content -LiteralPath $LogTmp -Value "uv download from $url failed: $_" }
    }
    if (-not $ok) { Fail 'could not download uv (no internet, or a firewall blocks astral.sh and github.com)' }
  }
  Log 'PASS uv installed'
}
Log "Installing Python $PyVersion and packages (first run takes 1-3 minutes)"
if ((Native $uv @('python', 'install', $PyVersion) "Python $PyVersion install") -ne 0) {
  Log 'Python download failed; retrying from GitHub'
  $env:UV_PYTHON_INSTALL_MIRROR = 'https://github.com/astral-sh/python-build-standalone/releases/download'
  if ((Native $uv @('python', 'install', $PyVersion) "Python $PyVersion install") -ne 0) { Fail "Python $PyVersion install failed (see log)" }
}
if (-not (Test-Path -LiteralPath $script:Py)) { if ((Native $uv @('venv', '--python', $PyVersion, $Venv) 'create venv') -ne 0) { Fail "could not create $Venv" } }
if ((Native $uv @('pip', 'install', '--python', $script:Py, '-r', (Join-Path $Repo 'scripts\requirements.txt')) 'package install') -ne 0) { Fail 'package install failed (see log)' }
Log "PASS Python environment: $($script:Py)"
if ($DryRun) { Log 'dry-run: stopping before configuration'; Finish 0 }

# 5. Configure Cell Verify, skills, launchers, record --------------------------------------------------
$env:PYTHONIOENCODING = 'utf-8'
[void](PyStep @((Join-Path $Dest 'scripts\configure_app.py'), $Dest) 'configure Cell Verify')

$skillTargets = @()
$doSkills = -not $NoSkills
if ($doSkills -and -not $Yes -and -not [Console]::IsInputRedirected) {
  $ans = Read-Host 'Install the skills for Claude Code and Codex (.claude\skills, .agents\skills, .codex\skills in your user folder)? [Y/n]'
  if ($ans -match '^(n|no)$') { $doSkills = $false }
}
if ($doSkills) {
  $out = PyStep @((Join-Path $Dest 'scripts\install_skills.py'), (Join-Path $Dest 'skills'), '--home', $env:USERPROFILE, '--backup', (Join-Path $Runtime 'skill-backups')) 'install skills'
  foreach ($l in $out) { if ("$l" -like 'TARGETS *') { $skillTargets = "$l".Substring(8).Split(';') | Where-Object { $_ } } }
} else { Log 'Skills not installed for Claude Code/Codex (you chose not to)' }
[void](PyStep @((Join-Path $Dest 'scripts\install_skills.py'), (Join-Path $Dest 'skills'), '--package-only', (Join-Path $Dest 'skills-for-claude-app')) 'package skills')

# Browser launcher, for computers without the Claude desktop app
$launcher = "@echo off`r`nrem Opens Cell Verify Team Copy in your web browser from this computer only. Close this window to stop it.`r`n""$($script:Py)"" ""$Dest\scripts\serve_cell_verify.py"" ""$Dest\cell-verify-team-copy""`r`n"
[IO.File]::WriteAllText((Join-Path $Dest 'open-cell-verify-in-browser.cmd'), $launcher, [Text.Encoding]::ASCII)
Copy-Item -LiteralPath (Join-Path $Repo 'scripts\uninstall.ps1') -Destination (Join-Path $Dest 'uninstall.ps1') -Force
$un = "@echo off`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File ""%~dp0uninstall.ps1""`r`npause`r`n"
[IO.File]::WriteAllText((Join-Path $Dest 'uninstall.cmd'), $un, [Text.Encoding]::ASCII)

New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
$record = [ordered]@{
  install_dir = $Dest; python = $script:Py; runtime_dir = $Runtime; version = $Version
  demo_project = (Join-Path $Dest 'projects\demo'); skill_folders = @($skillTargets)
  os = "Windows build $build"; installed_at = (Get-Date -Format 's')
}
[IO.File]::WriteAllText($cfgPath, ($record | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))   # no BOM, so any JSON reader can open it
Log "PASS recorded install in $cfgPath"

[void](PyStep @((Join-Path $Dest 'scripts\healthcheck.py'), $Dest) 'health check (see the FAIL lines above)')
Log "DONE. srma-workflow is set up in: $Dest"
Log 'Next: in the Claude desktop app, say "Run SRMA tooling 1512 Auto Setup" to install Cell Verify as an app,'
Log 'or double-click open-cell-verify-in-browser.cmd in that folder.'
Finish 0
