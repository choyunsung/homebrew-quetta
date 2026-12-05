# qwen-setup for Windows: irm https://raw.githubusercontent.com/choyunsung/homebrew-quetta/main/install.ps1 | iex
# Options go in $env:QWEN_SETUP_ARGS (e.g. "--check"). No secrets are stored in this script.
$ErrorActionPreference = 'Stop'
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Host '  x Node.js is missing. Install it first (winget install OpenJS.NodeJS.LTS), then rerun.'; return }
$dir = Join-Path $env:LOCALAPPDATA 'qwen-setup'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$src = 'https://raw.githubusercontent.com/choyunsung/homebrew-quetta/main/libexec/qwen-setup.mjs'
$mjs = Join-Path $dir 'qwen-setup.mjs'
Invoke-WebRequest -UseBasicParsing -Uri $src -OutFile $mjs
$cmd = Join-Path $dir 'qwen-setup.cmd'
[IO.File]::WriteAllText($cmd, "@echo off`r`n`"$node`" `"$mjs`" %*`r`n", (New-Object Text.UTF8Encoding $false))
$argv = @()
if ($env:QWEN_SETUP_ARGS) { $argv = $env:QWEN_SETUP_ARGS -split '\s+' | Where-Object { $_ } }
& $node $mjs @argv
Write-Host "  next time: $cmd   (or rerun this irm line to update)"
