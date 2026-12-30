# Loads the Rizg TickChart web bridge into Edge. The unpacked extension posts live
# TickerChart Net quotes directly to https://rizg.vercel.app/api/live-feed.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Ext = Join-Path $Root "extension"
$Edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
if (-not (Test-Path -LiteralPath $Edge)) {
    $Edge = Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe"
}
if (-not (Test-Path -LiteralPath (Join-Path $Ext "manifest.json"))) {
    throw "extension/manifest.json is missing"
}
if (-not (Test-Path -LiteralPath $Edge)) {
    throw "Microsoft Edge is not installed"
}

Start-Process -FilePath $Edge -ArgumentList @(
    "--disable-features=DisableLoadExtensionCommandLineSwitch",
    "--load-extension=$Ext",
    "edge://extensions/",
    "https://www.tickerchart.net/app/ar",
    "https://rizg.vercel.app/"
)
Write-Host "Opened Edge with the Rizg web bridge. Keep TickerChart Net open on the Saudi watchlist."
