#!/usr/bin/env python3
"""Capture each offline presentation view and fail on browser errors."""
from __future__ import annotations

import asyncio
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = ROOT / "report" / "optimizer_studio_offline.html"
OUT = ROOT / "report" / "figs"
VIEWS = (
    ("how", "how-it-works.png"),
    ("overview", "overview.png"),
    ("lattice", "postgresql-dp-lattice.png"),
    ("plans", "plan-trees.png"),
    ("memo", "calcite-memo.png"),
    ("replay", "replay.png"),
    ("compare", "compare.png"),
    ("estimates", "estimates.png"),
)


async def main() -> None:
    if not HTML.exists():
        raise SystemExit("Run python3 analysis/export_static.py first.")
    OUT.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1600, "height": 1000}, device_scale_factor=1)
        errors: list[str] = []
        page.on("pageerror", lambda error: errors.append(f"page: {error}"))
        page.on("console", lambda message: errors.append(f"console: {message.text}") if message.type == "error" else None)
        await page.goto(HTML.resolve().as_uri() + "?q=1a", wait_until="domcontentloaded", timeout=60000)
        await page.wait_for_selector("#mainView .view-head", timeout=60000)
        await page.locator("label.toggle").click()
        for view, filename in VIEWS:
            await page.locator(f'.tab[data-view="{view}"]').click()
            await page.wait_for_timeout(150)
            expected_title = {
                "how": "How It Works", "overview": "Overview", "lattice": "PostgreSQL DP Lattice",
                "plans": "Plan Trees", "memo": "Calcite Memo", "replay": "Path Explorer",
                "compare": "Compare", "estimates": "Estimates",
            }[view]
            if expected_title not in await page.title():
                errors.append(f"page title did not update for {view}: {await page.title()}")
            if view == "lattice" and await page.locator("#latticeChart .node-card").count():
                await page.locator("#latticeChart .node-card").last.click()
            if view == "plans" and await page.locator("#pgTree .plan-node").count():
                await page.locator("#pgTree .plan-node").nth(2).click()
            if view == "replay":
                await page.locator("#traceEngine").select_option("calcite")
                await page.locator("#nextBtn").click()
            await page.wait_for_timeout(100)
            await page.screenshot(path=str(OUT / filename), full_page=True)
            print(f"saved report/figs/{filename}")
        await page.locator("#querySelect").select_option("2a")
        await page.locator("#modeSelect").select_option("topdown")
        await page.wait_for_timeout(250)
        query_label = await page.locator("#queryLabel").text_content()
        if "2A" not in (query_label or ""):
            errors.append("query selector did not load 2a")
        if errors:
            raise SystemExit("Browser errors:\n" + "\n".join(errors))
        print(f"query/mode switch: {query_label} · top-down · no browser errors")
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
