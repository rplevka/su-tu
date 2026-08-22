# Agent Operating Instructions

Use these rules for every task in this repository:

1. Search before shelling out
   - Use `glob` / `rg` first to locate files and symbols.
   - Use `bash` only after you know what to run.

2. Parallelize independent reads
   - Batch unrelated `view`/search operations in parallel where possible.

3. Avoid polling loops for background work
   - If a background agent is running, continue with independent local work before checking results.

4. Standard CI triage flow
   - For CI/build/test failures, first list workflow runs, then fetch failing job logs, then summarize root cause and fix plan.

5. Keep quality gates in place
   - Before finalizing changes, run existing tests/lint/build that apply.
   - Run code review and security checks required by the task environment.

6. Keep changes minimal and focused
   - Prefer small, surgical edits.
   - Do not modify unrelated code.

7. Architecture Decisions
   - Check [docs/decisions/](file:///home/roman/playground/su-tu/docs/decisions/README.md) before making schema or design changes.

