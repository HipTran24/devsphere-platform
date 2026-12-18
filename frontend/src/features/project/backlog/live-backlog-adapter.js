import { apiFetch } from "../../../lib/api-client.js";

const BACKEND_TO_UI_TYPE = {
    EPIC: "Epic",
    USER_STORY: "Story",
    TASK: "Task",
    SUBTASK: "Subtask",
    BUG: "Bug",
};

const UI_TO_BACKEND_TYPE = {
    Epic: "EPIC",
    Story: "USER_STORY",
    Task: "TASK",
    Subtask: "SUBTASK",
    Bug: "BUG",
};

const BACKEND_TO_UI_STATUS = {
    TO_DO: "To do",
    IN_PROGRESS: "In progress",
    IN_REVIEW: "In review",
    DONE: "Done",
};

const UI_TO_BACKEND_STATUS = {
    "To do": "TO_DO",
    "In progress": "IN_PROGRESS",
    "In review": "IN_REVIEW",
    Done: "DONE",
};

const BACKEND_TO_UI_PRIORITY = {
    LOW: "Low",
    MEDIUM: "Medium",
    HIGH: "High",
    CRITICAL: "Critical",
};

const UI_TO_BACKEND_PRIORITY = {
    Low: "LOW",
    Medium: "MEDIUM",
    High: "HIGH",
    Critical: "CRITICAL",
};

export function toUiWorkType(backendType) {
    return BACKEND_TO_UI_TYPE[backendType] ?? "Task";
}

export function toBackendWorkType(uiType) {
    return UI_TO_BACKEND_TYPE[uiType] ?? "TASK";
}

export function toUiWorkStatus(backendStatus) {
    return BACKEND_TO_UI_STATUS[backendStatus] ?? "To do";
}

export function toBackendWorkStatus(uiStatus) {
    return UI_TO_BACKEND_STATUS[uiStatus] ?? "TO_DO";
}

export function toUiPriority(backendPriority) {
    if (!backendPriority) return "";
    return BACKEND_TO_UI_PRIORITY[backendPriority] ?? "Medium";
}

export function toBackendPriority(uiPriority) {
    if (!uiPriority) return "MEDIUM";
    return UI_TO_BACKEND_PRIORITY[uiPriority] ?? "MEDIUM";
}

export function normalizeLiveMembers(members = []) {
    return members.map((member) => {
        const id = member.userId ?? member.id;
        const memberRoles = Array.isArray(member.roles) ? member.roles : [];
        const projectRole = member.projectRole ?? (
            memberRoles.includes("DEVELOPER") ? "Developer"
                : memberRoles.includes("PM") ? "PM"
                    : "Viewer"
        );
        return {
            ...member,
            id,
            userId: id,
            status: member.status ?? "ACTIVE",
            displayName: member.displayName || member.name || member.email || "Member",
            email: member.email || (id ? `${id}@devsphere.local` : ""),
            projectRole,
        };
    });
}

export function resolveLiveCurrentUser(currentUser, userId, normalizedMembers = []) {
    const matched = userId ? normalizedMembers.find((member) => member.id === userId) : null;
    const id = currentUser?.id ?? currentUser?.userId ?? userId ?? matched?.id ?? "live-user";
    return {
        ...currentUser,
        id,
        userId: id,
        displayName: currentUser?.displayName || matched?.displayName || "Project Member",
        email: currentUser?.email || matched?.email || `${id}@devsphere.local`,
    };
}

export function parseItemSequence(itemKey, fallbackIndex = 1) {
    const match = /(\d+)$/.exec(String(itemKey ?? ""));
    return match ? Number(match[1]) : fallbackIndex;
}

