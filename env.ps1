# Dot-source before a command: . .\env.ps1
# Everything lives in .toolchain; nothing is installed system-wide.
$AptioRoot = $PSScriptRoot
$tc = Join-Path $AptioRoot '.toolchain'
$env:RUSTUP_HOME = "$tc\rustup"
$env:CARGO_HOME = "$tc\cargo"
$env:npm_config_cache = "$tc\npm-cache"
$env:PLAYWRIGHT_BROWSERS_PATH = "$tc\playwright"
$env:EMSDK_PYTHON = "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe"
$env:EM_CONFIG = "$tc\emscripten.config"
$env:EM_CACHE = "$tc\em-cache"
$git = 'C:\Program Files\Microsoft Visual Studio\2022\Community\Common7\IDE\CommonExtensions\Microsoft\TeamFoundation\Team Explorer\Git\cmd'
$env:PATH = "$tc\node;$tc\cargo\bin;$tc\emscripten\install\emscripten;$tc\emscripten\install\bin;$AptioRoot\node_modules\.bin;$git;$env:PATH"
Set-Location $AptioRoot
