# Run in a fresh pwsh process. Node and npm-cli.js are explicit so PATH cannot pick another major.
param([Parameter(Mandatory)][string]$Node, [Parameter(Mandatory)][string]$NpmCli, [switch]$WithPackages)
$ErrorActionPreference = 'Stop'
$nodeBin = (Get-Item -LiteralPath $Node).FullName
$npm = (Get-Item -LiteralPath $NpmCli).FullName
$env:PATH = (Split-Path $nodeBin) + [IO.Path]::PathSeparator + $env:PATH
$root = (Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
if (!$env:COMPAT_BASE) { throw 'Set COMPAT_BASE first' }
$work = Join-Path ([IO.Path]::GetTempPath()) ('tl-pack-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$env:npm_config_cache = "$work/cache"
$env:npm_config_userconfig = "$work/no-user-config"
$env:npm_config_offline = 'true'
$env:npm_config_audit = 'false'
$env:npm_config_fund = 'false'
$env:npm_config_update_notifier = 'false'
Get-ChildItem Env: | Where-Object { $_.Name -match '^(WHALE_|THEN_LATER_)' } | ForEach-Object {
  [Environment]::SetEnvironmentVariable($_.Name, $null, 'Process')
}
$env:THEN_LATER_LANG = 'zh'
function Invoke-CompatNode {
  & $nodeBin @args
  if ($LASTEXITCODE) { throw "Node failed ($LASTEXITCODE) $args" }
}
Write-Output "work $work"
Invoke-CompatNode --version
Invoke-CompatNode $npm --version
foreach ($side in 'base','current') {
  $src = if ($side -eq 'base') { $env:COMPAT_BASE } else { $root }
  $stage = "$work/$side"
  $homeDir = "$stage/consumer"
  New-Item -ItemType Directory -Path "$stage/packages","$stage/docs/en",$homeDir | Out-Null
  foreach ($p in 'core','mcp') {
    Copy-Item -Recurse -LiteralPath "$src/packages/$p" -Destination "$stage/packages/$p"
  }
  Copy-Item -Recurse -LiteralPath "$src/schemas" -Destination "$stage/schemas"
  foreach ($doc in 'contract-v1-zh.md','tutorial.md','en/tutorial.md') {
    Copy-Item -LiteralPath "$src/docs/$doc" -Destination "$stage/docs/$doc"
  }
  $list = @('core','mcp')
  if ($WithPackages) {
    foreach ($p in 'desk','drafts','emotion','emotion-intake','learning') {
      Copy-Item -Recurse -LiteralPath "$root/packages/$p" -Destination "$stage/packages/$p"
      $list += $p
    }
  }
  foreach ($p in $list) {
    Push-Location -LiteralPath "$stage/packages/$p"
    try { Invoke-CompatNode $npm pack --silent --offline --ignore-scripts=false --pack-destination $stage }
    finally { Pop-Location }
  }
  Push-Location -LiteralPath $homeDir
  try {
    Set-Content -Encoding ascii -LiteralPath package.json -Value '{"name":"compat-consumer","private":true,"type":"module"}'
    $archives = @(Get-ChildItem -LiteralPath $stage -Filter '*.tgz' -File | ForEach-Object { $_.FullName })
    if ($archives.Count -ne $list.Count) { throw 'Missing tarball' }
    Invoke-CompatNode $npm install --offline --ignore-scripts --no-save @archives
    Copy-Item -LiteralPath "$PSScriptRoot/consumer.mjs" -Destination .
    $cli = 'node_modules/then-later/bin/cli.mjs'
    $row = Invoke-CompatNode $cli write --data "$homeDir/data" --text paper-boat | ConvertFrom-Json
    if (!$row.id) { throw 'Missing id' }
    $reply = Invoke-CompatNode $cli read --data "$homeDir/data" --id $row.id | ConvertFrom-Json
    if ($reply.items[0].text -ne 'paper-boat') { throw 'Wrong CLI result' }
    Invoke-CompatNode ./consumer.mjs $row.id $src
    if ($WithPackages) {
      Copy-Item -LiteralPath "$PSScriptRoot/sidecars.mjs" -Destination .
      Invoke-CompatNode ./sidecars.mjs
    }
    Write-Output "PASS $side"
  } finally { Pop-Location }
}
