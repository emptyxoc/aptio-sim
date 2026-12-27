# Reproduces packages\parser-wasm\wasm from the pinned sources in third_party.
#   build.ps1            both files
#   build.ps1 -Only cpp  only uefitool.wasm        build.ps1 -Only rust  only ifrextractor.wasm
#   build.ps1 -Clean     forgets the working copies and object files first
# Needs env.ps1's toolchain: Node, Emscripten 7.0.5, Rust with wasm32-unknown-unknown, git.
param([ValidateSet('all', 'cpp', 'rust')][string]$Only = 'all', [switch]$Clean)
$ErrorActionPreference = 'Stop'

$UefiToolCommit = '984316690e029bcfbfbcd0daa50b85989f73e0e4'
$IfrExtractorCommit = 'b1b9b36c00e3209ff0b1d2a76f10cb17e339473d'

$pkg = $PSScriptRoot
$root = (Resolve-Path "$pkg\..\..").Path
. "$root\env.ps1"
$work = "$root\.toolchain\tmp\wasm-builder\build"
$install = "$root\.toolchain\emscripten\install"
$out = "$pkg\wasm"
$env:APTIO_EMSCRIPTEN = "$install\emscripten"

if ($Clean -and (Test-Path $work)) { Remove-Item $work -Recurse -Force -Confirm:$false }
New-Item -ItemType Directory -Force $work, $out | Out-Null

function Assert-Native([string]$What) { if ($LASTEXITCODE -ne 0) { throw "$What failed ($LASTEXITCODE)" } }

# A fresh copy of the pinned commit with our patch. The clone in third_party stays untouched.
function New-PatchedCopy([string]$Name, [string]$Commit, [string]$Patch) {
  $clone = "$root\third_party\$Name"
  $head = (git -C $clone rev-parse HEAD).Trim()
  if ($head -ne $Commit) { throw "$Name is at $head, expected $Commit" }
  $copy = "$work\$Name"
  $stamp = "$copy.stamp"
  $key = $Commit + ' ' + (Get-FileHash $Patch -Algorithm SHA256).Hash
  if ((Test-Path $stamp) -and (Get-Content $stamp -Raw).Trim() -eq $key) { return $copy }
  if (Test-Path $copy) { Remove-Item $copy -Recurse -Force -Confirm:$false }
  New-Item -ItemType Directory $copy | Out-Null
  # LF line ends as in the repository, whatever this machine is set to: the patches have LF too
  git -C $clone -c core.autocrlf=false -c core.eol=lf archive --format=zip -o "$copy.zip" $Commit
  Assert-Native 'git archive'
  Expand-Archive "$copy.zip" $copy -Force
  Remove-Item "$copy.zip" -Confirm:$false
  Push-Location $copy
  # The copy is no repository; without this git would look for one above it and skip the files
  $env:GIT_CEILING_DIRECTORIES = $work
  git -c core.autocrlf=false apply -p1 --whitespace=nowarn $Patch
  Assert-Native 'git apply'
  Pop-Location
  $env:GIT_CEILING_DIRECTORIES = $null
  Set-Content $stamp $key -Encoding ascii
  return $copy
}

if ($Only -ne 'rust') {
  if (-not (Test-Path $env:EM_CONFIG)) {
    $config = "LLVM_ROOT = r'$install\bin'`nBINARYEN_ROOT = r'$install'`nNODE_JS = r'$root\.toolchain\node\node.exe'`n"
    [IO.File]::WriteAllText($env:EM_CONFIG, $config)
  }
  # The release ships ready system libraries; copying them saves building them
  if (-not (Test-Path "$env:EM_CACHE\sysroot")) { Copy-Item "$install\emscripten\cache" $env:EM_CACHE -Recurse }
  $source = New-PatchedCopy 'UEFITool' $UefiToolCommit "$pkg\patches\uefitool-wasm.patch"
  node "$pkg\tools\build-uefitool.mjs" $source "$work\obj" "$out\uefitool.wasm"
  Assert-Native 'UEFITool build'
}

if ($Only -ne 'cpp') {
  $source = New-PatchedCopy 'IFRExtractor-RS' $IfrExtractorCommit "$pkg\patches\ifrextractor-wasm.patch"
  Copy-Item "$pkg\native\ifrextractor_api.rs" "$source\src\api.rs" -Force
  $env:CARGO_TARGET_DIR = "$work\cargo-target"
  # Paths of this machine would otherwise end up in panic messages
  $env:RUSTFLAGS = "-Awarnings --remap-path-prefix=$source=ifrextractor --remap-path-prefix=$env:CARGO_HOME=cargo -Clink-arg=-zstack-size=8388608 -Clink-arg=--max-memory=1073741824"
  cargo build --quiet --manifest-path "$source\Cargo.toml" --lib --release --target wasm32-unknown-unknown --locked
  Assert-Native 'cargo build'
  $env:RUSTFLAGS = $null
  $env:CARGO_TARGET_DIR = $null
  $built = "$work\cargo-target\wasm32-unknown-unknown\release\ifrextractor.wasm"
  & "$install\bin\wasm-opt.exe" -O2 --strip-debug --strip-producers --enable-bulk-memory --enable-sign-ext --enable-mutable-globals --enable-nontrapping-float-to-int --enable-multivalue --enable-reference-types -o "$out\ifrextractor.wasm" $built
  Assert-Native 'wasm-opt'
}

Get-ChildItem "$out\*.wasm" | ForEach-Object { '{0}  {1} bytes  {2}' -f $_.Name, $_.Length, (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower() }
