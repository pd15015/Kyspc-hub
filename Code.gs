/**
 * KYSPC 교회 허브 — Google Sheets + Apps Script 웹앱
 *
 * 시트
 *  - Config     : key | value  (title, subtitle, badge, notice, links)
 *  - Apps       : ID | Title | Subtitle | Icon | Color | Url | Group | SortOrder | Active
 *  - NewMembers : ID | RegisteredAt | KoreanName | EnglishName | Phone | Birth | Gender | Email | Address | Dept | Service | Memo | MemberId | Status
 *  - Settings   : key | value  (admin_pin)
 *
 * API (GET · POST 모두 지원, GET 에 callback=함수명 을 주면 JSONP)
 *  - ?api=list                                             → { ok, config, apps, services, depts, event, serverTime }
 *  - ?api=admin_list&pin=<PIN>                             → config + 모든 앱(숨김 포함) + event 설정
 *  - ?api=saveEvent&pin=<PIN>&mode=on|off&type=url|file&title=..&url=..&fileId=..&expiresAt=YYYY-MM-DDTHH:mm&redirectImmediate=1|0
 *  - ?api=event_upload_start&pin=<PIN>&fileName=..&mimeType=..&size=..  → { uploadId, chunkSize } (Drive resumable 업로드 세션)
 *  - ?api=event_upload_chunk&pin=<PIN>&uploadId=..&offset=..&data=<base64>  → 청크 전송(1MB 단위)
 *  - ?api=deleteEventFile&pin=<PIN>&fileId=..              → 이벤트 폴더 안의 파일을 드라이브 휴지통으로
 *
 * 이벤트 바로가기 모드(Event Mode): Settings 시트의 event_* 키에 저장한다. mode=on 이고 유효하면
 * 성도가 QR/NFC로 허브에 들어왔을 때 이벤트 화면(외부 링크 / 업로드 파일)을 먼저 보여 준다.
 * 평소(mode=off 또는 종료 시간 경과)에는 아무 표시 없이 기존 허브 화면 그대로다.
 * 관리자 우회(?stay=1, ?admin=1, #admin)는 프론트에서 처리한다.
 *  - ?api=saveConfig&pin=<PIN>&title=..&subtitle=..&badge=..&notice=..&links=[{label,url},..]
 *  - ?api=saveApp&pin=<PIN>&id=..&title=..&subtitle=..&icon=..&color=..&url=..&group=main|more&sortOrder=..&active=true|false
 *  - ?api=deleteApp&pin=<PIN>&id=..
 *  - ?api=reorderApps&pin=<PIN>&id=..&dir=up|down
 *  - ?api=register_member&koreanName=..&englishName=..&phone=..&birth=..&gender=..&email=..&address=..&dept=..&service=..&memo=..
 *        → 출석부(KYSPC 출석부 시트) Members 탭에 새 행을 추가하고, 이 시트의 NewMembers 탭에 기록을 남긴다.
 *
 * 초기값(허브 문구·앱 목록)은 아래 DEFAULT_* 상수에 있고,
 * 배포 후에는 시트 Config / Apps 탭이나 앱의 관리자 화면에서 바꾸면 된다.
 */

var TZ = 'America/New_York';
var CONFIG_SHEET = 'Config';
var APPS_SHEET = 'Apps';
var SETTINGS_SHEET = 'Settings';
var NEW_MEMBERS_SHEET = 'NewMembers';

var CONFIG_HEADERS = ['key', 'value'];
var APP_HEADERS = ['ID', 'Title', 'Subtitle', 'Icon', 'Color', 'Url', 'Group', 'SortOrder', 'Active'];
var SETTINGS_HEADERS = ['key', 'value'];
var NEW_MEMBER_HEADERS = ['ID', 'RegisteredAt', 'KoreanName', 'EnglishName', 'Phone', 'Birth', 'Gender', 'Email', 'Address', 'Dept', 'Service', 'Memo', 'MemberId', 'Status'];

var DEFAULT_ADMIN_PIN = 'ADMIN_PIN_HERE';   // 공개 저장소용 자리표시자. 실제 값은 시트 Settings.admin_pin 에 있다.

/** 이벤트 바로가기 모드: 업로드 파일 보관 폴더 · 크기/청크 제한 */
var EVENT_FOLDER_NAME = 'KYSPC_허브이벤트파일';
var EVENT_MAX_BYTES = 20 * 1024 * 1024;   // 최대 20MB
var EVENT_CHUNK_SIZE = 1024 * 1024;       // 요청당 1MB (base64 약 1.37MB)

/** KYSPC 출석부 익명 웹앱 — 교인등록(register_member) 은 이 주소로 전달한다. */
var ATTENDANCE_API_URL = 'https://script.google.com/macros/s/AKfycbxiFjiaKoN0ukZIOTlWIBGgZr9Z1rJJFFBr6ciGxhvkJQXH2WoqEXGnpdI5Mjyjd1F3CA/exec';

var DEFAULT_CONFIG = {
  title: '코이노스영생장로교회',
  subtitle: 'KYSPC · Koinos Young Saeng Presbyterian Church',
  badge: 'WELCOME TO KYSPC',
  notice: ''
};

/** 제목 아래 작은 아이콘 줄 (교회 홈페이지 · 오시는 길 · 교회 이메일). 관리자 화면이나 Config.links 에서 바꾼다. */
var DEFAULT_LINKS = [
  { label: '교회 홈페이지', url: 'https://kychurch.com' },
  { label: '오시는 길', url: 'https://www.google.com/maps/search/?api=1&query=15015+Braddock+Rd+Centreville+VA+20120' },
  { label: '교회 이메일', url: 'mailto:kyspc15015@gmail.com' }
];

/** 교인등록 폼의 부서·예배 선택지 (출석부 Settings.church_meta 의 예배 ID 와 같다). */
var DEFAULT_DEPTS = ['장년부', '청년부', 'Youth', '유초등부', '유치부', '영유아부'];
var DEFAULT_SERVICES = [
  { id: 'svc_mxg9gw5y', name: '1부 (8:00)' },
  { id: 'svc_mxg9hcpl', name: '2부 (9:30)' },
  { id: 'svc_mxg9hljz', name: '3부 (11:00)' },
  { id: 'svc_mxg9hup7', name: '수요(7:00)' },
  { id: 'svc_mxg9i167', name: '토요(6:00)' }
];