export function mapLiveCriteria(criteria = [], memberNames = new Map(), localEvidenceById = new Map()) {
    return criteria.map((criterion) => {
        const kind = criterion.evidenceKind || "MANUAL";
        const decision = criterion.status === "VERIFIED"
            ? "Verified"
            : criterion.status === "NOT_MET"
                ? "Not met"
                : null;
        const customEvidence = localEvidenceById.get(criterion.id) ?? [];
        const syntheticEvidence = {
            id: `${criterion.id}-ready`,
            kind,
            value: kind === "MANUAL" ? "Ready for manual verification" : `${kind} verification check`,
            actor: "DevSphere",
            at: criterion.updatedAt || criterion.createdAt || new Date().toISOString(),
        };
        return {
            id: criterion.id,
            description: criterion.description ?? "",
            kind,
            decision,
            evidence: customEvidence.length > 0 ? customEvidence : [syntheticEvidence],
            reviewedBy: criterion.verifiedBy ? (memberNames.get(criterion.verifiedBy) || "Reviewer") : null,
            reviewedAt: criterion.verifiedAt || null,
            _raw: criterion,
        };
    });
}

export function mapLiveBacklogState({
    workItems = [],
    sprints = [],
    dependencies = [],
    members = [],
    criteriaByItemId = new Map(),
    gatesByItemId = new Map(),
    commentsByItemId = new Map(),
    localEvidenceById = new Map(),
}) {
    const normalizedMembers = normalizeLiveMembers(members);
    const memberNames = new Map(normalizedMembers.map((person) => [person.id, person.displayName]));
    const sprintNameById = new Map(sprints.map((sprint) => [sprint.id, sprint.name]));

    const predecessorsBySuccessor = new Map();
    const recordsBySuccessor = new Map();
    for (const dep of dependencies) {
        if (!dep?.predecessorId || !dep?.successorId) continue;
        const preds = predecessorsBySuccessor.get(dep.successorId) ?? [];
        if (!preds.includes(dep.predecessorId)) preds.push(dep.predecessorId);
        predecessorsBySuccessor.set(dep.successorId, preds);

        const recs = recordsBySuccessor.get(dep.successorId) ?? [];
        recs.push(dep);
        recordsBySuccessor.set(dep.successorId, recs);
    }

    const mappedItems = workItems.map((raw, index) => {
        const uiStatus = toUiWorkStatus(raw.status);
        const uiType = toUiWorkType(raw.type);
        const isCode = raw.workKind === "CODE";
        const gate = gatesByItemId.get(raw.id) ?? null;
        const rawCriteria = criteriaByItemId.get(raw.id);
        const acceptanceCriteria = Array.isArray(rawCriteria)
            ? mapLiveCriteria(rawCriteria, memberNames, localEvidenceById)
            : [];

        const reviewHistory = [];
        if (raw.rejectionReason) {
            reviewHistory.push({
                action: "requestChanges",
                actor: "PM",
                at: raw.updatedAt || raw.createdAt || new Date().toISOString(),
                reason: raw.rejectionReason,
            });
        }
        if (raw.status === "DONE" && raw.completedAt) {
            reviewHistory.push({
                action: "approve",
                actor: raw.acceptedBy ? (memberNames.get(raw.acceptedBy) || "PM") : "PM",
                at: raw.completedAt,
            });
        }

        const reviewEvidence = (raw.status === "IN_REVIEW" || raw.status === "DONE")
            ? (isCode && gate?.prNumber
                ? { kind: "code", pullRequest: `https://github.com/pull/${gate.prNumber}` }
                : { kind: "manual", note: "Submitted for review" })
            : undefined;

        const estimateHours = raw.estimateMinutes != null
            ? Number((raw.estimateMinutes / 60).toFixed(2))
            : undefined;
        const remainingHours = raw.remainingMinutes != null
            ? Number((raw.remainingMinutes / 60).toFixed(2))
            : (estimateHours ?? 0);
        const progressPct = raw.claimedProgress != null
            ? Number(raw.claimedProgress)
            : (raw.status === "DONE" ? 100 : 0);

        return {
            id: raw.id,
            itemKey: raw.itemKey,
            sequence: parseItemSequence(raw.itemKey, index + 1),
            parentId: raw.parentId ?? "",
            requirementId: raw.requirementId ?? null,
            milestoneId: raw.milestoneId ?? null,
            type: uiType,
            workKind: raw.workKind ?? "NON_CODE",
            definitionOfDone: isCode ? "code" : "manual",
            title: raw.title ?? "",
            description: raw.description ?? "",
            status: uiStatus,
            priority: toUiPriority(raw.priority),
            sprint: raw.sprintId ? (sprintNameById.get(raw.sprintId) ?? "") : "",
            assigneeId: raw.assigneeId ?? null,
            assignee: raw.assigneeId ? (memberNames.get(raw.assigneeId) ?? "") : "",
            points: raw.storyPoints != null ? Number(raw.storyPoints) : undefined,
            estimate: estimateHours,
            estimateMinutes: raw.estimateMinutes ?? null,
            remainingMinutes: raw.remainingMinutes ?? null,
            dueDate: raw.dueAt ? String(raw.dueAt).slice(0, 10) : "",
            startedAt: raw.startedAt ?? null,
            completedAt: raw.completedAt ?? null,
            blockedReason: raw.isBlocked ? (raw.blockedReason || "Blocked") : "",
            dependencyIds: predecessorsBySuccessor.get(raw.id) ?? [],
            acceptanceCriteria,
            reviewEvidence,
            reviewHistory,
            progress: {
                reportedProgressPct: progressPct,
                remainingHours,
            },
            comments: commentsByItemId.get(raw.id) ?? [],
            _qualityGate: gate,
            _version: raw.version ?? 0,
            _rawStatus: raw.status ?? "TO_DO",
            _rawType: raw.type ?? "TASK",
            _sprintId: raw.sprintId ?? null,
            _dependencyRecords: recordsBySuccessor.get(raw.id) ?? [],
        };
    });

    const mappedSprints = sprints.map((raw) => {
        const uiStatus = raw.status === "CLOSED" ? "COMPLETED" : (raw.status ?? "PLANNED");
        const sprintItems = mappedItems.filter((item) => item._sprintId === raw.id);
        const doneItems = sprintItems.filter((item) => item.status === "Done");
        const computedPoints = doneItems.reduce(
            (sum, item) => sum + (item.type === "Subtask" ? 0 : Number(item.points) || 0),
            0,
        );
        return {
            id: raw.id,
            version: raw.version ?? 0,
            rawStatus: raw.status ?? "PLANNED",
            name: raw.name,
            goal: raw.goal ?? "",
            start: raw.startDate ? `${raw.startDate}T09:00` : "",
            end: raw.endDate ? `${raw.endDate}T17:00` : "",
            startDate: raw.startDate ?? "",
            endDate: raw.endDate ?? "",
            status: uiStatus,
            committedPoints: raw.committedPoints != null ? Number(raw.committedPoints) : null,
            completedPoints: raw.completedPoints != null ? Number(raw.completedPoints) : computedPoints,
            startedAt: raw.createdAt ?? null,
            completedAt: raw.closedAt ?? raw.updatedAt ?? null,
            reviewNotes: raw.reviewNotes ?? "",
            retrospectiveNotes: raw.retrospectiveNotes ?? "",
            ...(uiStatus === "COMPLETED" && {
                summary: {
                    done: doneItems,
                    unfinished: [],
                    points: raw.completedPoints != null ? Number(raw.completedPoints) : computedPoints,
                    committedPoints: raw.committedPoints != null ? Number(raw.committedPoints) : null,
                    note: raw.reviewNotes ?? "",
                    retrospective: raw.retrospectiveNotes ?? "",
                },
            }),
        };
    });

    return {
        items: mappedItems,
        sprints: mappedSprints,
        deletedItems: [],
        blockerAlerts: [],
        mentionAlerts: [],
    };
}

