# 회고 대기실 (REFLECTION)

Scribe가 작업 후 교훈을 후보로 적는 곳입니다. 사람이 상태를 정하기 전에는 전역 규칙(`agent-harness/memory/`, `agent-harness/control-plane.toml`)이나 `AGENTS.md`를 고치지 않습니다.
Level 1 자율 결정(Ruling)은 이 문서가 아니라 `.agents/decisions.tsv`에 1행씩 남깁니다. 같은 Ruling이 반복될 때만 여기에 원칙 후보로 올립니다.

## 상태 값
| 상태 | 의미 |
| --- | --- |
| `후보` | Scribe가 제안함. 사람 검토 전 |
| `승인-메모리` | `agent-harness/memory/*.md` Principle Index 또는 `AGENTS.md`에 1줄로 반영 |
| `승인-2층승격` | 문장 대신 Tier 2 검사(린터, 훅, `scripts/verify-all.mjs`)나 Tier 1 테스트로 강제 |
| `기각` | 반영하지 않음 (사유 기록) |

## 5축 중복 확인
새 후보를 적기 전에 기존 원칙과 아래 5축을 비교합니다. 하나라도 겹치면 새 행 대신 기존 원칙을 고치는 안을 냅니다.

| 축 | 확인 질문 |
| --- | --- |
| 트리거 | 같은 상황에서 이미 발동하는 원칙이 있는가 |
| 행동 | 같은 행동을 요구하는 원칙이 있는가 |
| 범위 | 전역인가, 이 프로젝트 고유인가 |
| 강제 층위 | 이미 훅, 린터, 테스트가 막고 있는가 |
| 근거 | 같은 사건(커밋, 감사 로그)을 근거로 쓴 기록이 있는가 |

## 상향 승격 단계 점검
위 단계로 막을 수 있으면 아래 단계에 문장을 늘리지 않습니다.

| 순서 | 수단 | 검토 결과 |
| --- | --- | --- |
| 1 | Architecture (타입, 모듈 경계, 아키텍처 테스트) | 가능 / 불가 사유 |
| 2 | Lint/Hook/Test (린터, `.agents/hooks/`, `verify-all.mjs` 게이트) | 가능 / 불가 사유 |
| 3 | Rule (`AGENTS.md`, `.agents/rules/*.md`, `control-plane.toml`) | 가능 / 불가 사유 |
| 4 | Memory (`memory/*.md` Principle Index 1행) | 마지막 수단 |

## 기록 양식
| 날짜 | 상태 | 반복 횟수 | 교훈 | when_applies | exceptions | retire_when | 근거 | 제안 위치(승격 단계) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| YYYY-MM-DD | `후보` | 1 | <한 줄 교훈> | <적용 조건> | <예외> | <폐기 조건> | <커밋, 파일, 감사 로그> | <대상 파일 또는 검사 (1~4)> |

## 기록
| 날짜 | 상태 | 반복 횟수 | 교훈 | when_applies | exceptions | retire_when | 근거 | 제안 위치(승격 단계) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
