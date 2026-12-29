# KYSPC 교회 허브 (Kyspc-hub)

코이노스영생장로교회(KYSPC)의 교회 앱들을 **NFC 태그 / QR 코드 하나**로 여는 모바일 링크 허브입니다.
교인등록 폼은 기존 **KYSPC 출석부** 구글 시트의 `Members` 탭에 바로 등록되고, **관리자(PIN)** 화면에서 앱 카드와 허브 문구를 언제든 추가·수정·순서 변경·숨김·삭제할 수 있습니다.

- 성도용 페이지: <https://pd15015.github.io/Kyspc-hub/>
- 백엔드(Apps Script 웹앱): `https://script.google.com/macros/s/AKfycbzsSLO64NGFFSThHDacu9s8nlT7bmRj_ZwbLFyoSKMAvFsfY_UxCfkonlULpHR3PXTk/exec`
- 구글 시트(`pd@kychurch.com`): `KYSPC 교회 허브` — <https://docs.google.com/spreadsheets/d/1NP2681i4mOBEl5-MQxZO9QDP6IHjFZqUbB2U4zKNsxA/edit>
- 관리자 PIN: 시트 `Settings` 탭의 `admin_pin` (배포본 시트에 설정되어 있음)

## 화면 구성

- **상단**: 골드 교회 로고, `Config.badge`(작은 글자) · `Config.title` · `Config.subtitle`, 그 아래 작은 아이콘 링크 줄(교회 홈페이지 · 오시는 길 · 교회 이메일, `Config.links`), 선택 공지(`Config.notice`).
- **메인 버튼 4개** (`Group = main`): `교인등록` · `실시간 통역` · `온라인 헌금` · `날마다 솟는 샘물` — 크림/샴페인 배경 위 골드 풀 필 버튼.
- **더 많은 교회 앱** (`Group = more`, 접었다 펼치기): 주일 출석 체크인 · 소그룹 장소 예약 · 성경·주석 자료실 · 당신을 위한 복음 G4U · 주일 주차 스탬프 · 샬롬카페 후원 · 중고등부 수련회 합심기도.
- **푸터**: 작은 `관리자` 링크 → PIN 입력 → 관리자 시트.
- 마지막 성공 데이터는 `localStorage` 에 캐시해 바로 그리고, `fetch` GET(20초 타임아웃) → JSONP 폴백 → 1회 자동 재시도로 불러옵니다.

## 이벤트 바로가기 모드 (Event Mode)

평소에는 아무 표시 없이 지금의 허브 화면 그대로이고, 관리자 화면의 **`이벤트 모드`** 탭에서 스위치를 켜면 성도가 QR·NFC로 들어왔을 때 이벤트 화면이 먼저 열립니다.

- **외부 링크 (`type=url`)**: Google Maps·YouTube·Slides 등 웹 주소. `스캔하면 바로 이동(자동 리다이렉트)`를 켜면 짧은 안내 카드 뒤 `location.replace` 로 이동하고, 끄면 `바로 열기` 버튼이 있는 이벤트 카드를 보여 줍니다.
- **파일 업로드 (`type=file`)**: `pd@kychurch.com` 드라이브의 `KYSPC_허브이벤트파일` 폴더에 올립니다(최대 20MB, 1MB 청크 업로드, 파일은 링크 있는 사람 보기).
  - 사진: 모바일 뷰어(탭하면 확대) + `원본 열기` · `다운로드`
  - PDF: Drive 미리보기 iframe + `PDF 열기` · `다운로드`
  - 그 밖의 파일(PPT·DOC 등): 파일 카드 + `Google Drive에서 열기` · `미리보기` · `다운로드`
- **자동 종료 시간(선택, 미국 동부 시간)**: 저장한 시각이 지나면 서버가 `active=false` 로 내려 평소 허브가 보이고, 보고 있던 화면도 자동으로 허브로 돌아옵니다.
- **관리자 우회**: `?stay=1` · `?admin=1` · `#admin` 은 이벤트가 켜져 있어도 항상 허브/관리자를 엽니다. 관리자 화면에 복사 버튼이 있는 우회 링크: `https://pd15015.github.io/Kyspc-hub/?stay=1`
- 이벤트가 켜져 있으면 방문자는 목록을 받기 전 첫 화면(크림 스플래시)을 잠깐 거칩니다 — `event` 상태를 서버 응답으로만 판단해 꺼진 뒤 옛 이벤트가 남지 않게 하기 위해서입니다.
- **OFF 상태(기본값)**에서는 일반 방문자 화면과 `list` 응답의 기존 항목이 이전과 같습니다(`event` 키만 추가).

## 교인등록 (출석부 자동 연동)

허브의 `교인등록` 버튼은 앱 안의 바텀시트 폼을 엽니다.

