# homebrew-quetta

공개 Qwen Code(`qwen`)를 AMCG 사내 모델(qwen3.8-27b)에 맞춰 설정하는 `qwen-setup` 명령입니다.

## 설치와 실행

macOS (Homebrew):

```sh
brew tap choyunsung/quetta
brew trust choyunsung/quetta   # 최근 Homebrew 는 외부 tap 을 한 번 신뢰해야 설치된다
brew install qwen-setup
qwen-setup            # 설정을 맞춘다
qwen-setup --check    # 다른 점만 본다
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/choyunsung/homebrew-quetta/main/install.ps1 | iex
```

Linux: `node libexec/qwen-setup.mjs` 를 직접 실행합니다.

## 하는 일

- `~/.qwen/settings.json` 의 모델·접속 주소·인증 방식과 `~/.qwen/.env` 를 맞춥니다. `~/.quetta` 가 있으면 그쪽도 맞춥니다.
- 사용자가 넣은 다른 모델·MCP·훅·승인 모드는 건드리지 않습니다. 바꾸기 전에 `.bak-qwen-setup-<시각>` 으로 백업합니다.
- `~/.quetta-mcp.env` 가 있으면 quetta-agents MCP 를 등록하고 Quetta 규칙·훅을 설치합니다.
- 거의 안 쓰는 도구를 빼서 매 요청의 기본 프롬프트를 줄입니다. 내장 도구 12개는 `permissions.deny`, quetta-agents 도구 23개는 `excludeTools` 에 더합니다(목록은 `libexec/qwen-setup.mjs` 의 `DENY_TOOLS`·`QUETTA_EXCLUDE_TOOLS`). 이미 넣어 둔 항목은 그대로 둡니다. 빼지 않으려면 `--all-tools`.
- 접속 주소는 `--endpoint auto`(기본)일 때 리눅스 서버에서 WireGuard 인터페이스로 가는 경로가 있으면(또는 그 주소가 자기 자신이면) 내부 주소, 맥·윈도우와 그 밖에는 `https://a-api.amcg.kr/v1` 입니다.
- root 로 다른 사용자의 홈을 고치지 않습니다. 원격으로 적용할 때는 `sudo -u <사용자> -H qwen-setup` 으로 그 사용자로 실행합니다.

이 저장소에는 API 키가 없습니다. 키는 환경변수 `QWEN_CODE_API_KEY`·`OPENAI_API_KEY`, `~/.qwen/.env`, `~/.quetta/.env` 에서 읽어 접속이 되는 것을 고릅니다. 모두 거부되면 Quetta 관리형 시크릿(마스터로 승인된 기기만 읽을 수 있음)에서 받고, 그래도 없으면 입력을 받습니다. 통과한 키와 다른 값이 Windows 사용자 환경변수나 셸 시작 파일(`~/.zshrc` 등)의 `export` 에 남아 있으면 새 키로 바꿉니다. qwen 은 이미 설정된 환경변수를 `.env` 보다 먼저 쓰기 때문에, 그대로 두면 `.env` 를 고쳐도 401 이 납니다. 바꾼 뒤에는 새 터미널 창을 여세요.

## 시험

```sh
npm test
```
