export const milestoneReviewLabels = {
    NOT_SUBMITTED: "Not sent",
    PENDING_REVIEW: "Awaiting review",
    ACCEPTED: "Accepted",
    CHANGES_REQUESTED: "Changes requested",
};

export async function requestMilestoneReview(slug, { client = false, id, action, payload, authorization, signal, idempotencyKey } = {}) {
    const params = new URLSearchParams({ view: client ? "client-milestones" : "milestone-review" });
    if (id) params.set("milestoneId", id);
    const headers = new Headers();
    if (authorization) headers.set("Authorization", authorization);
    if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
    if (action) headers.set("Content-Type", "application/json");
    const response = await fetch(`/api/gantt/${encodeURIComponent(slug)}?${params}`, {
        cache: "no-store", headers, signal,
        ...(action && { method: "PATCH", body: JSON.stringify({ ...payload, action, milestoneId: id }) }),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data) return { data };
    const error = data?.message || ({
        400: "Check the review details and try again.",
        401: "Sign in with your Client account.",
        403: "This account does not have access to this review.",
        404: "The milestone is unavailable.",
        409: "The review changed. Check the latest status.",
    })[response.status] || "Could not load or update the review.";
    return { error, status: response.status };
}
