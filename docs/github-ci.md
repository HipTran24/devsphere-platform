# GitHub & CI

## Workspace projects

Open **GitHub** from the sidebar of a live workspace project. The PM can connect, synchronize, and disconnect repositories. The activity view links commits, pull requests, and CI checks to work items. Review and quality evidence use the current PR head SHA and the authenticated project API. Client-only members access the Client Portal.

Configure the canonical GitHub App with `GITHUB_APP_ENABLED`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PEM`, and `GITHUB_WEBHOOK_SECRET`. Register the signed webhook at `/api/v1/github/webhook`. Set `GITHUB_APP_REPOSITORY_GRANTS` to comma-separated entries in the form `project-uuid=installation-id:repository-id:owner/repository`. The grant binds both the connection and provider access to the project. Add grants for existing repositories before enabling real provider access or deploying to staging or production.

In **Connect repository**, select a granted repository and enter the default branch. Local fixtures can use repository and installation IDs. Use **Activity**, **Pull requests**, **CI runs**, and **Unlinked activity** to inspect the evidence. From an unmatched pull request's details, a PM can link a project work item, and a Developer can link work assigned to their account. Synchronization preserves a saved manual link. Existing unassigned CI and review evidence becomes visible on the linked work item when the repository, PR number and current head SHA match.

## Gantt profile for GitHub trials

The following steps use the isolated Spring `gantt` profile and its own project records and upstream authentication. GitHub installation discovery, workflow artifacts, GitHub review eligibility, and advanced gate settings described below are available in this profile.

## Connect a GitHub App

1. Install a GitHub App on the selected repository. Grant read access to Contents and Actions, Pull requests write to request a review, and Checks write to publish checks. Subscribe to **Push**, **Pull request**, **Pull request review**, **Workflow run** and **Workflow job** events.
2. Set the App webhook URL to the public HTTPS address of the Spring endpoint `/api/v1/integrations/github/webhook`. Configure the same webhook secret on GitHub and the server.
3. Configure the backend environment before starting it.

| Setting | Value |
| --- | --- |
| `DEVSPHERE_GITHUB_APP_ID` | GitHub App ID |
| `DEVSPHERE_GITHUB_PRIVATE_KEY_PATH` | File path to the App's RSA private key in PEM format |
| `DEVSPHERE_GITHUB_WEBHOOK_SECRET` | Shared secret for signing deliveries |
| `DEVSPHERE_GITHUB_REPOSITORY_GRANTS` | Comma-separated `project-slug=installationId:owner/repository` entries. Example `release=123456:acme/platform`. |
| `DEVSPHERE_GITHUB_APP_SLUG` | Optional App slug for the installation link shown to the PM. |
| `DEVSPHERE_GITHUB_SCHEDULED_SYNC` | Set to `true` for periodic reconciliation. The default is off. |
| `DEVSPHERE_GITHUB_AUTOMATION_BASE` | Set the only allowed PR target for check publication and review requests when testing on a shared repository. |
| `DEVSPHERE_GITHUB_AUTOMATION_WORK` | Limit automatic push reviews and workflow artifact capture to the trial work branch. |

4. Sign in as the PM. Open **GitHub → Find repositories**. Select the repository, select its active required workflow and click **Connect repository**. Open Backlog once to reconcile work item keys with the backend if the project has existing browser-local work items.
5. Push a branch or open a PR whose branch, title or description contains an existing project task key. **Activity** shows branch, commit and PR events. **Unlinked activity** shows why an item is unmatched and lets the PM link it. Search by task key, PR number or SHA, or filter by status. Each list shows 20 rows per page.

The assigned Developer submits from the Task and the PM approves, requests changes, or reopens it. A code handoff requires a merged linked PR and a successful required workflow on its head SHA. The backend records the repository, PR, SHA, run and attempt with each event. If a gate policy is active, the evidence must also pass the gate. Non-code handoffs use a deliverable link or description. Connected projects store and audit the checklist, evidence, and decisions in the backend. A PM can import saved browser checklist definitions by editing the checklist. Attach and verify evidence again after import.

## Recover missing activity

**Last webhook** shows the last accepted delivery for the connected repository. GitHub receives its ACK after delivery storage, and a worker indexes activity, stores reports, and refreshes checks. **Installation and activity history** shows App state, granted permissions, recent deliveries and sync outcomes. Use **Retry delivery** for a failed delivery or **Sync now** for a new background pull. The sync keeps an update cursor with overlap for recent PRs, and reads up to 300 recent PRs and workflow runs, 100 default-branch commits, and 100 reviews on each of the ten most recently updated PRs. Use App redelivery for events outside these limits.

Sync preserves manual Task links and applies the same timestamp and run-attempt rules as webhook delivery. A failed sync leaves previously received data available. This version connects one repository per project and associates each repository with one DevSphere project.

## Inspect PRs and CI runs

Open **Details** in Pull requests to see current and previous SHAs and observed workflow attempts. The `DevSphere CI` workflow publishes JUnit, JaCoCo, Checkstyle, SpotBugs, Semgrep and ESLint reports. For the selected workflow, the completion delivery triggers automatic summary capture by run, SHA and attempt. GitHub retains original downloads. The run view can also load available reports on demand.

## Human Review

Enable **Pull request review** in the GitHub App webhook subscriptions. The app checks reviewer permissions with read access to repository metadata and uses the existing Pull requests read permission for review events. Register the frontend callback URL `https://<frontend>/api/github/account/callback` in the App and configure these on Spring:

