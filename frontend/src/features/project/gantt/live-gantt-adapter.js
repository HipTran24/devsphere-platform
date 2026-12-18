import { apiFetch } from "../../../lib/api-client.js";
import {
    mapLiveBacklogState,
    normalizeLiveMembers,
    resolveLiveCurrentUser,
    toBackendPriority,
} from "../backlog/live-backlog-adapter.js";
import { usesTaskReview } from "../backlog/task-review.js";
import { scheduleEntries } from "./gantt-history.js";
import { dateDay, scheduleDates } from "./gantt-schedule.js";

function maxIsoDate(dates) {
    let best = null;
    for (const value of dates) {
        if (!value || !Number.isFinite(dateDay(value))) continue;
        if (!best || value > best) best = value;
    }
    return best;
}

function buildProposalImpact(items, milestones, changes, keyFor) {
    const tasks = items.filter(usesTaskReview);
    const changeById = new Map((changes ?? []).map((change) => [change.taskId, change]));

    const currentEnds = [];
    const proposedEnds = [];
    let currentPartial = false;
    let proposedPartial = false;

    for (const task of tasks) {
        if (task.status === "Done") continue;
        if (task.plannedEnd && Number.isFinite(dateDay(task.plannedEnd))) currentEnds.push(task.plannedEnd);
        else currentPartial = true;

        const nextEnd = changeById.get(task.id)?.plannedEnd ?? task.plannedEnd;
        if (nextEnd && Number.isFinite(dateDay(nextEnd))) proposedEnds.push(nextEnd);
        else proposedPartial = true;
    }

    const impactedMilestones = (milestones ?? []).flatMap((milestone) => {
        const linked = tasks.filter((task) => task.milestoneId === milestone.id && task.status !== "Done");
        if (!linked.length) return [];
        const touched = linked.some((task) => changeById.has(task.id));
        if (!touched) return [];
        const curFinish = maxIsoDate(linked.map((task) => task.plannedEnd)) ?? milestone.forecastDate ?? null;
        const propFinish = maxIsoDate(linked.map((task) => changeById.get(task.id)?.plannedEnd ?? task.plannedEnd)) ?? milestone.forecastDate ?? null;
        const curMiss = linked.some((task) => !task.plannedEnd);
        const propMiss = linked.some((task) => !(changeById.get(task.id)?.plannedEnd ?? task.plannedEnd));
        return [{
            code: milestone.code,
            name: milestone.name,
            dueDate: milestone.dueDate || null,
            current: { finish: curFinish, partial: curMiss },
            proposed: { finish: propFinish, partial: propMiss },
        }];
    });

    const rows = (changes ?? []).map((change) => {
        const task = tasks.find((entry) => entry.id === change.taskId);
        return {
            taskId: change.taskId,
            key: task ? keyFor(task) : change.taskId,
            title: task?.title ?? "",
            currentStart: task?.plannedStart ?? null,
            currentEnd: task?.plannedEnd ?? null,
            plannedStart: change.plannedStart,
            plannedEnd: change.plannedEnd,
        };
    });

    return {
        rows,
        impact: {
            current: { finish: maxIsoDate(currentEnds), partial: currentPartial },
            proposed: { finish: maxIsoDate(proposedEnds), partial: proposedPartial },
            milestones: impactedMilestones,
        },
    };
}

function nextMilestoneCode(milestones = []) {
    const existing = new Set(milestones.map((entry) => String(entry.code ?? "").toUpperCase()));
    let number = milestones.reduce((max, entry) => {
        const match = /^MS-(\d+)$/i.exec(String(entry.code ?? ""));
        return match ? Math.max(max, Number(match[1])) : max;
    }, 0) + 1;
    let candidate = `MS-${String(number).padStart(2, "0")}`;
    while (existing.has(candidate)) {
        number += 1;
        candidate = `MS-${String(number).padStart(2, "0")}`;
    }
    return candidate;
}

