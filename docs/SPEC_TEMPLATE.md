# 작업 스펙: <작업 이름>

Medium/Large 작업은 코딩 전에 이 양식을 채워 사용자 승인을 받습니다 (HITL Gate 1). 10~25줄이면 충분합니다.

## 목표
- <한 문장으로 해결할 문제>

## 완료 기준 (Acceptance Criteria)
1. <관찰 가능한 결과>
2. <검증 명령: `node scripts/verify-all.mjs --full` 통과>

## 아키텍처 불변식 (Invariants)
- <이번 변경에서도 깨지면 안 되는 규칙, `AGENTS.md` 참조>

## 하지 않을 것 (Non-Goals)
- <이번 범위에서 의도적으로 제외하는 것>

## 대상 파일
- `<path/to/file>`: <변경 내용>

## 위험과 되돌리기 (Risk & Rollback)
- 위험: <가능한 부작용>
- 되돌리기: <예: 해당 커밋 revert, 설정 원복 경로>

## 승인
- 상태: 대기 / 승인 / 수정 요청