/** 처음 만들 때 Apps 탭에 넣는 11개 앱 카드 (목사님이 말씀하신 순서 그대로). */
var DEFAULT_APPS = [
  { id: 'app_register',  title: '교인등록',               subtitle: '새가족 · 교인 정보 등록 (출석부 자동 연동)', icon: '📝', color: '#0f766e', url: '#register', group: 'main', sortOrder: 1 },
  { id: 'app_interpret', title: '실시간 통역',             subtitle: '주일 설교 한→영 자막 · 음성',              icon: '🎧', color: '#1d4ed8', url: 'https://pd15015.github.io/Kyspc-interpret/', group: 'main', sortOrder: 2 },
  { id: 'app_giving',    title: '온라인 헌금',             subtitle: 'Tithe.ly 십일조 · 감사헌금',                icon: '🙏', color: '#b45309', url: 'https://give.tithe.ly/?formId=b8bb2bba-0792-4c94-8164-6146c837d3c8', group: 'main', sortOrder: 3 },
  { id: 'app_qt',        title: '날마다 솟는 샘물',         subtitle: '오늘의 QT 묵상 · 설교 말씀',                 icon: '📖', color: '#065f46', url: 'https://pd15015.github.io/Kyspc-qt/', group: 'main', sortOrder: 4 },
  { id: 'app_checkin',   title: '주일 출석 체크인',         subtitle: 'QR · NFC 셀프 체크인',                       icon: '✅', color: '#047857', url: 'https://pd15015.github.io/Kyspc-checkin/', group: 'more', sortOrder: 5 },
  { id: 'app_room',      title: '소그룹 장소 예약',         subtitle: '주일 모임방 실시간 예약',                    icon: '📅', color: '#4338ca', url: 'https://pd15015.github.io/Kyspc-room/', group: 'more', sortOrder: 6 },
  { id: 'app_bible',     title: '성경 · 주석 자료실',       subtitle: '한/영 성경 · 주석 · 노트',                   icon: '📚', color: '#334155', url: 'https://pd15015.github.io/Kyspc-bible/', group: 'more', sortOrder: 7 },
  { id: 'app_g4u',       title: '당신을 위한 복음 G4U',     subtitle: '주일 복음 나눔 예약',                        icon: '✨', color: '#9333ea', url: 'https://pd15015.github.io/Kyspc-g4u/', group: 'more', sortOrder: 8 },
  { id: 'app_parking',   title: '주일 주차 스탬프',         subtitle: '4회 스탬프 · 샬롬카페 쿠폰',                 icon: '🚗', color: '#0369a1', url: 'https://pd15015.github.io/Kyspc-parking/', group: 'more', sortOrder: 9 },
  { id: 'app_shalom',    title: '샬롬카페 후원',            subtitle: 'Zeffy 커피 · 다과 후원',                     icon: '☕', color: '#92400e', url: 'https://www.zeffy.com/en-US/donation-form/kyspc', group: 'more', sortOrder: 10 },
  { id: 'app_prayer',    title: '중고등부 수련회 합심기도', subtitle: '12/27–30 겨울 수련회 기도 동역',            icon: '🤝', color: '#0f2440', url: 'https://pd15015.github.io/Kyspc-prayer/', group: 'more', sortOrder: 11 }
];

/* ─────────────────────────  웹앱 진입점  ───────────────────────── */

function doGet(e) {
  return respond_(e, true);
}

function doPost(e) {
  return respond_(e, false);
}

function respond_(e, isGet) {
  var params = {};
  var p = (e && e.parameter) ? e.parameter : {};
  for (var k in p) {
    if (p[k] !== null && p[k] !== undefined) params[k] = p[k];
  }
  if (!isGet && e && e.postData && e.postData.contents) {
    var body = null;
    try { body = JSON.parse(e.postData.contents); } catch (err) { body = null; }
    if (body && typeof body === 'object') {
      for (var b in body) params[b] = body[b];
    }
  }

  var out;
  try {
    out = route_(params);
  } catch (err) {
    out = { ok: false, error: '서버 오류: ' + errText_(err) };
  }

  var json = JSON.stringify(out);
  var cb = String(params.callback || '').trim();
  if (cb && /^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function route_(params) {
  var api = String(params.api || params.action || 'list').trim().toLowerCase();
  if (!api || api === 'list') return list_(params);
  if (api === 'admin_list' || api === 'adminlist') return adminList_(params);
  if (api === 'saveconfig' || api === 'save_config') return saveConfig_(params);
  if (api === 'saveapp' || api === 'save_app') return saveApp_(params);
  if (api === 'deleteapp' || api === 'delete_app') return deleteApp_(params);
  if (api === 'reorderapps' || api === 'reorder_apps') return reorderApps_(params);
  if (api === 'register_member' || api === 'registermember') return registerMember_(params);
  if (api === 'saveevent' || api === 'save_event') return saveEvent_(params);
  if (api === 'event_upload_start' || api === 'eventuploadstart') return eventUploadStart_(params);
  if (api === 'event_upload_chunk' || api === 'eventuploadchunk') return eventUploadChunk_(params);
  if (api === 'deleteeventfile' || api === 'delete_event_file') return deleteEventFile_(params);
  return { ok: false, error: '알 수 없는 요청입니다: ' + api };
}

/* ─────────────────────────  공개 목록  ───────────────────────── */

function list_(params) {
  var conf = readConfig_();
  var apps = publicApps_(readApps_(getAppsSheet_()), true);
  return {
    ok: true,
    config: conf,
    apps: apps,
    services: DEFAULT_SERVICES,
    depts: DEFAULT_DEPTS,
    event: eventPayload_(readEventConfig_()),
    serverTime: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss')
  };
}

function adminList_(params) {
  if (!isAdminPin_(params)) return { ok: false, error: '관리자 PIN이 맞지 않습니다.' };
  var conf = readConfig_();
  var apps = publicApps_(readApps_(getAppsSheet_()), false);
  return {
    ok: true,
    admin: true,
    config: conf,
    apps: apps,
    services: DEFAULT_SERVICES,
    depts: DEFAULT_DEPTS,
    event: eventPayload_(readEventConfig_()),
    serverTime: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss')
  };
}

function publicApps_(rows, onlyActive) {
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (onlyActive && !r.active) continue;
    out.push({
      id: r.id,
      title: r.title,
      subtitle: r.subtitle,
      icon: r.icon,
      color: r.color,
      url: r.url,
      group: r.group,
      sortOrder: r.sortOrder,
      active: r.active
    });
  }
  out.sort(function (a, b) {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });
  return out;
}

/* ─────────────────────────  설정(Config)  ───────────────────────── */

function saveConfig_(params) {
  if (!isAdminPin_(params)) return { ok: false, error: '관리자 PIN이 필요합니다.' };

  var lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(10000)) return { ok: false, error: '요청이 몰리고 있습니다. 잠시 후 다시 시도해 주세요.' };
  } catch (err) {
    return { ok: false, error: '잠시 후 다시 시도해 주세요.' };
  }

  try {
    var sheet = getConfigSheet_();
    var conf = readConfig_();

    var fields = [
      { key: 'title',    keys: ['title', 'Title'],             max: 60, allowEmpty: false },
      { key: 'subtitle', keys: ['subtitle', 'Subtitle'],       max: 120, allowEmpty: true },
      { key: 'badge',    keys: ['badge', 'Badge'],             max: 40, allowEmpty: true },
      { key: 'notice',   keys: ['notice', 'Notice'],           max: 200, allowEmpty: true }
    ];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (!hasParam_(params, f.keys)) continue;
      var val = String(firstParam_(params, f.keys) || '').replace(/\s+/g, ' ').trim();
      if (val.length > f.max) return { ok: false, error: '문구가 너무 깁니다(최대 ' + f.max + '자): ' + f.key };
      if (!val && !f.allowEmpty) val = DEFAULT_CONFIG[f.key];
      conf[f.key] = val;
      setConfigValue_(sheet, f.key, val);
    }

    if (hasParam_(params, ['links', 'Links'])) {
      var links = parseLinksConfig_(firstParam_(params, ['links', 'Links']));
      conf.links = links;
      setConfigValue_(sheet, 'links', JSON.stringify(links));
    }

    return { ok: true, config: publicConfig_(conf) };
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