export function normalizeLiveGanttProject(project, projectId, slug) {
    return {
        id: project?.id ?? projectId,
        name: project?.name ?? "Project",
        projectKey: project?.projectKey || (slug ? String(slug).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) : "PRJ") || "PRJ",
        committedDeadline: project?.targetEndDate ?? project?.committedDeadline ?? "",
        ...project,
    };
}

export function createLiveGanttApi(workspaceId, projectId) {
    const scope = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
    const localDateOverrides = new Map();
    const localFreezeOverrides = new Map();
    const localMilestoneByTaskId = new Map();
    let localBaselineVersion = null;
    let savedDraft = null;
    let liveRevisionCounter = 1;

    async function readOptional(subpath, fallback, signal) {
        try {
            return await apiFetch(`${scope}${subpath}`, { signal, cache: "no-store" });
        } catch (error) {
            if (error?.status === 404 || error?.status === 403) return fallback;
            throw error;
        }
    }

    async function loadState({ members = [], projectKey = "PRJ", signal } = {}) {
        const [workItems, sprints, dependencies, schedule, rawMilestones, graph] = await Promise.all([
            apiFetch(`${scope}/work-items`, { signal, cache: "no-store" }),
            apiFetch(`${scope}/sprints`, { signal, cache: "no-store" }),
            readOptional("/dependencies", [], signal),
            readOptional("/schedule", null, signal),
            readOptional("/milestones", [], signal),
            readOptional("/control-tower/graph", null, signal),
        ]);

        const baseState = mapLiveBacklogState({
            workItems: Array.isArray(workItems) ? workItems : [],
            sprints: Array.isArray(sprints) ? sprints : [],
            dependencies: Array.isArray(dependencies) ? dependencies : [],
            members,
        });

        const scheduleEntryById = new Map(
            (schedule?.entries ?? []).map((entry) => [entry.workItemId, entry]),
        );

        const items = baseState.items.map((item) => {
            const entry = scheduleEntryById.get(item.id);
            const override = localDateOverrides.get(item.id);
            let plannedStart;
            let plannedEnd;

            if (override && (!item.dueDate || item.dueDate === override.plannedEnd)) {
                plannedStart = override.plannedStart;
                plannedEnd = override.plannedEnd;
            } else if (entry?.startAt && entry?.finishAt) {
                const startStr = String(entry.startAt).slice(0, 10);
                const endStr = String(entry.finishAt).slice(0, 10);
                if (Number.isFinite(dateDay(startStr)) && Number.isFinite(dateDay(endStr))) {
                    plannedStart = startStr;
                    plannedEnd = endStr >= startStr ? endStr : startStr;
                }
            }

            if (!plannedStart && item.dueDate && Number.isFinite(dateDay(item.dueDate))) {
                const endDay = dateDay(item.dueDate);
                const durationDays = Math.max(1, Math.ceil((Number(item.estimate) || 8) / 8));
                const rawStart = item.startedAt ? dateDay(String(item.startedAt).slice(0, 10)) : NaN;
                const startDay = Number.isFinite(rawStart) && rawStart <= endDay
                    ? rawStart
                    : endDay - durationDays + 1;
                const computed = scheduleDates({ start: startDay, end: endDay });
                plannedStart = computed.plannedStart;
                plannedEnd = computed.plannedEnd;
            }

            const scheduleFrozen = localFreezeOverrides.has(item.id)
                ? localFreezeOverrides.get(item.id)
                : Boolean(entry?.frozen);
            const milestoneId = localMilestoneByTaskId.has(item.id)
                ? localMilestoneByTaskId.get(item.id)
                : (item.milestoneId ?? undefined);

            return {
                ...item,
                key: item.itemKey || `${projectKey}-${item.sequence}`,
                ...(plannedStart && plannedEnd ? { plannedStart, plannedEnd } : {}),
                scheduleFrozen,
                ...(milestoneId ? { milestoneId } : {}),
            };
        });

        const milestones = (Array.isArray(rawMilestones) ? rawMilestones : []).map((raw) => {
            const linkedTasks = items.filter((item) => item.milestoneId === raw.id && usesTaskReview(item));
            const linkedFinish = maxIsoDate(linkedTasks.map((task) => task.plannedEnd));
            const forecastIncomplete = linkedTasks.some((task) => !task.plannedEnd);
            return {
                id: raw.id,
                code: raw.code,
                name: raw.name,
                description: raw.description ?? "",
                dueDate: raw.dueDate ? String(raw.dueDate).slice(0, 10) : "",
                forecastDate: raw.forecastDate ? String(raw.forecastDate).slice(0, 10) : (linkedFinish ?? null),
                forecastIncomplete,
                status: raw.status ?? "PLANNED",
                acceptanceStatus: raw.acceptanceStatus ?? "NOT_SUBMITTED",
                publishedToClient: Boolean(raw.publishedToClient),
                acceptedBy: raw.acceptedBy ?? null,
                acceptedAt: raw.acceptedAt ?? null,
                version: raw.version ?? 0,
            };
        });

        const versionNumber = schedule?.scheduleVersion?.number ?? 1;
        const keyFor = (item) => item.itemKey || item.key || `${projectKey}-${item.sequence}`;
        const entries = scheduleEntries(items, keyFor);
        const scheduleHistory = {
            baselineVersion: localBaselineVersion,
            versions: [{
                number: versionNumber,
                savedAt: new Date().toISOString(),
                actor: schedule?.scheduleVersion ? "Active schedule" : "Live workspace",
                entries,
            }],
        };

        let criticalPathResult = null;
        if (graph && Array.isArray(graph.nodes)) {
            const analysisItems = {};
            const edges = Array.isArray(graph.edges) ? graph.edges : [];
            for (const node of graph.nodes) {
                const criticalSuccessors = edges
                    .filter((edge) => edge.predecessorId === node.workItemId && edge.critical)
                    .map((edge) => edge.successorId);
                analysisItems[node.workItemId] = {
                    critical: Boolean(node.critical),
                    days: Math.max(0, Math.round((Number(node.totalSlackMinutes) || 0) / 480)),
                    criticalSuccessors,
                };
            }
            const finish = maxIsoDate(items.filter(usesTaskReview).map((task) => task.plannedEnd));
            criticalPathResult = {
                analysis: {
                    finish,
                    items: analysisItems,
                    excluded: [],
                },
                version: versionNumber,
            };
        }

        const openTasks = items.filter((item) => usesTaskReview(item) && item.status !== "Done");
        const forecast = {
            finish: maxIsoDate(openTasks.map((item) => item.plannedEnd)),
            partial: openTasks.some((item) => !item.plannedEnd),
        };

        return {
            backlog: {
                items,
                sprints: baseState.sprints,
                deletedItems: baseState.deletedItems,
                milestones,
                scheduleHistory,
            },
            scheduleVersionNumber: versionNumber,
            timeZone: schedule?.timeZone ?? null,
            criticalPathResult,
            forecast,
            revision: liveRevisionCounter,
        };
    }

    async function updateTaskDates(item, dates) {
        const updated = await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}`, {
            method: "PATCH",
            body: {
                title: item.title,
                description: item.description || null,
                priority: toBackendPriority(item.priority),
                estimateMinutes: item.estimateMinutes != null
                    ? item.estimateMinutes
                    : (item.estimate != null ? Math.round(Number(item.estimate) * 60) : null),
                clearEstimateMinutes: false,
                dueAt: `${dates.plannedEnd}T17:00:00Z`,
                clearDueAt: false,
                expectedVersion: item._version ?? 0,
            },
        });
        localDateOverrides.set(item.id, {
            plannedStart: dates.plannedStart,
            plannedEnd: dates.plannedEnd,
        });
        liveRevisionCounter += 1;
        return updated;
    }

    function toggleFreeze(itemId, frozen) {
        localFreezeOverrides.set(itemId, Boolean(frozen));
        liveRevisionCounter += 1;
    }

    function setBaseline(versionNumber) {
        if (localBaselineVersion != null) {
            return "A baseline has already been set.";
        }
        localBaselineVersion = versionNumber;
        return "";
    }

    async function saveMilestone(original, values, currentMilestones = []) {
        const title = String(values.name ?? "").trim();
        const dueDate = values.dueDate;
        const description = String(values.description ?? "").trim();
        if (!title || title.length > 160 || !Number.isFinite(dateDay(dueDate))) {
            return { error: "Enter a name and a valid due date." };
        }
        let saved;
        if (original?.milestone?.id) {
            saved = await apiFetch(`${scope}/milestones/${encodeURIComponent(original.milestone.id)}`, {
                method: "PATCH",
                body: {
                    name: title,
                    description,
                    dueDate,
                    expectedVersion: original.milestone.version ?? 0,
                },
            });
        } else {
            const code = nextMilestoneCode(currentMilestones);
            saved = await apiFetch(`${scope}/milestones`, {
                method: "POST",
                body: {
                    code,
                    name: title,
                    description,
                    dueDate,
                },
            });
        }

        const selectedIds = new Set(values.taskIds ?? []);
        for (const [taskId, milestoneId] of [...localMilestoneByTaskId.entries()]) {
            if (milestoneId === saved.id && !selectedIds.has(taskId)) {
                localMilestoneByTaskId.delete(taskId);
            }
        }
        for (const taskId of selectedIds) {
            localMilestoneByTaskId.set(taskId, saved.id);
        }
        liveRevisionCounter += 1;
        return { milestone: saved };
    }

    async function publishMilestone(milestone) {
        const published = await apiFetch(`${scope}/milestones/${encodeURIComponent(milestone.id)}/publish`, {
            method: "PATCH",
            body: {
                publishedToClient: true,
                expectedVersion: milestone.version ?? 0,
            },
        });
        liveRevisionCounter += 1;
        return published;
    }

    async function handleProposalRequest(action, payload, { items = [], milestones = [], keyFor, versionNumber = 1, onApplied } = {}) {
        if (!action) {
            return {
                revision: liveRevisionCounter,
                draft: savedDraft,
            };
        }
        if (action === "discard-proposal") {
            savedDraft = null;
            return {
                revision: liveRevisionCounter,
                draft: null,
            };
        }
        if (action === "preview-proposal" || action === "save-proposal") {
            const { rows, impact } = buildProposalImpact(items, milestones, payload?.changes ?? [], keyFor);
            const draft = {
                token: savedDraft?.token ?? `live-draft-${Date.now()}`,
                baseRevision: liveRevisionCounter,
                baseVersion: versionNumber,
                rows,
                impact,
            };
            if (action === "save-proposal") {
                savedDraft = draft;
            }
            return {
                revision: liveRevisionCounter,
                draft,
            };
        }
        if (action === "apply-proposal") {
            if (!savedDraft) return { error: "Save a draft before applying." };
            const byId = new Map(items.map((item) => [item.id, item]));
            for (const row of savedDraft.rows) {
                const item = byId.get(row.taskId);
                if (!item) continue;
                if (row.plannedStart === item.plannedStart && row.plannedEnd === item.plannedEnd) continue;
                await updateTaskDates(item, {
                    plannedStart: row.plannedStart,
                    plannedEnd: row.plannedEnd,
                });
            }
            savedDraft = null;
            await onApplied?.();
            return {
                revision: liveRevisionCounter,
                version: versionNumber,
                draft: null,
            };
        }
        return { error: "Unsupported schedule proposal action." };
    }

    return {
        scope,
        loadState,
        updateTaskDates,
        toggleFreeze,
        setBaseline,
        saveMilestone,
        publishMilestone,
        handleProposalRequest,
    };
}

export { normalizeLiveMembers, resolveLiveCurrentUser };
