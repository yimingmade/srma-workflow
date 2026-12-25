# Removes srma-workflow from this PC: the runtime (uv, Python, packages), the skills it installed and the
# install record. Your install folder and its projects are NOT deleted: you choose that.
# Cell Verify Team Copy, if installed as an app from Claude, is removed in the Claude app.
$ErrorActionPreference = 'Stop'
$cfg = Join-Path $env:USERPROFILE '.config\srma-workflow\install.json'
$runtime = Join-Path $env:LOCALAPPDATA 'srma-workflow'
$dest = ''
if (Test-Path -LiteralPath $cfg) { $j = Get-Content -LiteralPath $cfg -Raw | ConvertFrom-Json; if ($j.runtime_dir) { $runtime = $j.runtime_dir }; $dest = $j.install_dir }
$skills = 'srma-extract-annotate', 'generate-unique-views', 'srma-tooling-1512-auto-setup'
$roots = foreach ($r in '.claude\skills', '.agents\skills', '.codex\skills') { Join-Path $env:USERPROFILE $r }
$targets = @($runtime) + @(foreach ($r in $roots) { foreach ($s in $skills) { $p = Join-Path $r $s; if (Test-Path -LiteralPath $p) { $p } } }) + @((Split-Path -Parent $cfg))
Write-Host 'This removes:'; $targets | Where-Object { Test-Path -LiteralPath $_ } | ForEach-Object { Write-Host "  - $_" }
if ($dest) { Write-Host "It keeps your install folder: $dest (delete it yourself if you no longer need it)." }
if ((Read-Host 'Remove these? [y/N]') -notmatch '^(y|yes)$') { Write-Host 'Nothing removed.'; exit 0 }
foreach ($t in $targets) { if (Test-Path -LiteralPath $t) { Remove-Item -LiteralPath $t -Recurse -Force } }
Write-Host 'Done. To remove Cell Verify Team Copy, uninstall it in the Claude app.'
