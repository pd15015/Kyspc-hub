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
- 링크에 `#register` 를 넣은 카드는 앱 안의 교인등록 폼을 엽니다.

## API (`Code.gs`, GET · POST 모두 지원, `callback=함수명` 이면 JSONP)

| 요청 | 설명 |
| --- | --- |
| `?api=list` | `{ ok, config, apps, services, depts, serverTime }` — 활성 앱만, SortOrder 순 |
| `?api=admin_list&pin=<PIN>` | `config` + 숨김 포함 모든 앱 |
| `?api=saveConfig&pin=<PIN>&title=..&subtitle=..&badge=..&notice=..&links=[{label,url},..]` | 기본 설정 저장 (빈 `notice`/`links` 로 지우기 가능) |
| `?api=saveApp&pin=<PIN>&id=..&title=..&subtitle=..&icon=..&color=..&url=..&group=main\|more&sortOrder=..&active=true\|false` | 앱 추가 / 수정 |
| `?api=deleteApp&pin=<PIN>&id=..` | 앱 삭제 |
| `?api=reorderApps&pin=<PIN>&id=..&dir=up\|down` | 같은 영역 안에서 위/아래 이동 |
| `?api=register_member&koreanName=..&englishName=..&phone=..&birth=..&gender=..&email=..&address=..&dept=..&service=..&memo=..` | 출석부 `Members` 탭에 등록 (POST JSON 가능) |

## 시트 탭

| 시트 탭 | 내용 |
| --- | --- |
| `Config` | `key` / `value` — `title`, `subtitle`, `badge`, `notice`, `links`(JSON) |
| `Apps` | `ID` / `Title` / `Subtitle` / `Icon` / `Color` / `Url` / `Group` / `SortOrder` / `Active` |
| `NewMembers` | `ID` / `RegisteredAt` / `KoreanName` / `EnglishName` / `Phone` / `Birth` / `Gender` / `Email` / `Address` / `Dept` / `Service` / `Memo` / `MemberId` / `Status` |
| `Settings` | `admin_pin` |

## 출석부 쪽 변경 (KYSPC 출석부 Apps Script)

`register_member` API 하나만 추가했습니다. `api=meta`, `checkin_self`, `checkin_qr`, `checkin_token`, `admin_qr_list` 와 `getInitialData`·`setAttendance`·`saveMember`·`deleteMember`·`saveMeta` 는 그대로입니다.

- 기존 익명 배포(`AKfycbxiFjia...`)를 **배포 관리 → 수정 → 새 버전**으로 올려 주소(`https://script.google.com/macros/s/AKfycbxiFjiaKoN0ukZIOTlWIBGgZr9Z1rJJFFBr6ciGxhvkJQXH2WoqEXGnpdI5Mjyjd1F3CA/exec`)가 그대로 유지됩니다.
- 로컬 사본: `exports/church-attendance-gsheet/Code.gs`.

## 파일

- `index.html` — 성도용 페이지 (히어로 · 골드 필 버튼 · 더 많은 교회 앱 · 교인등록 시트 · 관리자 시트)
- `Code.gs` — Apps Script 백엔드(구글 시트). 실제 관리자 PIN 은 시트 `Settings.admin_pin` 에 있으며, 공개 저장소의 기본값은 자리표시자(`ADMIN_PIN_HERE`)입니다.
- `manifest.webmanifest`, `assets/icons/*` — 앱 아이콘·매니페스트(크림+앤틱골드), `assets/kyspc-logo-gold.png` — 골드 교회 로고, `make_icons.py` — 아이콘 생성 스크립트
- `test_local.py` — 로컬 서버로 모바일(390px)·데스크톱(1280px) 화면과 실제 `/exec` 연동(교인등록 · 관리자)을 검증하는 Playwright 스크립트

## 운영 메모

- 모바일 로딩은 `fetch` GET(20초 타임아웃) → JSONP 폴백 → 1회 자동 재시도 순서입니다. 교인등록은 POST(JSON, `text/plain`) 우선 → 실패하면 GET/JSONP 로 폴백합니다.
- Apps Script 를 고친 뒤에는 기존 배포를 **배포 관리 → 수정 → 새 버전**으로 올리면 `/exec` 주소가 그대로 유지됩니다.
- GitHub Pages 는 `cache-control: max-age=600` 이라 바로 반영이 안 되면 `?v=N` 을 붙여 확인합니다.
- 이 페이지를 NFC 태그(NTAG215)에 `URL / URI` 레코드로 쓰거나 QR 코드로 인쇄하면, 태그 하나로 교회 앱 전체가 열립니다.
