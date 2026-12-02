#!/usr/bin/env python3
"""Screenshot the dashboard: python3 tools/shots.py https://kampfguy.github.io/KampfBotsDashboard/ out_dir"""
import sys, os
from playwright.sync_api import sync_playwright
base = sys.argv[1].rstrip("/") + "/"; out = sys.argv[2]; os.makedirs(out, exist_ok=True)
sizes = {"iphone": dict(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True,
                        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"),
         "desktop": dict(viewport={"width": 1280, "height": 800})}
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome") if os.environ.get("PW_CHROME") else p.chromium.launch()
    for name, kw in sizes.items():
        ctx = b.new_context(**kw); pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
        for route, label in [("", "main"), ("#/bot/ep", "bot-ep"), ("#/bot/modder", "bot-idle-modder")]:
            pg.goto(base + route); pg.wait_for_selector(".card, .hero", timeout=15000); pg.wait_for_timeout(700)
            pg.screenshot(path=f"{out}/{label}-{name}.png", full_page=True)
        print(name, "errors:", errs)
        ctx.close()
    b.close()
