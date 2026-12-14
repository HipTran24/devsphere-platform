import { usesTaskReview } from "../backlog/task-review";
import { scheduleCapacityImpact } from "./gantt-capacity-impact";
import { dateDay, scheduleRange, scheduleWarnings } from "./gantt-schedule";

export function projectPlannedFinish(items, proposal) {
    let finish = null;
    let unscheduled = 0;
    for (const item of items) {
        if (!usesTaskReview(item)) continue;
        const range = item.id === proposal?.id ? proposal.range : scheduleRange(item);
        if (range) finish = finish === null ? range.end : Math.max(finish, range.end);
        else if (item.status !== "Done") unscheduled++;
    }
    return { finish, unscheduled };
}

function projectFinishImpact(items, item, proposed) {
    const current = projectPlannedFinish(items);
    const next = projectPlannedFinish(items, { id: item.id, range: proposed });
    return current.finish !== next.finish ? { current, next } : null;
}

function milestoneImpact(item, proposed, { milestones, items, milestoneScheduleTasks }, keyFor) {
    const milestone = milestones?.find(({ id }) => id === item.milestoneId);
    if (!milestone || !proposed) return null;
    const due = dateDay(milestone.dueDate);
    const linkedTasks = (milestoneScheduleTasks ?? items.filter(usesTaskReview))
        .filter((task) => task.milestoneId === milestone.id);
    let previousFinish = null;
    let nextFinish = null;
    let previousIncomplete = false;
    const unscheduled = [];
    const late = [];

    for (const task of linkedTasks) {
        const previous = scheduleRange(task);
        const next = task.id === item.id ? proposed : previous;
        if (previous) previousFinish = previousFinish === null ? previous.end : Math.max(previousFinish, previous.end);
        else previousIncomplete = true;
        if (next) {
            nextFinish = nextFinish === null ? next.end : Math.max(nextFinish, next.end);
            if (next.end > due) late.push(task.key ?? keyFor(task));
        } else {
            unscheduled.push(task.key ?? keyFor(task));
        }
    }

    return {
        milestoneId: milestone.id, code: milestone.code, name: milestone.name, due,
        linkedTaskIds: linkedTasks.map(({ id }) => id).sort(),
        previousFinish, nextFinish, previousIncomplete,
        unscheduled: unscheduled.sort(), late: late.sort(),
        daysLate: nextFinish !== null && nextFinish > due ? nextFinish - due : 0,
    };
}

function dependencyImpact(item, proposed, { items, milestones }, keyFor) {
    const previousFinish = scheduleRange(item)?.end ?? null;
    if (!proposed || previousFinish === proposed.end) return null;
    const successors = new Map();
    for (const task of items) {
        if (task.id === item.id || task.status === "Done" || !usesTaskReview(task)) continue;
        for (const id of new Set(task.dependencyIds)) {
            if (!successors.has(id)) successors.set(id, []);
            successors.get(id).push(task);
        }
    }
    const byKey = (a, b) => keyFor(a).localeCompare(keyFor(b), undefined, { numeric: true });
    const direct = [...(successors.get(item.id) ?? [])].sort(byKey).filter((task) => {
        const range = scheduleRange(task);
        return !range || range.start <= proposed.end;
    });
    if (!direct.length) return null;

    const milestoneById = new Map(milestones?.map((milestone) => [milestone.id, milestone]));
    const seen = new Set([item.id, ...direct.map(({ id }) => id)]);
    const queue = direct.map((task) => ({ task, parent: item }));
    const affected = [];
    for (let index = 0; index < queue.length; index++) {
        const { task, parent } = queue[index];
        const plannedStart = scheduleRange(task)?.start ?? null;
        const milestone = milestoneById.get(task.milestoneId);
        affected.push({
            id: task.id, key: keyFor(task), name: task.title, via: keyFor(parent), plannedStart,
            earliestStart: parent.id === item.id ? proposed.end + 1 : null, frozen: Boolean(task.scheduleFrozen),
            milestone: milestone ? { code: milestone.code, name: milestone.name } : null,
        });
        for (const successor of [...(successors.get(task.id) ?? [])].sort(byKey)) {
            if (seen.has(successor.id)) continue;
            seen.add(successor.id);
            queue.push({ task: successor, parent: task });
        }
    }
    return { previousFinish, nextFinish: proposed.end, affected };
}

export function reviewScheduleChange(item, proposed, backlog, keyFor, assignees) {
    const warnings = scheduleWarnings(item, proposed, backlog, keyFor);
    const impact = milestoneImpact(item, proposed, backlog, keyFor);
    const dependency = dependencyImpact(item, proposed, backlog, keyFor);
    const project = proposed ? projectFinishImpact(backlog.items, item, proposed) : null;
    const capacity = proposed && assignees
        ? scheduleCapacityImpact(item, proposed, backlog, assignees, keyFor) : null;
    return {
        warnings,
        impact,
        dependency,
        project,
        capacity,
        requiresAcknowledgement: warnings.length > 0
            || Boolean(dependency || impact?.daysLate || impact?.unscheduled.length || capacity?.requiresAcknowledgement),
        key: JSON.stringify({ proposed, warnings, impact, dependency, project, capacity }),
    };
}
