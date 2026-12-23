#!/usr/bin/env python3
"""로컬 서버로 work/kyspc-hub/index.html 을 띄워 모바일(390) / 데스크톱(1280) 화면과
실제 /exec 백엔드 연동을 검증하고 스크린샷을 남긴다.

환경변수
  KYSPC_ADMIN_PIN=<PIN>         관리자 UI 테스트(PIN 로그인 · 탭 전환 · 스크린샷) 실행
  KYSPC_HUB_REGISTER_TEST=1     교인등록 폼 실제 제출 테스트(테스트 성도가 Members 에 추가되므로 테스트 후 정리 필요)

실행: KYSPC_ADMIN_PIN=<PIN> python3 work/kyspc-hub/test_local.py
"""
import asyncio
import http.server
import os
import socketserver
import threading
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent
DOWN = ROOT.parent.parent / "downloads"
PORT = 8124
BASE = f"http://127.0.0.1:{PORT}/index.html"
DATE_TAG = "2026-12-23"
ADMIN_PIN = os.environ.get("KYSPC_ADMIN_PIN", "")
REGISTER_TEST = os.environ.get("KYSPC_HUB_REGISTER_TEST", "") == "1"


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def log_message(self, *a):
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server():
    srv = Server(("127.0.0.1", PORT), Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv


def collect_errors(page, bag):
    page.on("console", lambda m: bag.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: bag.append(f"pageerror: {e}"))


async def overflow_check(page):
    return await page.evaluate("""() => {
      const de = document.documentElement;
      const bad = [];
      const vw = window.innerWidth;
      document.querySelectorAll('body *').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > vw + 1 || r.left < -1)) {
          const cs = getComputedStyle(el);
          if (cs.position === 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') return;
          if (el.closest('.modal-tabs')) return;
          bad.push(el.tagName + '.' + el.className + ' right=' + Math.round(r.right));
        }
      });
      return { scrollW: de.scrollWidth, innerW: vw, offenders: bad.slice(0, 8) };
    }""")


async def register_sheet_tests(page):
    # 교인등록 시트 열기
    await page.click('#pillsWrap [data-act="open-register"]')
    await page.wait_for_selector("#regModal:not([hidden]) #regName", timeout=15000)
    await page.wait_for_timeout(350)
    await page.screenshot(path=str(DOWN / f"kyspc-hub-register-mobile-{DATE_TAG}.png"), full_page=False)
    print("register sheet overflow:", await overflow_check(page))

    if not REGISTER_TEST:
        # 유효성 검사만 (서버 호출 없음)
        await page.click("#regSubmit")
        await page.wait_for_timeout(300)
        print("validation msg:", await page.locator("#regErr").inner_text())
        await page.click("#regModal .icon-btn[data-act='reg-close']")
        return

    await page.fill("#regName", "테스트등록_삭제예정")
    await page.fill("#regEnglish", "Test Delete")
    await page.fill("#regPhone", "5710000000")
    await page.fill("#regBirth", "1990-05-15")
    await page.click('#regGenderSeg button[data-g="남"]')
    await page.fill("#regEmail", "test-hub@example.com")
    await page.fill("#regAddress", "15015 Braddock Rd, Centreville, VA 20120")
    await page.select_option("#regDept", "장년부")
    await page.select_option("#regService", "svc_mxg9hljz")
    await page.fill("#regMemo", "자동 UI 테스트 (삭제 예정)")
    await page.check("#regConsent")
    await page.click("#regSubmit")
    await page.wait_for_selector(".reg-result h4", timeout=45000)
    await page.wait_for_timeout(400)
    print("register result:", await page.locator(".reg-result h4").inner_text())
    await page.screenshot(path=str(DOWN / f"kyspc-hub-register-done-mobile-{DATE_TAG}.png"), full_page=False)
    await page.click(".reg-result [data-act='reg-close']")


async def admin_ui_tests(page):
    await page.click('.foot [data-act="admin-open"]')
    await page.fill("#adminPinInput", ADMIN_PIN)
    await page.click('[data-act="admin-login"]')
    await page.wait_for_selector("#adminPanel:not([hidden])", timeout=30000)
    await page.wait_for_timeout(500)
    await page.screenshot(path=str(DOWN / f"kyspc-hub-admin-mobile-{DATE_TAG}.png"), full_page=False)
    print("admin apps rows:", await page.locator("#adminBody .app-row").count(),
          "overflow:", await overflow_check(page))

    # 새 앱 추가 폼 열어 보기 (저장은 하지 않음)
    await page.click('[data-act="app-new"]')
    await page.wait_for_selector("#appEditForm", timeout=5000)
    await page.screenshot(path=str(DOWN / f"kyspc-hub-admin-edit-mobile-{DATE_TAG}.png"), full_page=False)
    await page.click('[data-act="app-edit-cancel"]')

    # 기본 설정 탭
    await page.click('[data-atab="config"]')
    await page.wait_for_selector("#cfgTitle", timeout=5000)
    await page.wait_for_timeout(300)
    await page.screenshot(path=str(DOWN / f"kyspc-hub-admin-config-mobile-{DATE_TAG}.png"), full_page=False)
    print("config title input:", await page.input_value("#cfgTitle"),
          "links:", await page.locator("#adminBody .link-row").count())

    # 기본 설정 저장 (변경 없음) → 정상 응답 확인
    await page.click('[data-act="cfg-save"]')
    await page.wait_for_function("document.getElementById('toast').innerText.includes('기본 설정')", timeout=30000)
    print("toast after save:", await page.locator("#toast").inner_text())

    if os.environ.get("KYSPC_HUB_ADMIN_MUTATE", "") == "1":
        # 앱 추가 → 수정 → 순서 이동 → 숨김 → 삭제 (UI 전체 흐름)
        page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        await page.click('[data-atab="apps"]')
        await page.click('[data-act="app-new"]')
        await page.fill("#aeTitle", "UI 테스트 앱")
        await page.fill("#aeSubtitle", "임시 카드")
        await page.fill("#aeIcon", "🧪")
        await page.fill("#aeUrl", "https://example.com/")
        await page.select_option("#aeGroup", "more")
        await page.click('[data-act="app-save"]')
        await page.wait_for_function("document.getElementById('adminBody').innerText.includes('UI 테스트 앱')", timeout=30000)
        print("app added via UI, rows:", await page.locator("#adminBody .app-row").count())
        row = page.locator("#adminBody .app-row", has_text="UI 테스트 앱").last
        await row.locator('[data-act="app-edit"]').click()
        await page.fill("#aeTitle", "UI 테스트 앱 수정")
        await page.click('[data-act="app-save"]')
        await page.wait_for_function("document.getElementById('adminBody').innerText.includes('UI 테스트 앱 수정')", timeout=30000)
        row = page.locator("#adminBody .app-row", has_text="UI 테스트 앱 수정").last
        await row.locator('[data-act="app-move"][data-dir="up"]').click()
        await page.wait_for_timeout(2500)
        row = page.locator("#adminBody .app-row", has_text="UI 테스트 앱 수정").last
        await row.locator('[data-act="app-del"]').click()
        await page.wait_for_function("!document.getElementById('adminBody').innerText.includes('UI 테스트 앱')", timeout=30000)
        print("app deleted via UI, rows:", await page.locator("#adminBody .app-row").count())

    await page.click(".modal-head [data-act='admin-close']")


async def main():
    srv = start_server()
    errors = []
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch()

            # ── 1) 모바일 390×844 ──
            ctx = await browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                            is_mobile=True, has_touch=True)
            page = await ctx.new_page()
            collect_errors(page, errors)
            await page.goto(BASE, wait_until="domcontentloaded")
            await page.wait_for_selector("#pillsWrap .pill-main", timeout=30000)
            await page.wait_for_timeout(1500)
            await page.screenshot(path=str(DOWN / f"kyspc-hub-mobile-{DATE_TAG}.png"), full_page=False)
            await page.screenshot(path=str(DOWN / f"kyspc-hub-mobile-full-{DATE_TAG}.png"), full_page=True)
            print("mobile main pills:", await page.locator("#pillsWrap .pill-main").all_inner_texts())
            print("mobile more count:", await page.locator("#moreCount").inner_text() if await page.locator("#moreWrap").is_visible() else 0,
                  "overflow:", await overflow_check(page))

            # 더 많은 교회 앱 펼치기
            await page.click("#moreToggle")
            await page.wait_for_timeout(350)
            print("more pills:", await page.locator("#moreList .pill-more").count())
            await page.screenshot(path=str(DOWN / f"kyspc-hub-more-mobile-{DATE_TAG}.png"), full_page=True)
            await page.click("#moreToggle")

            # 교인등록 시트
            await register_sheet_tests(page)

            # 관리자 UI
            if ADMIN_PIN:
                await admin_ui_tests(page)
            else:
                print("skip admin UI tests (set KYSPC_ADMIN_PIN to run)")

            await ctx.close()

            # ── 2) 데스크톱 1280 ──
            ctx2 = await browser.new_context(viewport={"width": 1280, "height": 900}, device_scale_factor=1)
            page2 = await ctx2.new_page()
            collect_errors(page2, errors)
            await page2.goto(BASE, wait_until="domcontentloaded")
            await page2.wait_for_selector("#pillsWrap .pill-main", timeout=30000)
            await page2.wait_for_timeout(1200)
            await page2.screenshot(path=str(DOWN / f"kyspc-hub-desktop-{DATE_TAG}.png"), full_page=True)
            print("desktop overflow:", await overflow_check(page2),
                  "pills:", await page2.locator("#pillsWrap .pill-main").count())
            await ctx2.close()
            await browser.close()
    finally:
        srv.shutdown()

    print("console/page errors:", errors)


if __name__ == "__main__":
    asyncio.run(main())
