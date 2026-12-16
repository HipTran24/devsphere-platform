const formatter = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export function gitHubTime(value) {
    const date = Date.parse(value ?? "");
    return Number.isFinite(date) ? formatter.format(date) : "—";
}

export default function GitHubDate({ value }) {
    return <time dateTime={value}>{gitHubTime(value)}</time>;
}