function parseLinksConfig_(raw) {
  var list = [];
  if (raw === undefined || raw === null || raw === '') return list;
  if (Object.prototype.toString.call(raw) === '[object Array]') {
    list = raw;
  } else {
    var s = String(raw).trim();
    if (!s) return list;
    if (s.charAt(0) === '[') {
      try {
        var arr = JSON.parse(s);
        if (Object.prototype.toString.call(arr) === '[object Array]') list = arr;
      } catch (err) { list = []; }
    }
    if (!list.length) {
      var parts = s.split(/[\n;]+/);
      for (var i = 0; i < parts.length; i++) {
        var p = String(parts[i]).trim();
        if (!p) continue;
        var seg = p.split('|');
        list.push({ label: seg[0], url: seg[1] });
      }
    }
  }
  var out = [];
  for (var j = 0; j < list.length && out.length < 8; j++) {
    var item = list[j];
    if (!item || typeof item !== 'object') continue;
    var label = String(item.label === undefined || item.label === null ? '' : item.label).replace(/\s+/g, ' ').trim().slice(0, 30);
    var url = String(item.url === undefined || item.url === null ? '' : item.url).trim();
    if (!url) continue;
    if (!/^(https?:\/\/|mailto:|tel:)/i.test(url)) continue;
    if (url.length > 400) continue;
    out.push({ label: label || url, url: url });
  }
  return out;
}

function publicConfig_(conf) {
  return {
    title: conf.title,
    subtitle: conf.subtitle,
    badge: conf.badge,
    notice: conf.notice,
    links: conf.links || []
  };
}

/* ─────────────────────────  앱 카드(Apps)  ───────────────────────── */

function saveApp_(params) {
  if (!isAdminPin_(params)) return { ok: false, error: '관리자 PIN이 필요합니다.' };

  var title = String(firstParam_(params, ['title', 'Title']) || '').replace(/\s+/g, ' ').trim();
  if (!title) return { ok: false, error: '앱 제목을 입력해 주세요.' };
  if (title.length > 40) return { ok: false, error: '제목은 40자 이내로 입력해 주세요.' };

  var subtitle = String(firstParam_(params, ['subtitle', 'Subtitle']) || '').replace(/\s+/g, ' ').trim();
  if (subtitle.length > 80) return { ok: false, error: '부제는 80자 이내로 입력해 주세요.' };

  var icon = String(firstParam_(params, ['icon', 'Icon']) || '').trim();
  if (!icon) icon = '📱';
  if (icon.length > 8) return { ok: false, error: '아이콘은 이모지 한 글자로 넣어 주세요.' };

  var color = String(firstParam_(params, ['color', 'Color']) || '').trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) color = '#0f2440';

  var url = String(firstParam_(params, ['url', 'Url', 'URL']) || '').trim();
  if (!url) return { ok: false, error: '링크(URL)를 입력해 주세요.' };
  if (url.length > 500) return { ok: false, error: '링크가 너무 깁니다.' };
  if (!/^https?:\/\//i.test(url) && url.charAt(0) !== '#') {
    return { ok: false, error: '링크는 https:// 로 시작하거나 #으로 시작하는 내부 주소여야 합니다.' };
  }

  var group = String(firstParam_(params, ['group', 'Group']) || 'more').trim().toLowerCase();
  if (group !== 'main' && group !== 'more') group = 'more';

  var activeRaw = firstParam_(params, ['active', 'Active']);
  var active = true;
  if (activeRaw !== '' && activeRaw !== undefined && activeRaw !== null) {
    var s = String(activeRaw).trim().toLowerCase();
    active = !(s === 'false' || s === '0' || s === 'no' || s === 'off');
  }

  var id = String(firstParam_(params, ['id', 'ID', 'Id']) || '').trim();
  var sortRaw = firstParam_(params, ['sortOrder', 'sortorder', 'SortOrder']);
  var sortOrder = sortRaw === '' ? NaN : Number(sortRaw);

  var lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(10000)) return { ok: false, error: '요청이 몰리고 있습니다. 잠시 후 다시 시도해 주세요.' };
  } catch (err) {
    return { ok: false, error: '잠시 후 다시 시도해 주세요.' };
  }

  try {
    var sheet = getAppsSheet_();
    var rows = readApps_(sheet);

    if (id) {
      var target = null;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].id === id) { target = rows[i]; break; }
      }
      if (target) {
        var keepSort = isNaN(sortOrder) ? target.sortOrder : sortOrder;
        sheet.getRange(target.rowIndex, 1, 1, APP_HEADERS.length).setValues([[
          target.id, title, subtitle, icon, color, url, group, keepSort, active
        ]]);
        return { ok: true, id: target.id, apps: publicApps_(readApps_(sheet), false) };
      }
    }

    var maxSort = 0;
    for (var j = 0; j < rows.length; j++) {
      if (rows[j].sortOrder > maxSort) maxSort = rows[j].sortOrder;
    }
    var newId = id || newId_('app');
    var newSort = isNaN(sortOrder) ? maxSort + 1 : sortOrder;
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, APP_HEADERS.length).setValues([[
      newId, title, subtitle, icon, color, url, group, newSort, active
    ]]);
    return { ok: true, id: newId, apps: publicApps_(readApps_(sheet), false) };
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

function deleteApp_(params) {
  if (!isAdminPin_(params)) return { ok: false, error: '관리자 PIN이 필요합니다.' };
  var id = String(firstParam_(params, ['id', 'ID', 'Id']) || '').trim();
  if (!id) return { ok: false, error: '삭제할 앱이 지정되지 않았습니다.' };

  var lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(10000)) return { ok: false, error: '요청이 몰리고 있습니다. 잠시 후 다시 시도해 주세요.' };
  } catch (err) {
    return { ok: false, error: '잠시 후 다시 시도해 주세요.' };
  }

  try {
    var sheet = getAppsSheet_();
    var rows = readApps_(sheet);
    var target = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id === id) { target = rows[i]; break; }
    }
    if (!target) return { ok: false, error: '앱을 찾을 수 없습니다.' };
    sheet.deleteRow(target.rowIndex);
    return { ok: true, deleted: id, apps: publicApps_(readApps_(sheet), false) };
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

