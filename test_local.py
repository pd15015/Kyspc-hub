#!/usr/bin/env python3
"""로컬 서버로 work/kyspc-hub/index.html 을 띄워 모바일(390) / 데스크톱(1280) 화면과
실제 /exec 백엔드 연동을 검증하고 스크린샷을 남긴다.

환경변수
  KYSPC_ADMIN_PIN=<PIN>         관리자 UI 테스트(PIN 로그인 · 탭 전환 · 스크린샷) 실행
  KYSPC_HUB_REGISTER_TEST=1     교인등록 폼 실제 제출 테스트(테스트 성도가 Members 에 추가되므로 테스트 후 정리 필요)
  KYSPC_HUB_EVENT_TEST=0        이벤트 모드 라이브 테스트 건너뛰기 (기본: ADMIN_PIN 있으면 실행)

실행: LD_LIBRARY_PATH=/workspace/work/chromium-libs KYSPC_ADMIN_PIN=<PIN> python3 work/kyspc-hub/test_local.py
"""
import asyncio
import datetime
import http.server
import json
import os
import socketserver
import threading
import zipfile
from pathlib import Path
from zoneinfo import ZoneInfo

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent
DOWN = ROOT.parent.parent / "downloads"
EVENT_DIR = ROOT.parent.parent / "tmp" / "hub_event"
PORT = 8124
BASE = f"http://127.0.0.1:{PORT}/index.html"
API_EXEC = "https://script.google.com/macros/s/AKfycbzsSLO64NGFFSThHDacu9s8nlT7bmRj_ZwbLFyoSKMAvFsfY_UxCfkonlULpHR3PXTk/exec"
DATE_TAG = "2026-12-23"
ADMIN_PIN = os.environ.get("KYSPC_ADMIN_PIN", "")
REGISTER_TEST = os.environ.get("KYSPC_HUB_REGISTER_TEST", "") == "1"
EVENT_TEST = os.environ.get("KYSPC_HUB_EVENT_TEST", "1") == "1" and bool(ADMIN_PIN)
SKIP_BASIC = os.environ.get("KYSPC_HUB_SKIP_BASIC", "") == "1"
MOBILE = {"width": 390, "height": 844}
NY = ZoneInfo("America/New_York")
MAPS_URL = "https://www.google.com/maps/search/?api=1&query=15015+Braddock+Rd+Centreville+VA+20120"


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
          if (el.closest('.ev-img-frame')) return;
          bad.push(el.tagName + '.' + el.className + ' right=' + Math.round(r.right));
        }
      });
      return { scrollW: de.scrollWidth, innerW: vw, offenders: bad.slice(0, 8) };
    }""")


def _req_with_retry(method, params=None, body=None, tries=3):
    import time as _time
    import requests
    last = None
    for i in range(tries):
        try:
            if method == "GET":
                p = dict(params or {})
                p["_"] = int(_time.time() * 1000)   # Apps Script GET 캐시 회피
                r = requests.get(API_EXEC, params=p, timeout=45)
            else:
                r = requests.post(API_EXEC, data=json.dumps(body), headers={"Content-Type": "text/plain;charset=utf-8"}, timeout=60)
            return r.json()
        except Exception as e:  # noqa: BLE001
            last = e
            _time.sleep(2 + i * 2)
    raise last


def api_get(**kw):
    kw["api"] = kw.get("api", "list")
    params = {k: v for k, v in kw.items() if v is not None}
    return _req_with_retry("GET", params=params)


def api_save_event(**kw):
    body = {"api": "saveEvent", "pin": ADMIN_PIN}
    body.update(kw)
    return _req_with_retry("POST", body=body)


def api_delete_file(file_id):
    return _req_with_retry("GET", params={"api": "deleteEventFile", "pin": ADMIN_PIN, "fileId": file_id})


def api_reset_event():
    return api_save_event(mode="off", type="url", title="", url="", fileId="", fileName="", fileMime="", fileSize=0,
                          expiresAt="", redirectImmediate="0")


async def wait_event_state(pred, timeout=25.0):
    """list 의 event 가 기대 상태에 도달할 때까지 폴링 (시트 읽기 전파 지연 대비)."""
    import time as _time
    t0 = _time.time()
    ev = {}
    while _time.time() - t0 < timeout:
        ev = api_get().get("event") or {}
        if pred(ev):
            return ev
        await asyncio.sleep(1.0)
    return ev


def make_event_assets():
    """테스트 자산 준비: 맵 이미지(tmp 에 있으면 그대로), PDF, 3청크 DOCX."""
    EVENT_DIR.mkdir(parents=True, exist_ok=True)
    img = EVENT_DIR / "event-map-osm.png"
    pdf = EVENT_DIR / "event-test.pdf"
    docx = EVENT_DIR / "event-test.docx"
    if not img.exists() or not pdf.exists():
        from PIL import Image, ImageDraw
        im = Image.new("RGB", (1024, 768), "#efe9d8")
        d = ImageDraw.Draw(im)
        d.rectangle([0, 0, 1024, 768], outline="#958040", width=6)
        d.text((40, 40), "KYSPC Event Map (test)", fill="#6b5b2a")
        im.save(img)
        im.resize((595, 446)).save(pdf, "PDF", resolution=72)
    if not docx.exists():
        ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
              '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
              '<Default Extension="xml" ContentType="application/xml"/>'
              '<Default Extension="bin" ContentType="application/octet-stream"/>'
              '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        doc = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
               '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
               '<w:body><w:p><w:r><w:t>KYSPC 테스트 문서</w:t></w:r></w:p></w:body></w:document>')
        with zipfile.ZipFile(docx, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("[Content_Types].xml", ct)
            z.writestr("_rels/.rels", rels)
            z.writestr("word/document.xml", doc)
            z.writestr("word/media/blob.bin", os.urandom(2300 * 1024))
    return {"img": img, "pdf": pdf, "docx": docx}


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

    # 이벤트 모드 탭 (열어서 패널만 확인)
    await page.click('[data-atab="event"]')
    await page.wait_for_selector("#evModeSwitch", timeout=5000)
    print("event tab status:", await page.locator("#evStatusMain").inner_text(),
          "bypass link:", await page.input_value("#evBypassLink"))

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


def ny_time_str(dt):
    return dt.strftime("%Y-%m-%dT%H:%M")


async def event_mode_tests(browser):
    """이벤트 바로가기 모드 라이브 테스트 (실제 /exec + Drive 업로드)."""
    assets = make_event_assets()
    print("\n══════ 이벤트 모드 라이브 테스트 ══════")
    # 시작 전: 남아 있는 테스트 이벤트·파일이 있으면 정리
    prev = api_get().get("event") or {}
    if prev.get("fileId"):
        dr0 = api_delete_file(prev.get("fileId"))
        print("cleaned leftover event file:", dr0.get("ok"), prev.get("fileId"))
    r = api_reset_event()
    print("reset event OFF:", r.get("ok"), "| event:", (r.get("event") or {}).get("mode"), (r.get("event") or {}).get("active"))
    uploaded_ids = []
    all_ok = True

    def report(name, cond, detail=""):
        nonlocal all_ok
        all_ok = all_ok and bool(cond)
        print(("PASS" if cond else "FAIL"), "-", name, ("|", detail) if detail != "" else "")

    # ── E1: OFF 상태 → 평소 허브, 이벤트 화면 없음 ──
    ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = await ctx.new_page(); errs = []; collect_errors(page, errs)
    await page.goto(BASE, wait_until="domcontentloaded")
    await page.wait_for_selector("#pillsWrap .pill-main", timeout=30000)
    report("E1 OFF: normal hub, no event screen", (not await page.locator("#eventScreen").is_visible()) and len(errs) == 0,
           f"pills={await page.locator('#pillsWrap .pill').count()} errs={errs}")
    await ctx.close()

    # ── E2: 관리자 → 이벤트 탭 → URL 이벤트 ON (원탭 토글) ──
    actx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
    apage = await actx.new_page(); aerrs = []; collect_errors(apage, aerrs)
    apage.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
    await apage.goto(BASE, wait_until="domcontentloaded")
    await apage.wait_for_selector("#pillsWrap .pill-main", timeout=30000)
    await apage.click('.foot [data-act="admin-open"]')
    await apage.fill("#adminPinInput", ADMIN_PIN)
    await apage.click('[data-act="admin-login"]')
    await apage.wait_for_selector("#adminPanel:not([hidden])", timeout=30000)
    await apage.click('[data-atab="event"]')
    await apage.wait_for_selector("#evModeSwitch", timeout=5000)
    report("E2a event tab open: OFF + bypass link",
           "꺼짐" in await apage.locator("#evStatusMain").inner_text() and
           (await apage.input_value("#evBypassLink")) == "https://pd15015.github.io/Kyspc-hub/?stay=1",
           await apage.locator("#evStatusMain").inner_text())
    await apage.fill("#evTitle", "주일 설교 지도")
    await apage.fill("#evUrl", MAPS_URL)
    await apage.click("#evModeSwitch")
    await apage.wait_for_function("document.getElementById('evStatusMain') && document.getElementById('evStatusMain').innerText.includes('켜짐')", timeout=30000)
    ev_now = await wait_event_state(lambda e: e.get("active") is True and e.get("title") == "주일 설교 지도")
    report("E2b toggle ON saved URL event", ev_now.get("active") is True and ev_now.get("type") == "url" and ev_now.get("title") == "주일 설교 지도" and ev_now.get("redirectImmediate") is False, ev_now)
    await apage.screenshot(path=str(EVENT_DIR / "e2_admin_url_on.png"))

    # ── E3: 방문자 — URL 이벤트 카드 + 교회 허브 보기 ──
    ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = await ctx.new_page(); errs = []; collect_errors(page, errs)
    await page.goto(BASE, wait_until="domcontentloaded")
    await page.wait_for_selector("#eventScreen:not([hidden]) .ev-title", timeout=30000)
    title = await page.locator(".ev-title").inner_text()
    href = await page.locator(".ev-btn-primary").get_attribute("href")
    host = await page.locator(".ev-card-host").inner_text()
    report("E3a visitor URL event card", title == "주일 설교 지도" and href == MAPS_URL and "google.com" in host and len(errs) == 0,
           f"title={title} host={host} errs={errs}")
    await page.click('[data-act="ev-hub"]')
    await page.wait_for_selector("#pillsWrap .pill-main", timeout=8000)
    report("E3b 교회 허브 보기 → hub + stay=1", "stay=1" in page.url and (not await page.locator("#eventScreen").is_visible()) and await page.locator("#shell").is_visible(), page.url)
    await ctx.close()

    # ── E4: 우회 주소 ?stay=1 / ?admin=1 / #admin ──
    for suffix, is_admin in [("?stay=1", False), ("?admin=1", True), ("#admin", True)]:
        ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
        page = await ctx.new_page(); errs = []; collect_errors(page, errs)
        await page.goto(BASE + suffix, wait_until="domcontentloaded")
        await page.wait_for_selector("#pillsWrap .pill-main", timeout=30000)
        if is_admin:
            await page.wait_for_selector("#adminModal:not([hidden]) #adminPinInput", timeout=10000)
        vis_ev = await page.locator("#eventScreen").is_visible()
        admin_ok = (await page.locator("#adminModal").is_visible()) if is_admin else True
        report(f"E4 bypass {suffix}", (not vis_ev) and admin_ok and len(errs) == 0,
               f"eventVisible={vis_ev} adminVisible={await page.locator('#adminModal').is_visible()} errs={errs}")
        await ctx.close()

    # ── E5: 관리자 — 파일 업로드(맵 이미지), 자동 저장 → ON 유지 ──
    await apage.click('[data-act="ev-type"][data-type="file"]')
    await apage.wait_for_selector("#evDropZone", timeout=5000)
    await apage.set_input_files("#evFileInput", str(assets["img"]))
    await apage.wait_for_selector("#evDropZone .ev-cur-file", timeout=180000)
    await apage.wait_for_function("document.getElementById('toast') && document.getElementById('toast').innerText.includes('업로드')", timeout=30000)
    img_href = await apage.locator(".ev-cur-btns a").get_attribute("href")
    img_id = (img_href or "").split("/d/")[1].split("/")[0] if "/d/" in (img_href or "") else ""
    if img_id:
        uploaded_ids.append(img_id)
    ev_img = await wait_event_state(lambda e: e.get("fileId") == img_id and e.get("active") is True)
    report("E5a admin image upload → auto-saved ON file event",
           ev_img.get("active") is True and ev_img.get("type") == "file" and ev_img.get("fileId") == img_id and ev_img.get("fileName") == "event-map-osm.png",
           f"fileId={img_id} status={await apage.locator('#evStatusMain').inner_text()}")
    await apage.wait_for_timeout(3600)   # toast 사라진 뒤
    await apage.screenshot(path=str(DOWN / "kyspc-hub-event-admin-preview.png"))
    print("saved downloads/kyspc-hub-event-admin-preview.png")

    # ── E6: 방문자 — 이미지 뷰어(확대/축소 · 교회 허브 보기) ──
    # 로컬 http(127.0.0.1) 출처에서는 Chromium ORB 가 drive→lh3 이미지 리다이렉트를 막으므로,
    # 로컬 테스트에서는 썸네일 응답을 같은 이미지 바이트로 대신 돌려준다 (실서버 github.io 에서는 그대로 로드된다).
    ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = await ctx.new_page(); errs = []; collect_errors(page, errs)
    img_bytes = assets["img"].read_bytes()
    async def _thumb_route(route):
        await route.fulfill(status=200, body=img_bytes, headers={"content-type": "image/png", "access-control-allow-origin": "*"})
    await ctx.route("**/thumbnail?id=*", _thumb_route)
    await page.goto(BASE, wait_until="domcontentloaded")
    await page.wait_for_selector("#eventScreen:not([hidden]) #evImgFrame img", timeout=30000)
    await page.wait_for_function("() => { const i = document.getElementById('evImg'); return i && i.complete && i.naturalWidth > 0; }", timeout=40000)
    nw = await page.evaluate("document.getElementById('evImg').naturalWidth")
    await page.click("#evImgFrame")
    z1 = await page.evaluate("document.getElementById('evImgFrame').classList.contains('zoomed')")
    await page.click("#evImgFrame")
    z2 = await page.evaluate("document.getElementById('evImgFrame').classList.contains('zoomed')")
    ov = await overflow_check(page)
    report("E6a image viewer loaded + zoom toggle", nw and nw > 0 and z1 is True and z2 is False and len(errs) == 0,
           f"naturalWidth={nw} zoomed={z1}->{z2} overflow={ov} errs={errs}")
    report("E6b viewer title/buttons",
           (await page.locator(".ev-title").inner_text()) == "주일 설교 지도" and
           await page.locator(".ev-actions a").count() == 2 and
           (await page.locator('[data-act="ev-hub"]').inner_text()).strip() == "교회 허브 보기",
           await page.locator(".ev-actions a").all_inner_texts())
    await page.wait_for_timeout(300)
    await page.screenshot(path=str(DOWN / "kyspc-hub-event-viewer-preview.png"))
    print("saved downloads/kyspc-hub-event-viewer-preview.png")
    await page.click('[data-act="ev-hub"]')
    await page.wait_for_selector("#pillsWrap .pill-main", timeout=8000)
    report("E6c hub button reveals hub", "stay=1" in page.url and await page.locator("#shell").is_visible(), page.url)
    await ctx.close()

    # ── E7: PDF 업로드 + PDF 뷰어 ──
    await apage.set_input_files("#evFileInput", str(assets["pdf"]))
    await apage.wait_for_function("document.querySelector('.ev-cur-name') && document.querySelector('.ev-cur-name').innerText.includes('event-test.pdf')", timeout=120000)
    await apage.wait_for_timeout(800)
    pdf_href = await apage.locator(".ev-cur-btns a").get_attribute("href")
    pdf_id = pdf_href.split("/d/")[1].split("/")[0] if "/d/" in (pdf_href or "") else ""
    if pdf_id:
        uploaded_ids.append(pdf_id)
    ev_pdf = await wait_event_state(lambda e: e.get("fileId") == pdf_id and e.get("active") is True)
    report("E7a PDF uploaded & saved", ev_pdf.get("active") is True and ev_pdf.get("fileId") == pdf_id and ev_pdf.get("fileMime") == "application/pdf", ev_pdf.get("fileName"))
    ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = await ctx.new_page(); errs = []; collect_errors(page, errs)
    await page.goto(BASE, wait_until="domcontentloaded")
    await page.wait_for_selector("#eventScreen:not([hidden]) .ev-pdf-frame iframe", timeout=30000)
    src = await page.locator(".ev-pdf-frame iframe").get_attribute("src")
    btns = await page.locator(".ev-actions a").all_inner_texts()
    report("E7b PDF viewer iframe + buttons", src == f"https://drive.google.com/file/d/{pdf_id}/preview" and "PDF 열기" in btns and "다운로드" in btns and len(errs) == 0,
           f"src={src} btns={btns} errs={errs}")
    await page.screenshot(path=str(EVENT_DIR / "e7_pdf_viewer.png"))
    await ctx.close()

    # ── E8: DOCX(2.3MB, 3청크) 업로드 + 기타 파일 카드 ──
    await apage.set_input_files("#evFileInput", str(assets["docx"]))
    await apage.wait_for_function("document.querySelector('.ev-cur-name') && document.querySelector('.ev-cur-name').innerText.includes('event-test.docx')", timeout=240000)
    await apage.wait_for_timeout(800)
    doc_href = await apage.locator(".ev-cur-btns a").get_attribute("href")
    doc_id = doc_href.split("/d/")[1].split("/")[0] if "/d/" in (doc_href or "") else ""
    if doc_id:
        uploaded_ids.append(doc_id)
    ev_doc = await wait_event_state(lambda e: e.get("fileId") == doc_id and e.get("active") is True and e.get("fileSize") == assets["docx"].stat().st_size)
    report("E8a DOCX multi-chunk upload via UI saved",
           ev_doc.get("active") is True and ev_doc.get("fileId") == doc_id and ev_doc.get("fileName") == "event-test.docx" and ev_doc.get("fileSize") == assets["docx"].stat().st_size,
           f"size={ev_doc.get('fileSize')} expect={assets['docx'].stat().st_size}")
    ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = await ctx.new_page(); errs = []; collect_errors(page, errs)
    await page.goto(BASE, wait_until="domcontentloaded")
    await page.wait_for_selector("#eventScreen:not([hidden]) .ev-card-name", timeout=30000)
    cname = await page.locator(".ev-card-name").inner_text()
    links = await page.locator(".ev-actions a").all_inner_texts()
    report("E8b other-file card", cname == "event-test.docx" and "Google Drive에서 열기" in links and "다운로드" in links and len(errs) == 0,
           f"name={cname} links={links} errs={errs}")
    await page.screenshot(path=str(EVENT_DIR / "e8_docx_card.png"))
    await ctx.close()

    # ── E9: URL 자동 리다이렉트 (스캔 즉시 이동) ──
    await apage.click('[data-act="ev-type"][data-type="url"]')
    await apage.wait_for_selector("#evUrl", timeout=5000)
    await apage.fill("#evTitle", "지도로 이동")
    await apage.fill("#evUrl", BASE + "?stay=1")
    await apage.check("#evRedirect")
    await apage.click('[data-act="ev-save"]')
    await apage.wait_for_function("document.getElementById('toast') && document.getElementById('toast').innerText.includes('저장했습니다')", timeout=30000)
    ev_rd = await wait_event_state(lambda e: e.get("redirectImmediate") is True and e.get("type") == "url")
    report("E9a redirectImmediate saved", ev_rd.get("active") is True and ev_rd.get("redirectImmediate") is True and ev_rd.get("type") == "url", ev_rd.get("url"))
    ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = await ctx.new_page(); errs = []; collect_errors(page, errs)
    await page.goto(BASE, wait_until="domcontentloaded")
    await page.wait_for_selector("#eventScreen:not([hidden]) .ev-redirect-msg", timeout=30000)
    saw = await page.locator(".ev-redirect-msg").inner_text()
    await page.wait_for_url("**stay=1*", timeout=12000)
    await page.wait_for_selector("#pillsWrap .pill-main", timeout=30000)
    report("E9b auto redirect to target", "stay=1" in page.url and (not await page.locator("#eventScreen").is_visible()) and len(errs) == 0,
           f"saw={saw} url={page.url} errs={errs}")
    await ctx.close()

    # ── E10: 자동 종료(지난 시간) → 허브 표시 ──
    past = ny_time_str(datetime.datetime.now(NY) - datetime.timedelta(minutes=5))
    r = api_save_event(mode="on", type="url", title="지난 이벤트", url=MAPS_URL, expiresAt=past, redirectImmediate="0")
    report("E10a past expiry saved inactive/expired", (r.get("event") or {}).get("active") is False and (r.get("event") or {}).get("expired") is True, r.get("event", {}).get("expiresAt"))
    await wait_event_state(lambda e: e.get("title") == "지난 이벤트" and e.get("expired") is True)
    ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = await ctx.new_page(); errs = []; collect_errors(page, errs)
    await page.goto(BASE, wait_until="domcontentloaded")
    await page.wait_for_selector("#pillsWrap .pill-main", timeout=30000)
    report("E10b expired event → normal hub", (not await page.locator("#eventScreen").is_visible()) and len(errs) == 0, f"errs={errs}")
    await ctx.close()

    # ── E11: 자동 종료(곧 만료) → 보는 중 허브로 자동 전환 ──
    while True:
        now_ny = datetime.datetime.now(NY)
        cand = now_ny + datetime.timedelta(seconds=70)
        exp_dt = cand.replace(second=0, microsecond=0)
        rem = (exp_dt - now_ny).total_seconds()
        if 10 <= rem <= 72:
            break
        await asyncio.sleep(3)
    r = api_save_event(mode="on", type="url", title="곧 끝나는 이벤트", url=MAPS_URL, expiresAt=ny_time_str(exp_dt), redirectImmediate="0")
    report("E11a soon-expiry event active now", (r.get("event") or {}).get("active") is True, f"expires={ny_time_str(exp_dt)} rem={rem:.0f}s")
    await wait_event_state(lambda e: e.get("title") == "곧 끝나는 이벤트" and e.get("active") is True, timeout=15)
    ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = await ctx.new_page(); errs = []; collect_errors(page, errs)
    await page.goto(BASE, wait_until="domcontentloaded")
    await page.wait_for_selector("#eventScreen:not([hidden]) .ev-title", timeout=30000)
    t_ev = await page.locator(".ev-title").inner_text()
    await page.wait_for_selector("#pillsWrap .pill-main", timeout=int(rem * 1000) + 20000)
    toast_txt = await page.locator("#toast").inner_text()
    report("E11b viewer auto-switches to hub at expiry", t_ev == "곧 끝나는 이벤트" and (not await page.locator("#eventScreen").is_visible()) and await page.locator("#shell").is_visible() and len(errs) == 0,
           f"toast={toast_txt} errs={errs}")
    await ctx.close()

    # ── E12: 정리 — 이벤트 OFF, 테스트 파일 휴지통 ──
    await actx.close()
    for fid in uploaded_ids:
        dr = api_delete_file(fid)
        report(f"E12 delete test file {fid[:10]}", dr.get("ok") is True, dr)
    r = api_reset_event()
    ev_fin = (r.get("event") or {})
    report("E12b final state OFF & cleared", r.get("ok") is True and ev_fin.get("mode") == "off" and ev_fin.get("active") is False and ev_fin.get("fileId") == "" and ev_fin.get("url") == "" and ev_fin.get("title") == "" and ev_fin.get("redirectImmediate") is False, ev_fin)
    lst = await wait_event_state(lambda e: e.get("mode") == "off" and e.get("active") is False, timeout=20)
    report("E12c public list OFF", lst.get("mode") == "off" and lst.get("active") is False, lst.get("mode"))
    print("이벤트 모드 테스트:", "ALL PASS" if all_ok else "SOME FAILED")
    return all_ok


async def main():
    srv = start_server()
    errors = []
    event_ok = True
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch()

            # ── 1) 모바일 390×844 ──
            if not SKIP_BASIC:
                ctx = await browser.new_context(viewport=MOBILE, device_scale_factor=2,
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
            else:
                print("skip basic mobile/admin tests (KYSPC_HUB_SKIP_BASIC=1)")

            # 이벤트 모드 라이브 테스트
            if EVENT_TEST:
                event_ok = await event_mode_tests(browser)
            else:
                print("skip event mode tests (set KYSPC_ADMIN_PIN / KYSPC_HUB_EVENT_TEST=1 to run)")

            # ── 2) 데스크톱 1280 ──
            if not SKIP_BASIC:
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
    if not event_ok:
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
