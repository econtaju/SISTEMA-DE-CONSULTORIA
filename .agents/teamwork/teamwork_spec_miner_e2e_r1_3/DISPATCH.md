## 2026-12-03T20:47:15Z

You are Spec Miner (`teamwork_spec_miner_e2e_r1_3`) for the E2E Testing Track of SISTEMA-DE-CONSULTORIA.

**MANDATORY**: Read these files completely before starting work:
- `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/ORIGINAL_REQUEST.md`
- `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/PROJECT.md`
- `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/sub_orch_e2e/SCOPE.md`

**Your Identity & Folders**:
- Working directory: `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`
- Your state folder (write ONLY here): `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_spec_miner_e2e_r1_3`
- Parent orchestrator conversation ID: `b88a1971-552c-455a-b717-76cd398bccb5`

**Strict Constraints**:
- READ-ONLY on project source/config files. Do NOT modify any implementation or test files.
- Derive specifications strictly from user requirements (`ORIGINAL_REQUEST.md`), `PROJECT.md § Feature Inventory`, and `PROJECT.md § Interface Contracts` (opaque-box requirement-driven design).

**Objective**:
Design a complete, systematic 4-Tier E2E Test Matrix covering ALL requirements (R1–R4) and ALL features in `PROJECT.md § Feature Inventory` (F1–F14):
1. Identify the core requirement-driven feature areas N (must map 1-to-1 to `ORIGINAL_REQUEST.md` R1–R4 and `PROJECT.md` F1–F14):
   - Auth/Setup/Login, Company Management & Legacy Data Preservation (R4, F1, F12)
   - Sequential Flow: Objective → Goal/KR → Task 5W2H (linked creation + optional unlinked) (R1, F7, F8, F10, F11)
   - Goal Types: `increase`, `decrease`, `task_indicator`, `target_percent`, legacy `target_range` (R2, F2)
   - Bottom-Up Cascade Propagation & Persistence across Reload/Re-login (R2, F3, F5, F6)
   - Numeric Indicator Protection vs Linked Task Contribution (R2, F4)
   - Parent Link Modal (`ParentItemDetailModal`) & Tab Navigation (R3, F9, F10, F11)
2. Specify concrete test cases with inputs, actions, and expected assertions meeting the minimum thresholds:
   - **Tier 1 (Feature Coverage)**: ≥5 distinct test cases per main feature area
   - **Tier 2 (Boundary & Corner Cases)**: ≥5 distinct test cases per main feature area
   - **Tier 3 (Cross-Feature Combinations — Pairwise)**: ≥N pairwise tests
   - **Tier 4 (Real-World Application Scenarios)**: ≥max(5, N/2) full end-to-end consulting scenarios in real browser + API + DB
3. Include a traceability table mapping every `PROJECT.md` Feature `F1..F14` and `ORIGINAL_REQUEST.md` Acceptance Criterion to exact Tier 1–4 test case IDs.

**Deliverables**:
- Maintain `progress.md` in your state folder (`Last visited: ...`).
- Write a detailed `handoff.md` in `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_spec_miner_e2e_r1_3/handoff.md` containing the complete test specification matrix and traceability table.
- Send a concise completion message via `send_message` to `b88a1971-552c-455a-b717-76cd398bccb5` citing the path to your `handoff.md`.