function reorderApps_(params) {
  if (!isAdminPin_(params)) return { ok: false, error: '관리자 PIN이 필요합니다.' };
  var id = String(firstParam_(params, ['id', 'ID', 'Id']) || '').trim();
  var dir = String(firstParam_(params, ['dir', 'direction']) || '').trim().toLowerCase();
  if (!id) return { ok: false, error: '이동할 앱이 지정되지 않았습니다.' };
  if (dir !== 'up' && dir !== 'down') return { ok: false, error: '방향은 up 또는 down 이어야 합니다.' };

  var lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(10000)) return { ok: false, error: '요청이 몰리고 있습니다. 잠시 후 다시 시도해 주세요.' };
  } catch (err) {
    return { ok: false, error: '잠시 후 다시 시도해 주세요.' };
  }

  try {
    var sheet = getAppsSheet_();
    var rows = readApps_(sheet);
    rows.sort(function (a, b) {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.rowIndex - b.rowIndex;
    });
    var idx = -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id === id) { idx = i; break; }
    }
    if (idx < 0) return { ok: false, error: '앱을 찾을 수 없습니다.' };

    var step = dir === 'up' ? -1 : 1;
    var j = idx + step;
    while (j >= 0 && j < rows.length && rows[j].group !== rows[idx].group) j += step;
    if (j < 0 || j >= rows.length) {
      return { ok: true, moved: false, apps: publicApps_(rows, false) };
    }
    var tmp = rows[idx];
    rows[idx] = rows[j];
    rows[j] = tmp;

    for (var n = 0; n < rows.length; n++) {
      sheet.getRange(rows[n].rowIndex, 8).setNumberFormat('@').setValue(String(n + 1));
      rows[n].sortOrder = n + 1;
    }
    return { ok: true, moved: true, apps: publicApps_(rows, false) };
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

/* ─────────────────────────  교인등록  ───────────────────────── */

function registerMember_(params) {
  var raw = params || {};
  var koreanName = String(firstParam_(raw, ['koreanName', 'korean_name', 'name', 'Name']) || '').replace(/\s+/g, ' ').trim();
  if (!koreanName) return { ok: false, error: '이름을 입력해 주세요.' };
  if (koreanName.length > 40) return { ok: false, error: '이름은 40자 이내로 입력해 주세요.' };

  var englishName = String(firstParam_(raw, ['englishName', 'english_name']) || '').replace(/\s+/g, ' ').trim().slice(0, 60);

  var phoneDigits = digits_(firstParam_(raw, ['phone', 'mobile', 'Phone', 'Mobile']));
  if (phoneDigits.length === 11 && phoneDigits.charAt(0) === '1') phoneDigits = phoneDigits.slice(1);
  if (phoneDigits.length < 10 || phoneDigits.length > 11) {
    return { ok: false, error: '휴대폰 번호를 정확히 입력해 주세요. (예: 571-436-6777)' };
  }
  var phone = phoneDigits.length === 10
    ? phoneDigits.slice(0, 3) + '-' + phoneDigits.slice(3, 6) + '-' + phoneDigits.slice(6)
    : phoneDigits;

  var birth = String(firstParam_(raw, ['birth', 'Birth']) || '').trim();
  if (birth) {
    var bd = digits_(birth);
    var bm = bd.match(/^(19|20)(\d{2})(\d{2})(\d{2})$/);
    if (bm) {
      var mm = Number(bm[3]), dd = Number(bm[4]);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) birth = bm[1] + bm[2] + '-' + bm[3] + '-' + bm[4];
      else birth = '';
    } else {
      birth = '';
    }
    if (!birth) return { ok: false, error: '생년월일을 정확히 입력해 주세요.' };
  }

  var gender = String(firstParam_(raw, ['gender', 'Gender']) || '').trim();
  if (gender !== '남' && gender !== '여') gender = '';

  var email = String(firstParam_(raw, ['email', 'Email']) || '').trim();
  if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 80)) {
    return { ok: false, error: '이메일 주소를 정확히 입력해 주세요.' };
  }

  var address = String(firstParam_(raw, ['address', 'Address']) || '').replace(/\s+/g, ' ').trim().slice(0, 200);

  var dept = String(firstParam_(raw, ['dept', 'Dept']) || '').trim();
  if (dept && DEFAULT_DEPTS.indexOf(dept) < 0) dept = '';

  var service = String(firstParam_(raw, ['service', 'Service']) || '').trim();
  if (service) {
    var found = '';
    for (var i = 0; i < DEFAULT_SERVICES.length; i++) {
      if (DEFAULT_SERVICES[i].id === service || DEFAULT_SERVICES[i].name === service) { found = DEFAULT_SERVICES[i].id; break; }
    }
    service = found;
  }

  var memo = String(firstParam_(raw, ['memo', 'Memo', 'note', 'Note']) || '').replace(/\s+/g, ' ').trim().slice(0, 500);

  var payload = {
    api: 'register_member',
    koreanName: koreanName,
    englishName: englishName,
    phone: phone,
    birth: birth,
    gender: gender,
    email: email,
    address: address,
    dept: dept,
    service: service,
    memo: memo
  };

  var result;
  try {
    result = callAttendanceRegister_(payload);
  } catch (err) {
    result = { ok: false, error: '출석부 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요. (' + errText_(err) + ')' };
  }

  try {
    logNewMember_(koreanName, englishName, phone, birth, gender, email, address, dept, service, memo, result);
  } catch (e2) {}

  return result;
}

function callAttendanceRegister_(payload) {
  var res = UrlFetchApp.fetch(ATTENDANCE_API_URL, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    followRedirects: true
  });
  var text = res.getContentText();
  var data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  if (!data || typeof data !== 'object') {
    return { ok: false, error: '출석부 서버 응답을 읽지 못했습니다. 잠시 후 다시 시도해 주세요.' };
  }
  return data;
}

function logNewMember_(koreanName, englishName, phone, birth, gender, email, address, dept, service, memo, result) {
  var sheet = getNewMembersSheet_();
  var serviceName = '';
  for (var i = 0; i < DEFAULT_SERVICES.length; i++) {
    if (DEFAULT_SERVICES[i].id === service) { serviceName = DEFAULT_SERVICES[i].name; break; }
  }
  var status = 'error';
  if (result && result.ok) status = result.duplicate ? 'duplicate' : 'registered';
  var memberId = result && (result.memberId || result.id) ? String(result.memberId || result.id) : '';
  var nowStr = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
  var row = [
    newId_('R'), nowStr, koreanName, englishName, phone, birth, gender, email, address,
    dept, serviceName, memo, memberId, status
  ];
  var nextRow = sheet.getLastRow() + 1;
  sheet.getRange(nextRow, 1, 1, NEW_MEMBER_HEADERS.length).setNumberFormat('@').setValues([row]);
}

