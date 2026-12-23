# Project management: AI Field Service Log (Kai manages, Codex builds)

Delegated by Shiyuan 20 Dec 2026. Kai is project manager; Codex (gpt-6.1-sol via Jarvis, isolated folder ~/workspace/codex-jarvis/work/) is the builder tool. Reviews must be verified by really running the app: headless Chrome, actual clicks/data entry, screenshots. No bluff results. Review findings are fed back to Codex each iteration.

## Codex built-ins to use (v0.179.0, verified from --help + web best practices)
- `codex exec` non-interactive; `--sandbox read-only|workspace-write`; `--ephemeral`; `-C` workdir; `-m` model.
- `-i/--image <FILE>...` attach screenshots to the prompt: send Codex the actual screenshot evidence, not just descriptions.
- `--json` JSONL events; `-o/--output-last-message <FILE>` clean final message; `--output-schema <FILE>` structured final response (use for reviews/reports).
- `codex review` built-in non-interactive code review subcommand.
- `codex exec resume --last` continue a session instead of re-sending full context (token saving); `--fork` branch a session.
- `AGENTS.md` in project folder: durable rules loaded every run (spec principles, verification bar, file scope). Keep under ~800 tokens.
- Profiles: `$CODEX_HOME/<name>.config.toml` layered with `-p`; config.toml for model/reasoning/sandbox defaults.
- `model_reasoning_effort`: raise for hard iterations (currently none = shallow, minified first pass); lower for simple fixes. Trade tokens vs quality deliberately.
- Subagents (`--subagents` / features.multi_agent): parallel isolated subtasks inside Codex; use for review-vs-build separation.
- MCP servers via `codex mcp`: only if a real external system is needed; each server costs context tokens.
- Skills (SKILL.md): package repeated workflows (e.g. extraction test harness) for progressive disclosure.
- Prompt structure every task: Goal / Context (files, evidence) / Constraints / Done-when (tests + real-run criteria).

## Manager workflow per iteration
1. Write task file with Goal/Context/Constraints/Done-when + evidence (screenshots via -i when visual).
2. Run Codex workspace-write in isolated folder only; capture output + tokens.
3. Independently verify: headless Chrome real run (~/workspace/review-tools/real-run.js), clicks, data entry, screenshots, PDF artifact, console errors.
4. Independent review agent for code/design/project review when milestone reached.
5. Feed verified defects back to Codex next iteration; never claim fixed until re-run passes.
6. Report to Shiyuan with screenshots, pass/fail per item, token cost, next step options.

## State
- Iterations 1-2: prototype built. Reviews: Codex self-review + isolated agent review agreed P0 list.
- Iteration 3: P0 fixes; real-run 12/12 checks, PDF ok, IndexedDB persists; multi-part extraction still failing; screenshot defects listed.
- Iteration 4: fixing 9 screenshot/real-run defects (running 20 Dec 11:03 SGT).
- Token spend so far approx: test 6.4k + iter1 18.4k + iter2 60.6k + review 12.5k + iter3 69.8k.
