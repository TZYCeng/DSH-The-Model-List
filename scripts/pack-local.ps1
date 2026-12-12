# Pack the current version without registering the plugin or touching the user profile.
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if ((Get-Location).Path -ne $root) {throw 'Run from the repository root.'}
if(!(Test-Path dist)){New-Item -ItemType Directory dist | Out-Null}
node scripts/build-client.mjs --check
if ($LASTEXITCODE) {exit $LASTEXITCODE}
$ver=node --input-type=module -e "import manifest from './package.json' with {type:'json'}; console.log(manifest.version)"
if ($LASTEXITCODE -or $ver -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') {throw 'Version missing'}
$json=npm pack --pack-destination dist --ignore-scripts --offline --json | Out-String
if($LASTEXITCODE){exit $LASTEXITCODE}
$listing="dist/dsh-the-model-list-$ver.pack.json"
$json | Set-Content $listing -Encoding utf8NoBOM
node scripts/check-package.mjs $listing
if($LASTEXITCODE){exit $LASTEXITCODE}
$package="dist/dsh-the-model-list-$ver.tgz"
$hash=(Get-FileHash $package -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  dsh-the-model-list-$ver.tgz" | Set-Content "$package.sha256" -Encoding ascii
Get-Item $package | Select-Object Name,Length
$hash
