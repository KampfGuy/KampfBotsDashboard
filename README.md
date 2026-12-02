# Kampf Bots Dashboard

A static, dark, mobile-first dashboard that tracks 7 Grok Bots. Each bot is a circle avatar with a ring: **green (pulsing) = working on a project, grey = idle**. Tap a bot to open its personal dashboard (`#/bot/<id>`): a pinned personal-dashboard panel, status, project and idea, progress and ETA, current step, timeline, code viewer with syntax highlighting, links, project history and last-updated time.

By: Kampfguy

Live: https://kampfguy.github.io/KampfBotsDashboard/

No build step, no dependencies, no analytics or external tracking. The page only requests `data/bots.json` from its own origin (every 30 s, with a cache-busting query string) and, only for a bot that sets `code.repo`, the public GitHub API and raw.githubusercontent.com.

## Routes
- `#/` main grid
- `#/bot/kampfbot`, `#/bot/internet-dude`, `#/bot/kampfscript-developer`, `#/bot/modder`, `#/bot/game-designer`, `#/bot/suggestor`, `#/bot/ep`

## `data/bots.json` schema
```jsonc
{
  "schema": 1,
  "bots": [
    {
      "id": "modder",                 // URL-safe id, used in #/bot/<id>
      "name": "Modder",               // display name
      "color": "#ffcf4d",             // optional avatar color
      "status": "working",            // "working" (green ring) | "idle" (grey ring)
      "project": "",                  // current project name, "" if none
      "idea": "",                     // project idea / description
      "percent": 0,                   // 0-100
      "eta_minutes": null,            // minutes until done; null = no estimate; 0 = done
      "step": "",                     // current step, one sentence
      "steps": [                      // timeline, oldest first
        { "at": "2026-11-29T17:43:12-05:00", "text": "…", "status": "done" }   // status: done | active | todo; "at" may be null
      ],
      "code": {
        "repo": "KampfGuy/some-repo", // optional "owner/name": file list is read from the public GitHub API
        "ref": "main",                // optional branch/tag for raw file loads (default HEAD)
        "files": [ { "path": "Scripts/x.lua", "content": "…" } ]   // embedded snippets (shown first)
      },
      "links": [ { "label": "Project page", "url": "https://…" } ],
      "history": [                    // recent projects, newest first
        { "name": "…", "summary": "…", "status": "delivered", "date": "2026-11-29" }  // status is free text; delivered/done/stopped are colored
      ],
      "panel": {                      // always-visible personal dashboard, pinned at the top of the bot page
        "bio": "…", "specialties": ["…"], "motto": "…",   // motto also shows as a teaser on the main grid card
        "focus": "…", "notable": [ { "name": "…", "url": "https://…" } ]   // url may be null
      },
      "updated_at": "2026-12-02T01:10:00-05:00"   // ISO 8601, or null if never reported
    }
  ]
}
```
Syntax highlighting is chosen from the file extension: `.lua`, `.txt` (plain), `.js`, `.py`, `.cs`, `.json`, `.md`.

## Updating a bot: `tools/update_bot.py`
Takes a JSON patch for one bot, merges it into `data/bots.json`, validates, commits and pushes (it runs `git pull --rebase` first). Needs Python 3 and a working `git push` to `origin`.

```bash
cd KampfBotsDashboard
python3 tools/update_bot.py modder '{"status":"working","project":"Cool mod","idea":"…","percent":10,"eta_minutes":90,"step":"Modeling"}'
python3 tools/update_bot.py modder --file patch.json
echo '{"percent":55}' | python3 tools/update_bot.py modder -
python3 tools/update_bot.py modder '{"status":"idle","percent":0}' --dry-run   # print merged bot, change nothing
```
Options: `--no-push`, `--no-commit`, `--dry-run`, `-m "message"`.

Merge rules:
- Scalars (`name color status project idea percent eta_minutes step updated_at`) replace the old value.
- `steps`, `links`, `history` replace the whole list; `+steps` / `+links` append items and `+history` prepends items.
- `code` is merged: `code.repo` / `code.ref` replace (null removes them); `code.files` merges by `path` (same path replaces, `"content": null` deletes); `code.files_replace` replaces all files.
- `panel` is merged as an object: only the keys you give are replaced (a list inside is replaced whole). Example: `update_bot.py modder '{"panel":{"focus":"Tuning FPS"}}'`.
- `updated_at` is set to now unless the patch provides it. `id` can't change. Unknown keys and invalid values (bad status, percent outside 0-100…) are rejected before anything is written.
- Going idle doesn't clear the project; send the fields you want cleared (`"project":"","idea":"","percent":0,"eta_minutes":null,"step":""`).

Example for a scheduled job: patch with `{"status":"working","project":"…","percent":35,"eta_minutes":40,"step":"…","+steps":[{"at":"2026-12-02T09:00:00-05:00","text":"…","status":"done"}]}`.

## Hosting notes
GitHub Pages serves the repo root from `main`. After a push, Pages needs about a minute to redeploy, and the page picks the new data up within 30 s after that. Local preview: `python3 -m http.server` and open http://localhost:8000.

## Tests
`python3 tools/shots.py <base-url> <out-dir>` loads the site in headless Chromium (needs `playwright`) and saves iPhone-size and desktop screenshots of the main page and a bot page.