/* ─────────────────────────  이벤트 바로가기 모드  ───────────────────────── */

function readSettingsMap_() {
  var ss = getSs_();
  var sheet = getOrCreateSheet_(ss, SETTINGS_SHEET, SETTINGS_HEADERS, false);
  var map = {};
  var last = sheet.getLastRow();
  if (last > 1) {
    var rows = sheet.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      var key = String(rows[i][0] || '').trim();
      if (!key) continue;
      map[key] = rows[i][1];
    }
  }
  return map;
}

function setSettingValue_(sheet, key, value) {
  var last = sheet.getLastRow();
  if (last > 1) {
    var keys = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0] || '').trim() === key) {
        sheet.getRange(i + 2, 2).setNumberFormat('@').setValue(value);
        return;
      }
    }
  }
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, 2).setNumberFormat('@').setValues([[key, value]]);
}

/** 여러 Settings 키를 한 번의 setValues 로 함께 쓴다 — 읽는 쪽이 일부만 새 값인 중간 상태를 보지 않도록. */
function setSettingsMany_(sheet, pairs) {
  var last = sheet.getLastRow();
  var keys = [];
  var vals = [];
  if (last > 1) {
    var data = sheet.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < data.length; i++) {
      keys.push(String(data[i][0] || '').trim());
      vals.push(data[i][1]);
    }
  }
  for (var p = 0; p < pairs.length; p++) {
    var idx = keys.indexOf(pairs[p][0]);
    if (idx >= 0) vals[idx] = pairs[p][1];
    else { keys.push(pairs[p][0]); vals.push(pairs[p][1]); }
  }
  if (!keys.length) return;
  var rows = [];
  for (var r = 0; r < keys.length; r++) rows.push([keys[r], vals[r]]);
  sheet.getRange(2, 1, rows.length, 2).setNumberFormat('@').setValues(rows);
}

function normalizeExpiryLocal_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, TZ, "yyyy-MM-dd'T'HH:mm");
  }
  var s = String(v).trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5];
  return s;
}

function expiryToMs_(localStr) {
  if (!localStr) return 0;
  var s = String(localStr);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return 0;
  try {
    var d = Utilities.parseDate(s, TZ, "yyyy-MM-dd'T'HH:mm");
    // parseDate 는 2026-12-99 같은 값을 다음 달로 넘겨 버리므로, 되돌린 문자열이 원래 값과 같은지 확인한다.
    if (Utilities.formatDate(d, TZ, "yyyy-MM-dd'T'HH:mm") !== s) return 0;
    return d.getTime();
  } catch (e) { return 0; }
}

function parseBoolLoose_(v) {
  if (v === true) return true;
  if (v === false) return false;
  var s = String(v === null || v === undefined ? '' : v).trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'on' || s === 'yes' || s === 'y';
}

function readEventConfig_() {
  var map = readSettingsMap_();
  var mode = String(map['event_mode'] === undefined ? '' : map['event_mode']).trim().toLowerCase();
  var type = String(map['event_type'] === undefined ? '' : map['event_type']).trim().toLowerCase();
  return {
    mode: mode === 'on' ? 'on' : 'off',
    type: type === 'file' ? 'file' : 'url',
    title: String(map['event_title'] === undefined ? '' : map['event_title']).replace(/\s+/g, ' ').trim().slice(0, 80),
    url: String(map['event_url'] === undefined ? '' : map['event_url']).trim().slice(0, 1500),
    fileId: String(map['event_file_id'] === undefined ? '' : map['event_file_id']).trim(),
    fileName: String(map['event_file_name'] === undefined ? '' : map['event_file_name']).trim(),
    fileMime: String(map['event_file_mime'] === undefined ? '' : map['event_file_mime']).trim(),
    fileSize: Number(map['event_file_size']) || 0,
    expiresAt: normalizeExpiryLocal_(map['event_expires_at']),
    redirectImmediate: parseBoolLoose_(map['event_redirect']),
    folderId: String(map['event_folder_id'] === undefined ? '' : map['event_folder_id']).trim()
  };
}

function eventPayload_(ev) {
  var now = new Date();
  var nowMs = now.getTime();
  var expMs = expiryToMs_(ev.expiresAt);
  var expired = expMs > 0 && nowMs >= expMs;
  var hasContent = (ev.type === 'file') ? !!ev.fileId : !!ev.url;
  var out = {
    active: ev.mode === 'on' && !expired && hasContent,
    mode: ev.mode,
    type: ev.type,
    title: ev.title,
    url: ev.type === 'url' ? ev.url : '',
    fileId: ev.fileId,
    fileName: ev.fileName,
    fileMime: ev.fileMime,
    fileSize: ev.fileSize,
    expiresAt: ev.expiresAt,
    expiresAtMs: expMs,
    expired: expired,
    redirectImmediate: !!ev.redirectImmediate,
    serverNowMs: nowMs,
    serverTime: Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm:ss')
  };
  if (ev.fileId) {
    out.viewUrl = 'https://drive.google.com/file/d/' + ev.fileId + '/view';
    out.previewUrl = 'https://drive.google.com/file/d/' + ev.fileId + '/preview';
    out.downloadUrl = 'https://drive.google.com/uc?export=download&id=' + ev.fileId;
    out.thumbnailUrl = 'https://drive.google.com/thumbnail?id=' + ev.fileId + '&sz=w2000';
  }
  if (ev.folderId) out.folderUrl = 'https://drive.google.com/drive/folders/' + ev.folderId;
  return out;
}

