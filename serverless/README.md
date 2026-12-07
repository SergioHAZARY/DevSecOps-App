# AI proxy — make the Assistant key-free for everyone (safely)

The site is **static and public**, so an API key must **never** be hardcoded in the
app or committed to the repo — it would leak to anyone instantly and your
provider account would be abused. This folder holds a tiny **Cloudflare Worker**
that keeps the key as a **server-side secret**. The website calls the Worker; the
Worker adds the key. Users then get the AI with **no key entry**.

## Deploy (once, ~5 minutes, free tier)

### macOS / Linux (bash)

```bash
npm install -g wrangler
wrangler login

# in an empty folder:
mkdir ai-proxy && cd ai-proxy
cp /path/to/serverless/ai-proxy.js ./src.js   # this file
printf 'name = "devsecops-ai-proxy"\nmain = "src.js"\ncompatibility_date = "2024-11-01"\n' > wrangler.toml

# store your key as a SECRET (never in a file):
wrangler secret put OPENAI_API_KEY      # paste your sk-... key when prompted
#   or: wrangler secret put ANTHROPIC_API_KEY
#   or: wrangler secret put GEMINI_API_KEY

wrangler deploy        # prints https://devsecops-ai-proxy.<you>.workers.dev
```

### Windows (PowerShell) — one command per line, no `&&`

```powershell
npm install -g wrangler
wrangler login
cd $HOME
mkdir ai-proxy
cd ai-proxy
Copy-Item "G:\DevSecOps\app\serverless\ai-proxy.js" .\src.js
@"
name = "devsecops-ai-proxy"
main = "src.js"
compatibility_date = "2024-11-01"
"@ | Out-File -Encoding utf8 wrangler.toml
wrangler secret put OPENAI_API_KEY
wrangler deploy
```

> In Windows PowerShell, `&&` is not a valid separator — run each line on its own.
> The closing `"@` of the here-string must be at the very start of its line.

## Wire it to the Assistant

In the app, open the Assistant → ⚙️ → set **Proxy URL** to the `*.workers.dev`
URL and Save. Leave the API-key field empty. Done — the AI now works for every
visitor and nobody enters a key.

## Important

- **Revoke any key you ever pasted in a chat or committed** — treat it as leaked.
- `ALLOWED_ORIGINS` in `ai-proxy.js` restricts calls to your site; keep it tight.
- A public proxy still spends your credits, so set **usage/spend limits** on your
  provider account. For stricter control, add a shared-secret header check.
- Never put the key in `wrangler.toml`, the repo, or the client — only
  `wrangler secret put`.
