import { usesTaskReview } from "../backlog/task-review.js";

export const nodeWidth = 216;
export const nodeHeight = 74;
const columnGap = 64;
const rowGap = 22;
const inset = 36;

function groupByMap(items, getKey) {
    const map = new Map();
    for (const entry of items) {
        const key = getKey(entry);
        const list = map.get(key);
        if (list) list.push(entry);
        else map.set(key, [entry]);
    }
    return map;
}

export function connectedWorkItems(edges, startId) {
    if (!startId) return new Set();
    const links = new Map();
    for (const { from, to } of edges) {
        if (!links.has(from)) links.set(from, []);
        if (!links.has(to)) links.set(to, []);
        links.get(from).push(to);
        links.get(to).push(from);
    }
    const connected = new Set([startId]);
    for (const id of connected) {
        for (const neighbor of links.get(id) ?? []) connected.add(neighbor);
    }
    return connected;
}

export function dependencyGraph(items, sprint, matchingIds) {
    const tasks = items.filter(usesTaskReview);
    const byId = new Map(tasks.map((item) => [item.id, item]));
    const primary = new Set(tasks.filter(({ id, sprint: itemSprint }) =>
        (!sprint || itemSprint === sprint) && (!matchingIds || matchingIds.has(id))).map(({ id }) => id));
    const visible = new Set(primary);
    const links = [];

    for (const task of tasks) {
        for (const from of new Set(task.dependencyIds)) {
            if (from === task.id || !byId.has(from)) continue;
            links.push({ from, to: task.id });
        }
    }
    const edges = links.filter(({ from, to }) => matchingIds
        ? primary.has(from) && primary.has(to) : primary.has(from) || primary.has(to));
    for (const { from, to } of edges) {
        visible.add(from);
        visible.add(to);
    }

    const incoming = groupByMap(edges, ({ to }) => to);
    const outgoing = groupByMap(edges, ({ from }) => from);
    const remaining = new Map([...visible].map((id) => [id, incoming.get(id)?.length ?? 0]));
    const queue = [...visible].filter((id) => remaining.get(id) === 0);
    const ranks = new Map(queue.map((id) => [id, 0]));
    const ordered = new Set();
    for (let index = 0; index < queue.length; index++) {
        const id = queue[index];
        ordered.add(id);
        for (const { to } of outgoing.get(id) ?? []) {
            ranks.set(to, Math.max(ranks.get(to) ?? 0, ranks.get(id) + 1));
            remaining.set(to, remaining.get(to) - 1);
            if (remaining.get(to) === 0) queue.push(to);
        }
    }
    const connected = tasks.filter(({ id }) => visible.has(id) && (incoming.has(id) || outgoing.has(id)));
    const standalone = tasks.filter(({ id }) => visible.has(id) && !incoming.has(id) && !outgoing.has(id));
    const columns = groupByMap(connected, ({ id }) => ordered.has(id) ? ranks.get(id) : 0);
    const columnCount = Math.max(1, ...[...columns.keys()].map((rank) => rank + 1), Math.min(3, standalone.length));
    const positions = new Map();
    let rowCount = 0;
    for (let rank = 0; rank < columnCount; rank++) {
        const used = new Set();
        for (const item of columns.get(rank) ?? []) {
            const parents = incoming.get(item.id) ?? [];
            let row = parents.map(({ from }) => positions.get(from)?.row).find((position) => position !== undefined) ?? 0;
            while (used.has(row)) row++;
            used.add(row);
            positions.set(item.id, { rank, row });
            rowCount = Math.max(rowCount, row + 1);
        }
    }
    standalone.forEach(({ id }, index) => positions.set(id, {
        rank: index % columnCount, row: rowCount + Math.floor(index / columnCount),
    }));

    const nodes = [...positions].map(([id, { rank, row }]) => ({
        item: byId.get(id), outside: !primary.has(id), incoming: incoming.has(id), outgoing: outgoing.has(id),
        x: inset + rank * (nodeWidth + columnGap), y: inset + row * (nodeHeight + rowGap),
    }));
    return {
        nodes, edges, byId, dependents: groupByMap(links, ({ from }) => from),
        width: inset * 2 + columnCount * nodeWidth + (columnCount - 1) * columnGap,
        height: inset * 2 + Math.max(1, rowCount + Math.ceil(standalone.length / columnCount)) * (nodeHeight + rowGap) - rowGap,
    };
}
