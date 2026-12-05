# Install or update agy-catgirl-pet into Antigravity's global plugins directory (~/.gemini/config/plugins/agy-catgirl-pet)
# Uses a real directory (not a Windows junction/symlink) so Antigravity's plugin loader discovers it natively.
param(
    [string]$RepoUrl = "https://github.com/Elainadesne/agy-catgirl-pet.git",
    [switch]$LocalCopy
)

$ErrorActionPreference = 'Stop'

$PluginsRoot = Join-Path $env:USERPROFILE '.gemini\config\plugins'
$TargetDir = Join-Path $PluginsRoot 'agy-catgirl-pet'
New-Item -ItemType Directory -Force -Path $PluginsRoot | Out-Null

# Remove legacy junction/symlink if present
if (Test-Path $TargetDir) {
    $item = Get-Item $TargetDir -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        cmd /c rmdir "$TargetDir" | Out-Null
    }
}

if ($LocalCopy) {
    $SourceDir = Split-Path -Parent $PSScriptRoot
    New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
    $exclude = @('node_modules', '.git', 'preview')
    Get-ChildItem -Path $SourceDir -Force | Where-Object { $exclude -notcontains $_.Name } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination $TargetDir -Recurse -Force
    }
} elseif (Test-Path (Join-Path $TargetDir '.git')) {
    Write-Host "Updating existing clone at $TargetDir..."
    git -C $TargetDir pull --ff-only
} else {
    if (Test-Path $TargetDir) {
        Remove-Item -Path $TargetDir -Recurse -Force
    }
    Write-Host "Cloning $RepoUrl -> $TargetDir..."
    git clone --depth 1 $RepoUrl $TargetDir
}

Write-Host "Installing dependencies in $TargetDir..."
Push-Location $TargetDir
try {
    npm install --no-audit --no-fund
} finally {
    Pop-Location
}

Write-Host "Installed agy-catgirl-pet cleanly into $TargetDir"
Write-Host "Open Antigravity -> Customizations / Plugins to confirm agy-catgirl-pet is enabled, and enable its Sidecar (猫娘桌宠)."