| Setting | Value |
| --- | --- |
| `DEVSPHERE_GITHUB_OAUTH_CLIENT_ID` | GitHub App Client ID |
| `DEVSPHERE_GITHUB_OAUTH_CLIENT_SECRET` | GitHub App Client secret |
| `DEVSPHERE_GITHUB_OAUTH_CALLBACK_URL` | Same frontend callback URL as the app registration. HTTP is supported for localhost or 127.0.0.1. |

In a backend-connected project, each Developer uses **GitHub → Link GitHub account** while signed in to DevSphere. OAuth verifies the GitHub account ID, using a single-use state bound to the DevSphere account and PKCE. DevSphere stores the account ID and login. It discards the user access token after verifying the account. Members complete reviews on GitHub, then open **Pull requests → Details → Human Review** or view the status for the latest linked PR in the Task’s GitHub tab.

On the current PR head, the latest applicable decision per reviewer counts when the account is linked to an active project Developer, differs from the PR author, and has GitHub Write access or higher. Prior SHAs, comments, dismissals and ineligible approvals remain visible with their reason. Use **Refresh reviews** to reload both the PR snapshot and review status. Review acceptance in this view does not trigger a merge or change the Task state. Use GitHub webhook redelivery for recent review events that were missed.

## AI Review and Quality Gate

- Set `DEVSPHERE_GITHUB_AI_KEY`, `DEVSPHERE_GITHUB_AI_MODEL` and a comma-separated `DEVSPHERE_GITHUB_AI_PROJECTS` allowlist on Spring. The PM enables push and PR reviews in the commit or PR details. Review inputs are limited source diff, linked Task title, DoD type, checklist descriptions and available CI summaries. The PM can add Requirement text and coding standards to the PR Review context. Changes to the SHA or review context invalidate the previous result. Findings match changed lines and appear as advisory annotations in a GitHub check. Workspace AI Connections and automatic Requirement linking remain separate from this project integration.
- In PR details the PM selects required Developer approvals, workflow job names, minimum line coverage and whether to require AI Review. Missing evidence leaves a pending condition. The PM can record why a blocker was resolved for the current SHA, then use **Publish check to GitHub** to write or refresh the result with the App's installation credentials.
- Scope the Ruleset to the agreed test **base** branch. Publish **DevSphere Quality Gate** once before selecting that check and its GitHub App as the required source. A blocked-merge test uses a trial work branch targeting the test base. A new commit requires a fresh gate result. Webhook processing and periodic gate refresh maintain the result, with **Publish check to GitHub** available for an explicit retry.

## Tests

- Run `mvnw.cmd -Dtest=GitHubHumanReviewApiTests,GitHubApiTests,GitHubArtifactSummaryTests,GanttApiTests test` with the project's configured JDK. The tests use isolated databases and signed fixture deliveries.
- Run `npm run test:e2e -- project-github.spec.js` from `frontend` for the PM and Developer browser flow. The browser fixture uses example repository and CI data.
- Run `npm run test:e2e -- github-human-review.spec.js` for two isolated Developer sessions and the old SHA to new SHA review flow.