function saveEvent_(params) {
  if (!isAdminPin_(params)) return { ok: false, error: '관리자 PIN이 필요합니다.' };
  var ev = readEventConfig_();

  if (hasParam_(params, ['mode', 'eventMode'])) {
    ev.mode = parseBoolLoose_(firstParam_(params, ['mode', 'eventMode'])) ? 'on' : 'off';
  }
  if (hasParam_(params, ['type', 'eventType'])) {
    var t = String(firstParam_(params, ['type', 'eventType']) || '').trim().toLowerCase();
    if (t !== 'url' && t !== 'file') return { ok: false, error: '이벤트 방식은 url 또는 file 이어야 합니다.' };
    ev.type = t;
  }
  if (hasParam_(params, ['title', 'eventTitle'])) {
    var title = String(firstParam_(params, ['title', 'eventTitle']) || '').replace(/\s+/g, ' ').trim();
    if (title.length > 80) return { ok: false, error: '이벤트 제목은 80자 이내로 입력해 주세요.' };
    ev.title = title;
  }
  if (hasParam_(params, ['url', 'eventUrl'])) {
    var url = String(firstParam_(params, ['url', 'eventUrl']) || '').trim();
    if (url && !/^https?:\/\//i.test(url)) {
      if (/^[a-z0-9.-]+\.[a-z]{2,}([\/?#].*)?$/i.test(url)) url = 'https://' + url;
      else return { ok: false, error: '링크는 https:// 로 시작해야 합니다.' };
    }
    if (url.length > 1500) return { ok: false, error: '링크가 너무 깁니다.' };
    ev.url = url;
  }
  if (hasParam_(params, ['fileId', 'eventFileId'])) {
    ev.fileId = String(firstParam_(params, ['fileId', 'eventFileId']) || '').trim();
  }
  if (hasParam_(params, ['fileName', 'eventFileName'])) {
    ev.fileName = String(firstParam_(params, ['fileName', 'eventFileName']) || '').trim().slice(0, 200);
  }
  if (hasParam_(params, ['fileMime', 'eventFileMime'])) {
    ev.fileMime = String(firstParam_(params, ['fileMime', 'eventFileMime']) || '').trim().slice(0, 120);
  }
  if (hasParam_(params, ['fileSize', 'eventFileSize'])) {
    ev.fileSize = Math.max(0, Number(firstParam_(params, ['fileSize', 'eventFileSize'])) || 0);
  }
  if (!ev.fileId) { ev.fileName = ''; ev.fileMime = ''; ev.fileSize = 0; }
  if (hasParam_(params, ['expiresAt', 'eventExpiresAt'])) {
    var exp = normalizeExpiryLocal_(firstParam_(params, ['expiresAt', 'eventExpiresAt']));
    if (exp && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(exp) || !expiryToMs_(exp))) {
      return { ok: false, error: '자동 종료 시간 형식이 올바르지 않습니다. (예: 2026-12-29T14:30)' };
    }
    ev.expiresAt = exp;
  }
  if (hasParam_(params, ['redirectImmediate', 'eventRedirectImmediate'])) {
    ev.redirectImmediate = parseBoolLoose_(firstParam_(params, ['redirectImmediate', 'eventRedirectImmediate']));
  }

  if (ev.mode === 'on') {
    if (ev.type === 'url' && !ev.url) return { ok: false, error: '이벤트 링크(URL)를 먼저 입력해 주세요.' };
    if (ev.type === 'file' && !ev.fileId) return { ok: false, error: '이벤트 파일을 먼저 업로드해 주세요.' };
  }

  var lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(10000)) return { ok: false, error: '요청이 몰리고 있습니다. 잠시 후 다시 시도해 주세요.' };
  } catch (err) {
    return { ok: false, error: '잠시 후 다시 시도해 주세요.' };
  }

  try {
    var ss = getSs_();
    var sheet = getOrCreateSheet_(ss, SETTINGS_SHEET, SETTINGS_HEADERS, false);
    setSettingsMany_(sheet, [
      ['event_mode', ev.mode],
      ['event_type', ev.type],
      ['event_title', ev.title],
      ['event_url', ev.url],
      ['event_file_id', ev.fileId],
      ['event_file_name', ev.fileName],
      ['event_file_mime', ev.fileMime],
      ['event_file_size', ev.fileId ? String(ev.fileSize || 0) : '0'],
      ['event_expires_at', ev.expiresAt],
      ['event_redirect', ev.redirectImmediate ? '1' : '0']
    ]);
    return { ok: true, event: eventPayload_(ev) };
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

function getOrCreateEventFolder_() {
  var it = DriveApp.getFoldersByName(EVENT_FOLDER_NAME);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(EVENT_FOLDER_NAME);
  try { folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  return folder;
}

function eventUploadStart_(params) {
  if (!isAdminPin_(params)) return { ok: false, error: '관리자 PIN이 필요합니다.' };
  var fileName = String(firstParam_(params, ['fileName', 'name']) || '')
    .replace(/[\\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!fileName) fileName = 'event-file';
  var mimeType = String(firstParam_(params, ['mimeType', 'mime']) || '').trim().slice(0, 120);
  if (!mimeType || mimeType.indexOf('/') < 0) mimeType = 'application/octet-stream';
  var size = Math.floor(Number(firstParam_(params, ['size']) || 0));
  if (!(size > 0)) return { ok: false, error: '파일이 비어 있습니다.' };
  if (size > EVENT_MAX_BYTES) {
    return { ok: false, code: 'too_big', error: '파일이 너무 큽니다. 최대 20MB까지 올릴 수 있습니다. (현재 ' + (Math.round(size / 1048576 * 10) / 10) + 'MB)' };
  }

  var folder;
  try { folder = getOrCreateEventFolder_(); } catch (err) {
    return { ok: false, error: '드라이브 폴더를 열지 못했습니다: ' + errText_(err) };
  }

  var res;
  try {
    res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true', {
      method: 'post',
      contentType: 'application/json; charset=UTF-8',
      headers: {
        Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(size)
      },
      payload: JSON.stringify({ name: fileName, mimeType: mimeType, parents: [folder.getId()] }),
      muteHttpExceptions: true
    });
  } catch (err2) {
    return { ok: false, error: '드라이브 업로드 세션을 열지 못했습니다: ' + errText_(err2) };
  }
  var code = res.getResponseCode();
  if (code !== 200 && code !== 201) {
    return { ok: false, error: '드라이브 업로드 세션 오류 (' + code + '): ' + String(res.getContentText() || '').slice(0, 180) };
  }
  var headers = res.getHeaders() || {};
  var loc = headers['location'] || headers['Location'] || '';
  if (!loc) return { ok: false, error: '드라이브 업로드 주소를 받지 못했습니다.' };

  var uploadId = newId_('evup');
  var meta = { uri: loc, fileName: fileName, mimeType: mimeType, size: size, offset: 0 };
  CacheService.getScriptCache().put('evup_' + uploadId, JSON.stringify(meta), 21600);

  try {
    var ss = getSs_();
    var sheet = getOrCreateSheet_(ss, SETTINGS_SHEET, SETTINGS_HEADERS, false);
    setSettingValue_(sheet, 'event_folder_id', folder.getId());
  } catch (e3) {}

  return { ok: true, uploadId: uploadId, chunkSize: EVENT_CHUNK_SIZE, maxBytes: EVENT_MAX_BYTES };
}

function eventUploadChunk_(params) {
  if (!isAdminPin_(params)) return { ok: false, error: '관리자 PIN이 필요합니다.' };
  var uploadId = String(firstParam_(params, ['uploadId']) || '').trim();
  if (!uploadId) return { ok: false, error: '업로드 ID가 없습니다.' };
  var cache = CacheService.getScriptCache();
  var key = 'evup_' + uploadId;
  var raw = cache.get(key);
  if (!raw) return { ok: false, code: 'session_expired', error: '업로드 세션이 만료되었습니다. 파일을 다시 선택해 주세요.' };
  var meta = JSON.parse(raw);
  var offset = Math.floor(Number(firstParam_(params, ['offset']) || 0));
  if (offset !== meta.offset) {
    return { ok: false, code: 'offset', offset: meta.offset, error: '업로드 위치가 맞지 않습니다. 다시 시도해 주세요.' };
  }
  var b64 = String(firstParam_(params, ['data']) || '');
  if (b64.indexOf('base64,') >= 0) b64 = b64.slice(b64.indexOf('base64,') + 7);
  if (!b64) return { ok: false, error: '업로드 데이터가 비어 있습니다.' };
  var bytes;
  try { bytes = Utilities.base64Decode(b64); } catch (err) { return { ok: false, error: '파일 데이터를 읽지 못했습니다.' }; }
  var remain = meta.size - meta.offset;
  if (bytes.length > remain) bytes = bytes.slice(0, remain);
  if (!bytes.length) return { ok: false, error: '업로드 데이터가 비어 있습니다.' };
  var end = meta.offset + bytes.length - 1;
  var res;
  try {
    res = UrlFetchApp.fetch(meta.uri, {
      method: 'put',
      contentType: meta.mimeType,
      headers: {
        Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
        'Content-Range': 'bytes ' + meta.offset + '-' + end + '/' + meta.size
      },
      payload: bytes,
      muteHttpExceptions: true
    });
  } catch (err2) {
    return { ok: false, error: '드라이브에 연결하지 못했습니다: ' + errText_(err2) };
  }
  var code = res.getResponseCode();
  if (code === 308) {
    meta.offset += bytes.length;
    cache.put(key, JSON.stringify(meta), 21600);
    return { ok: true, done: false, offset: meta.offset, size: meta.size };
  }
  if (code === 200 || code === 201) {
    var data = null;
    try { data = JSON.parse(res.getContentText()); } catch (e) { data = null; }
    var fileId = data && data.id ? String(data.id) : '';
    if (!fileId) return { ok: false, error: '드라이브에서 파일 ID를 받지 못했습니다.' };
    try {
      DriveApp.getFileById(fileId).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (e4) {}
    cache.remove(key);
    return {
      ok: true, done: true,
      file: { fileId: fileId, fileName: meta.fileName, fileMime: meta.mimeType, fileSize: meta.size }
    };
  }
  return { ok: false, error: '드라이브 업로드 오류 (' + code + ') ' + String(res.getContentText() || '').slice(0, 180) };
}

function deleteEventFile_(params) {
  if (!isAdminPin_(params)) return { ok: false, error: '관리자 PIN이 필요합니다.' };
  var fileId = String(firstParam_(params, ['fileId']) || '').trim();
  if (!fileId) return { ok: false, error: '삭제할 파일이 지정되지 않았습니다.' };
  try {
    var file = DriveApp.getFileById(fileId);
    var parentIds = [];
    var parents = file.getParents();
    while (parents.hasNext()) parentIds.push(parents.next().getId());
    var allowed = false;
    var folderId = readEventConfig_().folderId;
    if (folderId && parentIds.indexOf(folderId) >= 0) allowed = true;
    if (!allowed) {
      var it = DriveApp.getFoldersByName(EVENT_FOLDER_NAME);
      while (it.hasNext()) { if (parentIds.indexOf(it.next().getId()) >= 0) { allowed = true; break; } }
    }
    if (!allowed) return { ok: false, error: '이벤트 폴더 안의 파일이 아니어서 지우지 않았습니다.' };
    file.setTrashed(true);
    return { ok: true, trashed: fileId };
  } catch (err) {
    return { ok: false, error: '파일을 찾거나 지우지 못했습니다: ' + errText_(err) };
  }
}

/** 에디터에서 한 번 실행: 이벤트 폴더를 만들고(드라이브 권한 승인 유도) 설정 요약을 로그에 남긴다. */
function setupEventMode() {
  var folder = getOrCreateEventFolder_();
  try {
    var ss = getSs_();
    var sheet = getOrCreateSheet_(ss, SETTINGS_SHEET, SETTINGS_HEADERS, false);
    setSettingValue_(sheet, 'event_folder_id', folder.getId());
  } catch (e) {}
  var info = {
    folderName: EVENT_FOLDER_NAME,
    folderId: folder.getId(),
    folderUrl: 'https://drive.google.com/drive/folders/' + folder.getId(),
    event: eventPayload_(readEventConfig_())
  };
  Logger.log(JSON.stringify(info, null, 2));
  return info;
}

/* ─────────────────────────  시트 읽기/쓰기  ───────────────────────── */

function readConfig_() {
  var ss = getSs_();
  var sheet = getOrCreateSheet_(ss, CONFIG_SHEET, CONFIG_HEADERS, false);
  var map = {};
  var last = sheet.getLastRow();
  if (last > 1) {
    var rows = sheet.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      var key = String(rows[i][0] || '').trim();
      if (!key) continue;
      map[key] = rows[i][1];
    }
  }

  var conf = {};
  var keys = ['title', 'subtitle', 'badge', 'notice'];
  for (var k = 0; k < keys.length; k++) {
    var name = keys[k];
    var v = String(map[name] === undefined || map[name] === null ? '' : map[name]).replace(/\s+/g, ' ').trim();
    if (!v && name !== 'notice') {
      v = DEFAULT_CONFIG[name];
      setConfigValue_(sheet, name, v);
    }
    if (v === '' && map[name] === undefined && name === 'notice') {
      setConfigValue_(sheet, 'notice', '');
    }
    conf[name] = v;
  }

  var rawLinks = map['links'];
  var links = parseLinksConfig_(rawLinks);
  if (rawLinks === undefined && !links.length) {
    links = DEFAULT_LINKS.slice();
    setConfigValue_(sheet, 'links', JSON.stringify(links));
  }
  conf.links = links;
  return conf;
}

function setConfigValue_(sheet, key, value) {
  var last = sheet.getLastRow();
  if (last > 1) {
    var keys = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0] || '').trim() === key) {
        sheet.getRange(i + 2, 2).setNumberFormat('@').setValue(value);
        return;
      }
    }
  }
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, 2).setNumberFormat('@').setValues([[key, value]]);
}

