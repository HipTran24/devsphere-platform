export const reportsSampleDate = "2026-12-16";

export function createReportsSample(projectKey) {
    const timezone = "Asia/Ho_Chi_Minh";
    const activeSprint = "Sprint 4 · Release readiness";
    const completedSprint = "Sprint 3 · Core delivery";
    const stamp = (day) => `2026-12-${String(day).padStart(2, "0")}T08:00:00Z`;
    const calendarDay = (day) => Date.parse(stamp(day).slice(0, 10)) / 86_400_000;

    const approvalGroups = [
        [14, ["Connect staging service", "Review release scope"], []],
        [15, ["Build invitation card", "Add activity log"], ["Fix resend action"]],
        [16, ["Prepare access checks", "Document onboarding"], ["Fix invitation expiry"]],
        [17, ["Publish release notes", "Review portal copy", "Verify migration"], ["Fix stale report state"]],
        [18, ["Complete test checklist"], []],
        [19, ["Run smoke tests"], []],
        [20, ["Prepare sign-off pack"], ["Fix empty Forecast label"]],
    ];

    const items = approvalGroups.flatMap(([day, tasks, bugs]) => [
        ...tasks.map((title) => ({ title, type: "Task" })),
        ...bugs.map((title) => ({ title, type: "Bug" })),
    ].map((item) => ({ ...item, day }))).map((item, index) => ({
        ...item, id: `accepted-${index + 1}`, sequence: index + 1, status: "Done",
        sprint: item.day < 16 ? completedSprint : activeSprint,
        reviewHistory: [{ action: "approve", at: stamp(item.day), actor: "Demo PM" }],
    }));

    items.push(
        { id: "rehearsal", sequence: 17, type: "Task", title: "Run production rehearsal",
            status: "In progress", sprint: activeSprint, dueDate: "2026-12-12", blockedReason: "Waiting for staging access" },
        { id: "handoff", sequence: 18, type: "Task", title: "Share handoff package",
            status: "To do", sprint: activeSprint, dueDate: "2026-12-13" },
        { id: "release", sequence: 19, type: "Task", title: "Publish rollout checklist", status: "To do", sprint: activeSprint },
    );

    const closedSprint = {
        id: "sprint-3", name: completedSprint, status: "COMPLETED", start: "2026-12-07T09:00",
        end: `${reportsSampleDate}T08:30`, completedAt: `${reportsSampleDate}T01:30:00Z`,
        summary: { done: items.slice(0, 5).map(({ id }) => ({ id })),
            unfinished: [{ id: "rehearsal" }], points: 18, committedPoints: 21 },
    };
    const sprints = [
        closedSprint,
        { id: "sprint-4", name: activeSprint, status: "ACTIVE", start: "2026-12-16T09:00", end: "2026-12-22T17:00" },
    ];

    const scheduled = items.filter(({ id }) => ["accepted-3", "accepted-8", "rehearsal", "handoff", "release"].includes(id));
    const versions = [21, 22, 22, null, 24, 25].map((finish, index) => {
        const number = index + 1;
        const offset = [0, 1, 1, 2, 3, 4][index];
        return {
            number, savedAt: stamp(11 + index),
            forecast: finish && { plannedFinish: "2026-12-21", forecastFinish: `2026-12-${finish}`, partial: number === 5 },
            entries: scheduled.map((item, row) => ({
                id: item.id, key: `${projectKey}-${item.sequence}`, title: item.title,
                start: calendarDay(13 + row + (row === 4 ? 0 : offset)),
                end: calendarDay(17 + row + (row === 4 ? 0 : offset)),
            })),
            workItemChanges: number === 3 ? [
                { id: "accepted-3", taskKey: `${projectKey}-3`, action: "ASSIGNMENT", oldAssignee: "Linh", newAssignee: "Minh" },
            ] : number === 5 ? [
                { id: "rehearsal", taskKey: `${projectKey}-17`, action: "ASSIGNMENT", oldAssignee: "An", newAssignee: "Linh" },
            ] : [],
        };
    });

    const committedDeadline = "2026-12-24";
    const approved = items.filter(({ day }) => day).map(({ id, sequence, title, type, reviewHistory }) =>
        ({ id, key: `${projectKey}-${sequence}`, title, type, at: reviewHistory[0].at }));
    const schedule = {
        committedDeadline, baseline: "2026-12-21", baselineVersion: 1, forecast: null, partial: false,
        history: versions.map(({ number, savedAt, forecast }) =>
            ({ number, savedAt, date: forecast?.forecastFinish ?? null, partial: Boolean(forecast?.partial) })),
    };

    function report(id, type, start, end, label, entries, text) {
        const period = { type, start: calendarDay(start), end: calendarDay(end), date: "2026-12-16", label,
            sprintId: type === "sprint" ? "sprint-4" : "", sprintName: type === "sprint" ? activeSprint : "" };
        const sprintResults = type === "sprint" ? [] : [{
            id: closedSprint.id, name: closedSprint.name, points: closedSprint.summary.points,
            committed: closedSprint.summary.committedPoints, carried: closedSprint.summary.unfinished.length,
        }];
        return {
            id, revision: `sample-${id}`, savedAt: stamp(16), period,
            facts: { period, approved: entries, sprints: sprintResults, alerts: [], asOf: stamp(16), schedule }, text,
        };
    }

    const drafts = [
        report("weekly-overview", "weekly", 14, 20, "14 Dec 2026 – 20 Dec 2026", approved, {
            summary: "PM accepted 16 work items this week, including 4 bug fixes. The latest saved Forecast is 25 December.",
            risks: "Production rehearsal is blocked by staging access. Forecast v4 has no saved date.",
            followUp: "Confirm staging access and review the v2–v6 date changes before release sign-off.",
        }),
        report("sprint-handoff", "sprint", 16, 22, `${activeSprint} · 16 Dec 2026 – 22 Dec 2026`, approved.slice(5), {
            summary: "11 items were accepted in Sprint 4. The rollout checklist is ready for the release review.",
            risks: "The latest saved Forecast is one day after the committed deadline.",
            followUp: "Recheck the handoff path with Linh and Minh.",
        }),
        report("daily-approval", "daily", 16, 16, "16 Dec 2026", approved.slice(5, 8), {
            summary: "PM accepted two tasks and one bug fix today.",
            risks: "Staging access is still pending.",
            followUp: "Confirm the next rehearsal window.",
        }),
    ];

    return { timezone, committedDeadline, items, sprints, versions, drafts };
}