function isoTodayPlus(offsetDays = 0) {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + offsetDays);
    return date.toISOString().slice(0, 10);
}

export function createLiveBacklogApi(workspaceId, projectId) {
    const scope = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
    const readOptional = async (subpath, fallback, signal) => {
        try {
            return await apiFetch(`${scope}${subpath}`, { signal, cache: "no-store" });
        } catch (error) {
            if (error?.status === 404) return fallback;
            throw error;
        }
    };

    return {
        scope,
        async loadSnapshot(signal) {
            const [workItems, sprints, dependencies] = await Promise.all([
                apiFetch(`${scope}/work-items`, { signal, cache: "no-store" }),
                readOptional("/sprints", [], signal),
                readOptional("/dependencies", [], signal),
            ]);
            return {
                workItems: Array.isArray(workItems) ? workItems : [],
                sprints: Array.isArray(sprints) ? sprints : [],
                dependencies: Array.isArray(dependencies) ? dependencies : [],
            };
        },
        async loadItemExtras(workItemId, signal) {
            const [criteria, qualityGate] = await Promise.all([
                readOptional(`/work-items/${encodeURIComponent(workItemId)}/criteria`, [], signal).catch(() => []),
                readOptional(`/work-items/${encodeURIComponent(workItemId)}/quality-gate`, null, signal).catch(() => null),
            ]);
            return {
                criteria: Array.isArray(criteria) ? criteria : [],
                qualityGate,
            };
        },
        async loadSprintProgress(sprintId, signal) {
            return readOptional(`/sprints/${encodeURIComponent(sprintId)}/progress`, null, signal).catch(() => null);
        },
        async createItem({ title, type, parentId, sprintId, workKind = "NON_CODE", priority = "Medium", description = "" }) {
            const created = await apiFetch(`${scope}/work-items`, {
                method: "POST",
                body: {
                    title: title.trim(),
                    type: toBackendWorkType(type),
                    workKind,
                    priority: toBackendPriority(priority),
                    description,
                    ...(parentId ? { parentId } : {}),
                    ...(sprintId ? { sprintId } : {}),
                },
            });
            if (sprintId && created?.id && created.sprintId !== sprintId) {
                await apiFetch(`${scope}/sprints/${encodeURIComponent(sprintId)}/items`, {
                    method: "POST",
                    body: { itemIds: [created.id], action: "ADD" },
                }).catch(() => {});
            }
            return created;
        },
        async updateItemFields(item, changes) {
            let latestVersion = item._version ?? 0;

            if (Object.hasOwn(changes, "assigneeId")) {
                const assigned = await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/assign`, {
                    method: "PATCH",
                    body: {
                        assigneeId: changes.assigneeId || null,
                        expectedVersion: latestVersion,
                    },
                });
                if (assigned?.version != null) latestVersion = assigned.version;
            }

            if (Object.hasOwn(changes, "status")) {
                const nextBackendStatus = toBackendWorkStatus(changes.status);
                if (nextBackendStatus !== item._rawStatus) {
                    const moved = await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/board-status`, {
                        method: "PATCH",
                        body: {
                            status: nextBackendStatus,
                            expectedVersion: latestVersion,
                        },
                    });
                    if (moved?.version != null) latestVersion = moved.version;
                }
            }

            const patch = {};
            let hasPatch = false;
            if (Object.hasOwn(changes, "title") && changes.title !== item.title) {
                patch.title = changes.title;
                hasPatch = true;
            }
            if (Object.hasOwn(changes, "description") && changes.description !== item.description) {
                patch.description = changes.description;
                hasPatch = true;
            }
            if (Object.hasOwn(changes, "priority")) {
                patch.priority = toBackendPriority(changes.priority);
                hasPatch = true;
            }
            if (Object.hasOwn(changes, "points")) {
                const rawPoints = String(changes.points ?? "").trim();
                patch.storyPoints = rawPoints === "" ? null : Number(rawPoints);
                hasPatch = true;
            }
            if (Object.hasOwn(changes, "estimate")) {
                const rawEst = String(changes.estimate ?? "").trim();
                if (rawEst === "") {
                    if (item.estimateMinutes != null) {
                        patch.clearEstimateMinutes = true;
                        hasPatch = true;
                    }
                } else {
                    patch.estimateMinutes = Math.max(0, Math.round(Number(rawEst) * 60));
                    hasPatch = true;
                }
            }
            if (Object.hasOwn(changes, "remainingMinutes")) {
                patch.remainingMinutes = Math.max(0, Math.round(Number(changes.remainingMinutes)));
                hasPatch = true;
            }
            if (Object.hasOwn(changes, "dueDate")) {
                patch.dueAt = changes.dueDate ? `${changes.dueDate}T17:00:00Z` : null;
                hasPatch = true;
            }
            if (Object.hasOwn(changes, "parentId")) {
                patch.parentId = changes.parentId || null;
                hasPatch = true;
            }
            if (Object.hasOwn(changes, "milestoneId")) {
                patch.milestoneId = changes.milestoneId || null;
                hasPatch = true;
            }

            if (hasPatch) {
                await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}`, {
                    method: "PATCH",
                    body: {
                        ...patch,
                        expectedVersion: latestVersion,
                    },
                });
            }
        },
        async moveItemToSprint(item, targetSprintId) {
            const currentSprintId = item._sprintId;
            if ((currentSprintId || null) === (targetSprintId || null)) return;
            if (currentSprintId && !targetSprintId) {
                await apiFetch(`${scope}/sprints/${encodeURIComponent(currentSprintId)}/items`, {
                    method: "DELETE",
                    body: { itemIds: [item.id], action: "REMOVE" },
                });
                return;
            }
            if (currentSprintId && targetSprintId) {
                await apiFetch(`${scope}/sprints/${encodeURIComponent(currentSprintId)}/items`, {
                    method: "DELETE",
                    body: { itemIds: [item.id], action: "REMOVE" },
                }).catch(() => {});
            }
            if (targetSprintId) {
                await apiFetch(`${scope}/sprints/${encodeURIComponent(targetSprintId)}/items`, {
                    method: "POST",
                    body: { itemIds: [item.id], action: "ADD" },
                });
            }
        },
        async moveBoardStatus(item, targetUiStatus) {
            const status = toBackendWorkStatus(targetUiStatus);
            return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/board-status`, {
                method: "PATCH",
                body: {
                    status,
                    expectedVersion: item._version ?? 0,
                },
            });
        },
        async runReviewAction(item, action, values = {}) {
            const expectedVersion = item._version ?? 0;
            if (action === "start") {
                return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/status`, {
                    method: "PATCH",
                    body: { status: "IN_PROGRESS", expectedVersion },
                });
            }
            if (action === "submit") {
                return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/status`, {
                    method: "PATCH",
                    body: { status: "IN_REVIEW", expectedVersion },
                });
            }
            if (action === "approve") {
                return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/accept`, {
                    method: "POST",
                });
            }
            if (action === "requestChanges" || action === "reopen") {
                if (item._rawStatus === "IN_REVIEW") {
                    return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/reject`, {
                        method: "POST",
                        body: {
                            rejectionReason: values.reason?.trim() || "Changes requested",
                            expectedVersion,
                        },
                    });
                }
                return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/status`, {
                    method: "PATCH",
                    body: { status: "IN_PROGRESS", expectedVersion },
                });
            }
            if (action === "block") {
                return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/blocked`, {
                    method: "PATCH",
                    body: {
                        isBlocked: true,
                        blockedReason: values.reason?.trim() || "Blocked",
                        expectedVersion,
                    },
                });
            }
            if (action === "clearBlocker") {
                return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/blocked`, {
                    method: "PATCH",
                    body: {
                        isBlocked: false,
                        blockedReason: null,
                        expectedVersion,
                    },
                });
            }
            return null;
        },
        async deleteItem(workItemId) {
            return apiFetch(`${scope}/work-items/${encodeURIComponent(workItemId)}`, {
                method: "DELETE",
            });
        },
        async createSprint({ name, start, end, goal }) {
            const startDate = start ? start.slice(0, 10) : isoTodayPlus(0);
            const rawEnd = end ? end.slice(0, 10) : "";
            const endDate = rawEnd && rawEnd >= startDate ? rawEnd : isoTodayPlus(14);
            return apiFetch(`${scope}/sprints`, {
                method: "POST",
                body: {
                    name: name.trim(),
                    goal: goal?.trim() || "",
                    startDate,
                    endDate,
                },
            });
        },
        async updateSprint(sprint, { name, start, end, goal }) {
            const startDate = start ? start.slice(0, 10) : (sprint.startDate || isoTodayPlus(0));
            const rawEnd = end ? end.slice(0, 10) : (sprint.endDate || "");
            const endDate = rawEnd && rawEnd >= startDate ? rawEnd : startDate;
            return apiFetch(`${scope}/sprints/${encodeURIComponent(sprint.id)}`, {
                method: "PATCH",
                body: {
                    name: name.trim(),
                    goal: goal?.trim() || "",
                    startDate,
                    endDate,
                    expectedVersion: sprint.version ?? 0,
                },
            });
        },
        async startSprint(sprint) {
            return apiFetch(`${scope}/sprints/${encodeURIComponent(sprint.id)}/start`, {
                method: "POST",
                body: { expectedVersion: sprint.version ?? 0 },
            });
        },
        async closeSprint(sprint, { note, retrospective } = {}) {
            return apiFetch(`${scope}/sprints/${encodeURIComponent(sprint.id)}/close`, {
                method: "POST",
                body: {
                    reviewNotes: note?.trim() || "",
                    retrospectiveNotes: retrospective?.trim() || "",
                    expectedVersion: sprint.version ?? 0,
                },
            });
        },
        async addDependency(item, predecessorId) {
            return apiFetch(`${scope}/dependencies`, {
                method: "POST",
                body: {
                    predecessorId,
                    successorId: item.id,
                    linkType: "FINISH_TO_START",
                    lagMinutes: 0,
                },
            });
        },
        async removeDependency(item, predecessorId) {
            const record = (item._dependencyRecords ?? []).find((dep) => dep.predecessorId === predecessorId);
            if (!record?.id) return null;
            return apiFetch(`${scope}/dependencies/${encodeURIComponent(record.id)}`, {
                method: "DELETE",
            });
        },
        async createCriterion(item, { description, kind = "MANUAL" }) {
            return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/criteria`, {
                method: "POST",
                body: {
                    description: description.trim(),
                    evidenceKind: kind || "MANUAL",
                },
            });
        },
        async replaceCriterion(item, criterionId, { description, kind }) {
            const existing = (item.acceptanceCriteria ?? []).find((entry) => entry.id === criterionId);
            await apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/criteria/${encodeURIComponent(criterionId)}`, {
                method: "DELETE",
            });
            return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/criteria`, {
                method: "POST",
                body: {
                    description: (description ?? existing?.description ?? "").trim(),
                    evidenceKind: kind ?? existing?.kind ?? "MANUAL",
                },
            });
        },
        async verifyCriterion(item, criterionId, decision) {
            const status = decision === "Verified" ? "VERIFIED" : "NOT_MET";
            return apiFetch(`${scope}/work-items/${encodeURIComponent(item.id)}/criteria/${encodeURIComponent(criterionId)}/verify`, {
                method: "PATCH",
                body: { status },
            });
        },
    };
}
