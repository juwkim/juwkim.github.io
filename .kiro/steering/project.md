---
inclusion: always
---

# juwkim.github.io (Kiro steering bridge)

이 파일은 연결용입니다. 프로젝트 규칙의 정본은 저장소 루트 `AGENTS.md`입니다.

- 작업 전에 `AGENTS.md`를 읽고 Architecture Invariants와 Work Flow를 따릅니다.
- 검증은 항상 `node scripts/verify-all.mjs --full`로 실행하고 출력을 보고에 첨부합니다.
- 경로별 규칙은 `.agents/rules/*.md`에 있습니다.
- 전역 규칙과 역할 정의: `~/.kiro/steering/global-orchestrator.md` (로컬 `agent-harness` 원본에서 컴파일).
