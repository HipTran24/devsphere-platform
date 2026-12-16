import { cookies, headers } from "next/headers";
import RequireSession from "../../../../features/auth/components/RequireSession";
import ProjectPage from "../../../../features/project/ProjectPage";
import { localGanttConnection } from "../../../../lib/local-gantt-connection";

export const metadata = { title: "Project | DevSphere" };
const sections = { members: "Members", requirements: "Requirements", backlog: "Backlog", board: "Board", gantt: "Gantt",
    "control-tower": "Control Tower", reports: "Reports", github: "GitHub" };

export default async function WorkspaceProjectPage({ params, searchParams }) {
    const [{ slug }, { section, task, focus, sample, account }] = await Promise.all([params, searchParams]);
    const currentSection = typeof section === "string" && Object.hasOwn(sections, section) ? sections[section] : "Overview";
    const localGantt = ["Gantt", "Backlog", "Board", "Control Tower", "Reports", "GitHub"].includes(currentSection) && process.env.DEVSPHERE_LOCAL_GANTT_CONFIG
        ? await localGanttConnection(slug, await headers(), await cookies()) : null;
    const showReportSample = sample === "1" || (slug === "devsphere" && sample === undefined);
    const reportsPreview = process.env.NODE_ENV === "development" && currentSection === "Reports"
        ? showReportSample ? "sample" : "available" : undefined;
    return (
        <RequireSession>
            <ProjectPage slug={slug} section={currentSection} focusLinkedComments={focus !== "details"}
                reportsPreview={reportsPreview}
                githubAccountResult={currentSection === "GitHub" && typeof account === "string" ? account : undefined}
                openScheduleProposals={currentSection === "Gantt" && focus === "proposals"}
                localGanttSubject={localGantt?.subject}
                linkedTaskId={(currentSection === "Backlog" || (currentSection === "Gantt" && focus === "schedule"))
                    && typeof task === "string" ? task : null} />
        </RequireSession>
    );
}