| 입력 | 필수 | 출석부 `Members` 열 |
| --- | --- | --- |
| 이름(한글) | ✔ | `Name` |
| 영문 이름 | | `Group` 메모(`영문: ...`) |
| 휴대폰 번호 | ✔ | `Mobile` (`571-436-6777` 형식) |
| 생년월일 | | `Birth` (`YYYY-MM-DD`) · `Age`(만 나이 자동 계산) |
| 성별 | | `Group` 메모(`성별: ...`) |
| 이메일 | | `Group` 메모(`이메일: ...`) |
| 주소 | | `Address` · `City` · `Zip`(주소에서 자동 추출) |
| 부서 | | `Dept` |
| 예배 | | `Service` (출석부 예배 ID) |
| 가족 / 기도제목 메모 | | `Group` 메모(`메모: ...`) |

- 새 행의 `ID` 는 `mem_reg_...`, `Group`(구분자·메모)은 `허브 교인등록 YYYY-MM-DD | ...` 로 시작해 출석부 앱에서 쉽게 찾을 수 있습니다.
- 같은 이름 + 같은 휴대폰 번호가 이미 있으면 새 행을 만들지 않고 **"이미 등록된 성도님 정보입니다."** 를 보여 줍니다.
- 허브 백엔드가 출석부 익명 웹앱의 `api=register_member` 로 전달하고, 허브 시트 `NewMembers` 탭에 기록을 남깁니다(성공/중복/실패 상태).

## 관리자 (PIN)

- **앱 메뉴 관리**: 새 앱 추가, 기존 앱 수정(제목 · 부제 · 아이콘 이모지 · 색상 · 링크 · 영역[메인/더보기] · 표시 ON/OFF), ▲▼ 순서 이동, 삭제.
- **기본 설정**: 교회 제목 · 부제 · 배지 · 상단 공지 문구, 아이콘 링크(추가/삭제/수정) 저장.
- **이벤트 모드**: 큰 ON/OFF 스위치(원탭으로 바로 저장), 제목, 외부 링크 / 파일 업로드 선택, 드래그·선택 업로드(진행률), 자동 종료 시간, 관리자 우회 링크 복사.
- 링크에 `#register` 를 넣은 카드는 앱 안의 교인등록 폼을 엽니다.

## API (`Code.gs`, GET · POST 모두 지원, `callback=함수명` 이면 JSONP)

| 요청 | 설명 |
| --- | --- |
| `?api=list` | `{ ok, config, apps, services, depts, event, serverTime }` — 활성 앱만, SortOrder 순 |
| `?api=admin_list&pin=<PIN>` | `config` + 숨김 포함 모든 앱 + `event` 설정 |
| `?api=saveConfig&pin=<PIN>&title=..&subtitle=..&badge=..&notice=..&links=[{label,url},..]` | 기본 설정 저장 (빈 `notice`/`links` 로 지우기 가능) |
| `?api=saveApp&pin=<PIN>&id=..&title=..&subtitle=..&icon=..&color=..&url=..&group=main\|more&sortOrder=..&active=true\|false` | 앱 추가 / 수정 |
| `?api=deleteApp&pin=<PIN>&id=..` | 앱 삭제 |
| `?api=reorderApps&pin=<PIN>&id=..&dir=up\|down` | 같은 영역 안에서 위/아래 이동 |
| `?api=register_member&koreanName=..&englishName=..&phone=..&birth=..&gender=..&email=..&address=..&dept=..&service=..&memo=..` | 출석부 `Members` 탭에 등록 (POST JSON 가능) |
| `?api=saveEvent&pin=<PIN>&mode=on\|off&type=url\|file&title=..&url=..&fileId=..&fileName=..&fileMime=..&fileSize=..&expiresAt=YYYY-MM-DDTHH:mm&redirectImmediate=1\|0` | 이벤트 모드 설정 저장(한 번의 setValues 배치 쓰기). `expiresAt` 은 미국 동부 시간, 빈 값이면 자동 종료 없음 |
| `?api=event_upload_start&pin=<PIN>&fileName=..&mimeType=..&size=..` | Drive 재개형 업로드 세션 시작 → `{ uploadId, chunkSize(1048576), maxBytes }` (최대 20MB) |
| `?api=event_upload_chunk&pin=<PIN>&uploadId=..&offset=..&data=<base64>` | 1MB 청크 업로드. 완료 시 `{ done:true, file:{fileId,fileName,fileMime,fileSize} }` (파일은 링크 있는 사람 보기로 설정) |
| `?api=deleteEventFile&pin=<PIN>&fileId=..` | 이벤트 폴더 안의 파일만 드라이브 휴지통으로 |

## 시트 탭

