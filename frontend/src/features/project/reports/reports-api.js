export async function requestReports(slug, { client = false, authorization, method = "GET", id, action, body, signal } = {}) {
    const params = new URLSearchParams({ view: client ? "client-reports" : "reports" });
    if (id && action) {
        params.set("reportId", id);
        params.set("action", action);
    }
    const headers = new Headers();
    if (authorization) headers.set("Authorization", authorization);
    if (body) headers.set("Content-Type", "application/json");
    const response = await fetch(`/api/gantt/${encodeURIComponent(slug)}?${params}`, {
        cache: "no-store", method, headers, signal, body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => null);
    return response.ok && data ? { data } : {
        status: response.status, latest: data?.latest,
        error: (response.status === 404 ? "Project report storage is unavailable."
            : data?.message || "Could not access the project reports. Try again."),
    };
}

export function savedProjectReport({ content, ...report }) {
    return { ...report, ...content, facts: { ...content.facts, period: content.period } };
}

export async function downloadReport(slug, id, format, authorization) {
    const params = new URLSearchParams({ view: authorization ? "client-reports" : "reports", reportId: id, format });
    const response = await fetch(`/api/gantt/${encodeURIComponent(slug)}?${params}`, {
        cache: "no-store", headers: authorization ? { Authorization: authorization } : undefined,
    });
    if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) throw new Error("This publication is unavailable to download.");
        throw new Error("Could not prepare the file. Try again.");
    }
    const filename = response.headers.get("Content-Disposition")?.match(/filename="([a-z0-9.-]+)"/i)?.[1];
    if (!filename) throw new Error("Could not prepare the file. Try again.");
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
