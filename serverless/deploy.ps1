# Deploy the DevSecOps App AI proxy to Cloudflare Workers (Windows PowerShell).
#
# Run it (one line, from anywhere):
#   powershell -ExecutionPolicy Bypass -File "G:\DevSecOps\app\serverless\deploy.ps1"
#
# It sets up a Worker project in your home folder, then uses `npx wrangler`
# (so you do NOT need wrangler installed or on PATH). You will be asked to:
#   1) sign in to Cloudflare (browser opens),
#   2) paste your OpenAI key ONCE (stored as a server-side secret),
#   3) and it deploys, printing your https://...workers.dev URL.
# Send that URL to Claude to wire it into the site + app.

$ErrorActionPreference = "Stop"

$src = Join-Path $PSScriptRoot "ai-proxy.js"
if (-not (Test-Path $src)) { throw "ai-proxy.js not found next to this script: $src" }

$proj = Join-Path $HOME "ai-proxy"
New-Item -ItemType Directory -Force -Path $proj | Out-Null
Set-Location $proj

Copy-Item $src (Join-Path $proj "src.js") -Force

@"
name = "devsecops-ai-proxy"
main = "src.js"
compatibility_date = "2024-11-01"
"@ | Out-File -Encoding utf8 (Join-Path $proj "wrangler.toml")

Write-Host "`n[1/3] Sign in to Cloudflare (a browser window will open)..." -ForegroundColor Cyan
npx --yes wrangler login

Write-Host "`n[2/3] Paste your OpenAI API key when prompted (it is stored server-side only)..." -ForegroundColor Cyan
npx --yes wrangler secret put OPENAI_API_KEY

Write-Host "`n[3/3] Deploying..." -ForegroundColor Cyan
npx --yes wrangler deploy

Write-Host "`nDone. Copy the https://...workers.dev URL above and send it to Claude." -ForegroundColor Green
