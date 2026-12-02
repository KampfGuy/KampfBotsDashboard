#!/usr/bin/env python3
"""Merge a JSON patch into one bot's entry in data/bots.json, then commit and push.

Usage:
  python3 tools/update_bot.py BOT_ID '{"status":"working","percent":40}'
  python3 tools/update_bot.py BOT_ID --file patch.json
  echo '{"percent":55}' | python3 tools/update_bot.py BOT_ID -
Options:
  --no-push      commit but do not push
  --no-commit    only write data/bots.json (implies --no-push)
  --dry-run      print the merged bot and change nothing
  -m MESSAGE     commit message (default: "update <bot id>")

Merge rules (patch -> existing bot):
  * Scalars (status, project, idea, percent, eta_minutes, step, updated_at, name, color) replace the old value.
  * Lists (steps, links, history) are replaced, unless the key starts with "+": "+steps" appends items,
    "+history" prepends items (newest first), "+links" appends items.
  * "code" is merged: code.repo replaces; code.files are merged BY PATH (same path replaces that file,
    new path is added). A file with "content": null deletes it. Use "code": {"files_replace": [...]} to replace all files.
  * "panel" (the always-visible personal dashboard: bio, specialties[], motto, focus, notable[{name,url|null}]) is
    merged as an object: only the keys you give are replaced (lists inside are replaced whole), the others are kept.
  * "id" cannot be changed. updated_at is set to the current time unless the patch gives one.
  * Sending "status":"idle" does not clear the project; send project/idea/etc. explicitly to clear them.
  * Unknown keys are rejected so typos don't silently pass.
"""
import argparse, datetime, json, os, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "bots.json")
SCALARS = {"name", "color", "status", "project", "idea", "percent", "eta_minutes", "step", "updated_at"}
LISTS = {"steps", "links", "history"}
PANEL_KEYS = {"bio", "specialties", "motto", "focus", "notable"}
APPEND = {"+steps": ("steps", False), "+links": ("links", False), "+history": ("history", True)}


def die(msg):
    sys.exit("update_bot.py: " + msg)


def validate(bot):
    if bot.get("status") not in ("working", "idle"):
        die("status must be 'working' or 'idle'")
    p = bot.get("percent")
    if not isinstance(p, (int, float)) or isinstance(p, bool) or not 0 <= p <= 100:
        die("percent must be a number from 0 to 100")
    e = bot.get("eta_minutes")
    if e is not None and (not isinstance(e, (int, float)) or isinstance(e, bool) or e < 0):
        die("eta_minutes must be null or a number >= 0")
    for k in ("name", "project", "idea", "step"):
        if not isinstance(bot.get(k), str):
            die(k + " must be a string")
    pn = bot.get("panel")
    if pn is not None:
        for k in ("bio", "motto", "focus"):
            if k in pn and not isinstance(pn[k], str):
                die("panel." + k + " must be a string")
        if "specialties" in pn and not (isinstance(pn["specialties"], list) and all(isinstance(x, str) for x in pn["specialties"])):
            die("panel.specialties must be a list of strings")
        for n in pn.get("notable", []):
            if not isinstance(n, dict) or not isinstance(n.get("name"), str) or not (n.get("url") is None or str(n["url"]).startswith(("http://", "https://"))):
                die("each panel.notable needs a name and a url (http(s) or null)")
    for s in bot.get("steps", []):
        if not isinstance(s, dict) or "text" not in s or s.get("status", "todo") not in ("done", "active", "todo"):
            die("each step needs 'text' and status done|active|todo")
    for l in bot.get("links", []):
        if not isinstance(l, dict) or not str(l.get("url", "")).startswith(("http://", "https://")):
            die("each link needs an http(s) url")
    for f in bot.get("code", {}).get("files", []):
        if not isinstance(f, dict) or "path" not in f or not isinstance(f.get("content"), str):
            die("each code file needs path and string content")


def merge(bot, patch):
    for key, val in patch.items():
        if key == "id":
            if val != bot["id"]:
                die("id cannot be changed")
        elif key in SCALARS:
            bot[key] = val
        elif key == "panel":
            if not isinstance(val, dict):
                die("panel must be an object")
            bad = set(val) - PANEL_KEYS
            if bad:
                die("unknown panel key(s): " + ", ".join(sorted(bad)))
            bot.setdefault("panel", {}).update(val)
        elif key in LISTS:
            if not isinstance(val, list):
                die(key + " must be a list")
            bot[key] = val
        elif key in APPEND:
            if not isinstance(val, list):
                die(key + " must be a list")
            name, front = APPEND[key]
            bot[name] = (val + bot.get(name, [])) if front else (bot.get(name, []) + val)
        elif key == "code":
            if not isinstance(val, dict):
                die("code must be an object")
            code = bot.setdefault("code", {"files": []})
            code.setdefault("files", [])
            for ck, cv in val.items():
                if ck == "repo" or ck == "ref":
                    if cv is None:
                        code.pop(ck, None)
                    else:
                        code[ck] = cv
                elif ck == "files_replace":
                    code["files"] = cv
                elif ck == "files":
                    for f in cv:
                        code["files"] = [x for x in code["files"] if x["path"] != f["path"]]
                        if f.get("content") is not None:
                            code["files"].append({"path": f["path"], "content": f["content"]})
                else:
                    die("unknown code key: " + ck)
        else:
            die("unknown patch key: " + key)
    return bot


def run(*a):
    r = subprocess.run(a, cwd=ROOT, text=True, capture_output=True)
    if r.returncode:
        die("%s failed:\n%s%s" % (" ".join(a), r.stdout, r.stderr))
    return r.stdout.strip()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("bot_id")
    ap.add_argument("patch", nargs="?", help="JSON string, or '-' for stdin")
    ap.add_argument("--file")
    ap.add_argument("--no-push", action="store_true")
    ap.add_argument("--no-commit", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("-m", "--message")
    a = ap.parse_args()
    if a.file:
        raw = open(a.file).read()
    elif a.patch == "-":
        raw = sys.stdin.read()
    elif a.patch:
        raw = a.patch
    else:
        die("give a JSON patch string, --file, or '-'")
    try:
        patch = json.loads(raw)
    except ValueError as e:
        die("patch is not valid JSON: %s" % e)
    if not isinstance(patch, dict):
        die("patch must be a JSON object")

    if not (a.dry_run or a.no_commit):
        run("git", "pull", "--rebase", "--autostash", "-q")
    doc = json.load(open(DATA))
    bot = next((b for b in doc["bots"] if b["id"] == a.bot_id), None)
    if bot is None:
        die("no bot with id %r. Ids: %s" % (a.bot_id, ", ".join(b["id"] for b in doc["bots"])))
    merge(bot, patch)
    if "updated_at" not in patch:
        bot["updated_at"] = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
    validate(bot)
    if a.dry_run:
        print(json.dumps(bot, indent=2, ensure_ascii=False))
        return
    with open(DATA, "w") as f:
        json.dump(doc, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print("updated %s (%s, %s%%)" % (bot["id"], bot["status"], bot["percent"]))
    if a.no_commit:
        return
    run("git", "add", "data/bots.json")
    if not run("git", "status", "--porcelain", "data/bots.json"):
        print("no change to commit")
        return
    run("git", "commit", "-q", "-m", a.message or "update " + a.bot_id)
    print("committed")
    if not a.no_push:
        run("git", "push", "-q", "origin", "HEAD")
        print("pushed")


if __name__ == "__main__":
    main()