| 시트 탭 | 내용 |
| --- | --- |
| `Config` | `key` / `value` — `title`, `subtitle`, `badge`, `notice`, `links`(JSON) |
| `Apps` | `ID` / `Title` / `Subtitle` / `Icon` / `Color` / `Url` / `Group` / `SortOrder` / `Active` |
| `NewMembers` | `ID` / `RegisteredAt` / `KoreanName` / `EnglishName` / `Phone` / `Birth` / `Gender` / `Email` / `Address` / `Dept` / `Service` / `Memo` / `MemberId` / `Status` |
| `Settings` | `admin_pin` + 이벤트 모드 키: `event_mode`, `event_type`, `event_title`, `event_url`, `event_file_id`, `event_file_name`, `event_file_mime`, `event_file_size`, `event_expires_at`, `event_redirect`, `event_folder_id` |

## 이벤트 파일 드라이브 폴더

- `pd@kychurch.com` 내 드라이브 `KYSPC_허브이벤트파일` (링크 있는 사람 보기): <https://drive.google.com/drive/folders/16YyZHMzZX1ZxlU4ehrwIk7F6_1GJLj-c>
- 드라이브 권한은 Apps Script 편집기에서 `setupEventMode()` 를 한 번 실행해 승인했습니다(폴더 생성 + `event_folder_id` 기록).
- 업로드는 Drive 재개형 업로드 API(`uploadType=resumable`)를 1MB 청크로 나눠 보내 Apps Script 요청 크기 제한을 피합니다.

## 출석부 쪽 변경 (KYSPC 출석부 Apps Script)

`register_member` API 하나만 추가했습니다. `api=meta`, `checkin_self`, `checkin_qr`, `checkin_token`, `admin_qr_list` 와 `getInitialData`·`setAttendance`·`saveMember`·`deleteMember`·`saveMeta` 는 그대로입니다.

- 기존 익명 배포(`AKfycbxiFjia...`)를 **배포 관리 → 수정 → 새 버전**으로 올려 주소(`https://script.google.com/macros/s/AKfycbxiFjiaKoN0ukZIOTlWIBGgZr9Z1rJJFFBr6ciGxhvkJQXH2WoqEXGnpdI5Mjyjd1F3CA/exec`)가 그대로 유지됩니다.
- 로컬 사본: `exports/church-attendance-gsheet/Code.gs`.

## 파일

- `index.html` — 성도용 페이지 (히어로 · 골드 필 버튼 · 더 많은 교회 앱 · 교인등록 시트 · 관리자 시트)
- `Code.gs` — Apps Script 백엔드(구글 시트). 실제 관리자 PIN 은 시트 `Settings.admin_pin` 에 있으며, 공개 저장소의 기본값은 자리표시자(`ADMIN_PIN_HERE`)입니다.
- `manifest.webmanifest`, `assets/icons/*` — 앱 아이콘·매니페스트(크림+앤틱골드), `assets/kyspc-logo-gold.png` — 골드 교회 로고, `make_icons.py` — 아이콘 생성 스크립트
- `test_local.py` — 로컬 서버로 모바일(390px)·데스크톱(1280px) 화면과 실제 `/exec` 연동(교인등록 · 관리자 · 이벤트 모드 라이브 E2E)을 검증하는 Playwright 스크립트
  - `LD_LIBRARY_PATH=/workspace/work/chromium-libs KYSPC_ADMIN_PIN=<PIN> python3 work/kyspc-hub/test_local.py`
  - `KYSPC_HUB_SKIP_BASIC=1` 로 이벤트 모드 테스트만 실행, `KYSPC_HUB_EVENT_TEST=0` 로 건너뛰기
  - 이벤트 테스트는 실제 이벤트를 켜고 끄며 이미지·PDF·DOCX(3청크)를 실제 드라이브에 올렸다가 정리합니다. 테스트 자산은 `tmp/hub_event/` 에 없으면 자동 생성합니다.

## 운영 메모

- 모바일 로딩은 `fetch` GET(20초 타임아웃) → JSONP 폴백 → 1회 자동 재시도 순서입니다. 교인등록은 POST(JSON, `text/plain`) 우선 → 실패하면 GET/JSONP 로 폴백합니다.
- Apps Script 를 고친 뒤에는 기존 배포를 **배포 관리 → 수정 → 새 버전**으로 올리면 `/exec` 주소가 그대로 유지됩니다.
- GitHub Pages 는 `cache-control: max-age=600` 이라 바로 반영이 안 되면 `?v=N` 을 붙여 확인합니다.
- 이 페이지를 NFC 태그(NTAG215)에 `URL / URI` 레코드로 쓰거나 QR 코드로 인쇄하면, 태그 하나로 교회 앱 전체가 열립니다.
