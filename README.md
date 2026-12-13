# Kirinuki Edit Mobile

## ※ 주의

- 전체 코드를 Claude Code로 제작했으며, 개발자가 직접 수정하지 않았습니다.
- 버그 수정이나 기능 추가, 문의 대응을 보장하지 않습니다.
- 원본 영상은 반드시 따로 보관하세요. 이 도구가 만든 파일이나 설정이 기존 작업을 덮어쓰거나 지울 수 있고, 그로 인한 손실에 책임지지 않습니다.

## 개요

휴대폰에서 방송 다시보기를 쇼츠·롱폼으로 편집하는 앱입니다 (https://ke-m.vercel.app/). 앱은 요청만 남기고, 편집은 **사용자 자신의 Claude Code 루틴**이 이 저장소로 합니다. 편집에 드는 사용량은 각자의 Claude 계정에서 나갑니다.

## 사용자

### 처음 한 번: 세션 연결

앱의 **설정 → 세션 연결**이 순서대로 안내합니다.

1. claude.ai/code/routines에서 루틴을 만듭니다.
   - 저장소: `Kirinuki-Edit-Mobile`
   - 프롬프트: 세션 연결 창의 문장을 그대로 붙여 넣기
   - 환경: 네트워크 **전체 허용**
2. 루틴에 API 트리거를 추가하고, 루틴 ID와 토큰을 앱에 넣습니다.
3. 앱이 만든 에이전트 키를 루틴 환경에 넣습니다.
   - Claude 앱: 환경 변수 `KEDB_TOKEN=<키>`
   - 웹: 호스트 `ke-m.vercel.app`의 네트워크 시크릿 (Authorization, Bearer)
4. **연결 확인**을 눌러 응답 시각이 바뀌는지 봅니다.

### 알아 둘 것

- 스타일 기본값은 **없음**입니다. 원본 비율 그대로이고 자동 컷도 하지 않습니다. 컷·자막·효과는 지시에 적은 것만 합니다. 디자인이 필요하면 기본 쇼츠 등을 고르세요.
- 결과 영상은 **다운로드**나 저장 공간의 **보관**으로 휴대폰에 저장하세요. 저장 공간이 부족하면 렌더본·미리보기·4K를 **삭제**하거나 **저장소 정리**를 누르세요.
- **완료**한 프로젝트는 원본과 작업 파일이 지워져서 다시 편집할 수 없습니다.
- 에이전트 키를 다시 만들면 이전 키는 바로 막힙니다. 루틴 환경의 키도 바꿔 주세요.

## 개발자

| 폴더 | 내용 |
|---|---|
| `apps/mobile/` | 앱(`src/`)과 서버 함수(`api/`, Vercel). `node apps/mobile/build.mjs`로 빌드합니다. `dist/`는 직접 고치지 않습니다 |
| `cloud/` | 루틴이 따르는 규칙과 스크립트. 시작점은 `cloud/ROUTINE.md` |
| `shortsmith/` | 편집 엔진 (컷 → 화면 → 장면 → 렌더, Remotion + ffmpeg) |
| `presets/` | 스타일. `none` = 없음, `gibon-shorts-all` = 기본 쇼츠 |
| `services/search-worker/` | 채널·다시보기 검색 (Cloudflare Workers) |

- 배포와 환경 변수 (Firebase, Cloudflare R2, Vercel): [apps/mobile/README.md](apps/mobile/README.md)
- 요청 처리 방법: [cloud/README.md](cloud/README.md)
- 위 문서들은 영어입니다. 루틴은 매번 저장소를 새로 받으므로, `cloud/` 규칙을 고치면 다음 요청부터 바로 적용됩니다.

## 라이선스

Copyright (C) 2026 seoldam82

- 이 저장소: GPL-3.0 ([LICENSE](LICENSE))
- `shortsmith/`: AGPL-3.0 ([shortsmith/LICENSE](shortsmith/LICENSE))
- 영상 렌더링에 [Remotion](https://www.remotion.dev/) 을 씁니다. Remotion 은 개인과 3명 이하 회사는 무료이고, 그보다 큰 회사는 [Remotion 회사 라이선스](https://www.remotion.dev/license)가 필요합니다. 이 프로젝트가 쓰는 Remotion 패키지에는 Remotion 자체 라이선스가 그대로 적용됩니다.
- 글꼴은 포함되어 있지 않습니다. 파일을 다시 배포하기 전에 각 글꼴의 라이선스를 확인하세요.
