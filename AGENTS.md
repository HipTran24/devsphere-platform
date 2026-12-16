# DevSphere agent workflow

GPT‑6.2 Sol (`gpt-6.2-sol`) in Codex App plans, implements, verifies, and reviews work directly.
Run project checks from the checkout using the commands below. The Antigravity runner in
`scripts/ai/` is a legacy workflow.

Before implementation, define the requirements, file scope, exclusions, acceptance criteria,
and required tests. Preserve existing workspace changes. Review the actual diff and check
results before calling work complete. Distinguish existing failures from regressions.

Required checks: JDK 27 `./mvnw verify`, frontend `npm test`, `npm run lint`,
`npm run build`, `npm run test:e2e`. Missing Docker, browser, dependency, authentication, skipped required tests,
or denied actions are blockers, never successful checks. Inspect logs for skipped
tests even when a tool returns exit 0. E2E currently uses mock authentication;
it does not establish a working real backend authentication integration.

Use the local JDK 27 and Maven cache when available. Resolve blockers before committing,
and commit only when authorized. Keep credentials and `.env` contents out of prompts,
logs, and commits. Respect nested AGENTS.md guidance for affected files.

## Frontend requirements: logo and display language

- **DevSphere logo:** Use the approved mark with an open orbit, a Git branch, and a cyan release milestone. Reuse one local asset across the sign-in and registration screens, Workspace and Project navigation, Account settings, and the browser tab. Keep the mark legible at favicon size and in both themes. Give links an accessible name and treat the mark as decorative when adjacent text already names DevSphere.
- **Display language:** Add a Language setting under Account settings with `English` and `Tiếng Việt`. Default to English until the user chooses a language and keep that choice across navigation and reloads. Apply the selected locale to navigation, form labels, action buttons, status labels, interface messages, and date and number formats. Update the document language for assistive technology. Preserve user-entered content, project keys, task IDs, and API values as stored.
- **Acceptance:** Verify that the same logo appears on the specified surfaces, that both themes render it clearly, and that switching languages updates the interface and survives a reload. Run the required checks above before review.
