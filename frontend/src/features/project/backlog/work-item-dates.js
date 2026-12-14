export function isWorkItemOverdue(item, today) {
    return item.status !== "Done" && Date.parse(item.dueDate) < today;
}