function readApps_(sheet) {
  var out = [];
  var last = sheet.getLastRow();
  if (last < 2) return out;
  var values = sheet.getRange(2, 1, last - 1, APP_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var id = String(row[0] || '').trim();
    if (!id) continue;
    var sortOrder = Number(row[7]);
    if (isNaN(sortOrder)) sortOrder = 0;
    var actRaw = row[8];
    var active = true;
    if (typeof actRaw === 'boolean') active = actRaw;
    else {
      var s = String(actRaw === null || actRaw === undefined ? '' : actRaw).trim().toLowerCase();
      active = !(s === 'false' || s === '0' || s === 'no' || s === 'off' || s === 'n');
    }
    out.push({
      rowIndex: i + 2,
      id: id,
      title: String(row[1] || '').trim(),
      subtitle: String(row[2] || '').trim(),
      icon: String(row[3] || '📱').trim() || '📱',
      color: String(row[4] || '#0f2440').trim() || '#0f2440',
      url: String(row[5] || '').trim(),
      group: String(row[6] || 'more').trim().toLowerCase() === 'main' ? 'main' : 'more',
      sortOrder: sortOrder,
      active: active
    });
  }
  return out;
}

function readAdminPin_() {
  var ss = getSs_();
  var sheet = getOrCreateSheet_(ss, SETTINGS_SHEET, SETTINGS_HEADERS, false);
  var last = sheet.getLastRow();
  if (last > 1) {
    var rows = sheet.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === 'admin_pin') {
        var v = String(rows[i][1] || '').trim();
        if (v) return v;
      }
    }
  }
  sheet.appendRow(['admin_pin', DEFAULT_ADMIN_PIN]);
  return DEFAULT_ADMIN_PIN;
}

function isAdminPin_(params) {
  var pin = String(firstParam_(params, ['pin', 'PIN']) || '').trim();
  return !!pin && pin === readAdminPin_();
}

function getSs_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('스프레드시트에 연결된 스크립트가 아닙니다.');
  return ss;
}

function getOrCreateSheet_(ss, name, headers, first) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    var all = ss.getSheets();
    var blank = null;
    for (var i = 0; i < all.length; i++) {
      var s = all[i];
      if (s.getName() === 'Sheet1' && s.getLastRow() === 0 && s.getLastColumn() <= 1) { blank = s; break; }
    }
    if (first && blank) {
      blank.setName(name);
      sheet = blank;
    } else {
      sheet = ss.insertSheet(name);
    }
  }

  if (headers && headers.length) {
    var same = true;
    if (sheet.getLastRow() === 0) {
      same = false;
    } else {
      var cur = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
      for (var j = 0; j < headers.length; j++) {
        if (String(cur[j] || '').trim() !== headers[j]) { same = false; break; }
      }
    }
    if (!same) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (sheet.getFrozenRows() < 1) sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  return sheet;
}

function getConfigSheet_() {
  var ss = getSs_();
  var sheet = getOrCreateSheet_(ss, CONFIG_SHEET, CONFIG_HEADERS, false);
  var maxRows = sheet.getMaxRows();
  if (maxRows > 1) sheet.getRange(2, 1, maxRows - 1, 2).setNumberFormat('@');
  sheet.setColumnWidth(1, 120);
  sheet.setColumnWidth(2, 460);
  return sheet;
}

function getAppsSheet_() {
  var ss = getSs_();
  var sheet = getOrCreateSheet_(ss, APPS_SHEET, APP_HEADERS, true);
  var maxRows = sheet.getMaxRows();
  if (maxRows > 1) sheet.getRange(2, 1, maxRows - 1, APP_HEADERS.length).setNumberFormat('@');
  sheet.setColumnWidth(1, 120);
  sheet.setColumnWidth(2, 170);
  sheet.setColumnWidth(3, 240);
  sheet.setColumnWidth(4, 50);
  sheet.setColumnWidth(5, 70);
  sheet.setColumnWidth(6, 300);
  sheet.setColumnWidth(7, 60);
  sheet.setColumnWidth(8, 70);
  sheet.setColumnWidth(9, 60);
  return sheet;
}

function getNewMembersSheet_() {
  var ss = getSs_();
  var sheet = getOrCreateSheet_(ss, NEW_MEMBERS_SHEET, NEW_MEMBER_HEADERS, false);
  var maxRows = sheet.getMaxRows();
  if (maxRows > 1) sheet.getRange(2, 1, maxRows - 1, NEW_MEMBER_HEADERS.length).setNumberFormat('@');
  sheet.setColumnWidth(1, 110);
  sheet.setColumnWidth(2, 150);
  sheet.setColumnWidth(3, 100);
  sheet.setColumnWidth(4, 120);
  sheet.setColumnWidth(5, 110);
  sheet.setColumnWidth(6, 90);
  sheet.setColumnWidth(7, 50);
  sheet.setColumnWidth(8, 170);
  sheet.setColumnWidth(9, 220);
  sheet.setColumnWidth(10, 80);
  sheet.setColumnWidth(11, 100);
  sheet.setColumnWidth(12, 240);
  sheet.setColumnWidth(13, 130);
  sheet.setColumnWidth(14, 90);
  return sheet;
}

/* ─────────────────────────  작은 도우미  ───────────────────────── */

function hasParam_(params, keys) {
  for (var i = 0; i < keys.length; i++) {
    if (params[keys[i]] !== undefined && params[keys[i]] !== null) return true;
  }
  return false;
}

function firstParam_(params, keys) {
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (params[k] !== undefined && params[k] !== null && params[k] !== '') return params[k];
  }
  return '';
}

function digits_(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[^0-9]/g, '');
}

function newId_(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
}

function errText_(err) {
  if (!err) return '알 수 없는 오류';
  return String(err.message || err);
}

/* ─────────────────────────  관리용  ───────────────────────── */

/** 에디터에서 직접 한 번 실행: 탭·헤더·기본 설정·기본 앱 11개를 만들고 요약을 로그에 남긴다. */
function setup() {
  var pin = readAdminPin_();
  var conf = readConfig_();
  var appsSheet = getAppsSheet_();
  var newMembersSheet = getNewMembersSheet_();

  var seeded = 0;
  if (readApps_(appsSheet).length === 0) {
    var rows = [];
    for (var i = 0; i < DEFAULT_APPS.length; i++) {
      var a = DEFAULT_APPS[i];
      rows.push([a.id, a.title, a.subtitle, a.icon, a.color, a.url, a.group, a.sortOrder, true]);
    }
    appsSheet.getRange(2, 1, rows.length, APP_HEADERS.length).setNumberFormat('@').setValues(rows);
    seeded = rows.length;
  }

  var ss = getSs_();
  var info = {
    spreadsheet: ss.getUrl(),
    spreadsheetId: ss.getId(),
    config: conf,
    adminPin: pin,
    apps: readApps_(appsSheet).length,
    seededApps: seeded,
    newMembers: Math.max(0, newMembersSheet.getLastRow() - 1)
  };
  Logger.log(JSON.stringify(info, null, 2));
  return info;
}

/** NewMembers 기록을 비운다(테스트 정리용). 헤더는 유지. */
function clearNewMembers() {
  var sheet = getNewMembersSheet_();
  var last = sheet.getLastRow();
  if (last > 1) sheet.deleteRows(2, last - 1);
  return { ok: true };
}
