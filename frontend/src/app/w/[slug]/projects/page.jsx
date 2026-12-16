import { cookies, headers } from "next/headers";
import RequireSession from "../../../../features/auth/components/RequireSession";
import ProjectPage from "../../../../features/project/ProjectPage";
import { projectHref, projectSections, routeId } from "../../../../features/project/project-routes";
import { loginHref } from "../../../../features/auth/sign-in-destination";
import { localGanttConnection } from "../../../../lib/local-gantt-connection";

export const metadata = { title: "Project | DevSphere" };
export default async function WorkspaceProjectPage({ params, searchParams }) {
    const [{ slug }, { section, task, focus, preview, project, channel, proposal, sample, account }] = await Promise.all([params, searchParams]);
    const currentSection = typeof section === "string" && Object.hasOwn(projectSections, section) ? projectSections[section] : "Overview";
    const localGantt = ["Gantt", "Backlog", "Board", "Control Tower", "Reports", "GitHub"].includes(currentSection) && process.env.DEVSPHERE_LOCAL_GANTT_CONFIG
        ? await localGanttConnection(slug, await headers(), await cookies()) : null;
    const selection = {
        task: currentSection === "Backlog" ? routeId(task) : null,
        channel: currentSection === "Chat" ? routeId(channel) : null,
        proposal: currentSection === "AI Planning" ? routeId(proposal) : null,
        project: routeId(project),
    };
    const reportsPreview = process.env.NODE_ENV === "development" && currentSection === "Reports"
        ? (sample === "1" || (slug === "devsphere" && sample === undefined) ? "sample" : "available")
        : undefined;
    return (
        <RequireSession signInHref={loginHref(projectHref(slug, section, selection))}>
            <ProjectPage slug={slug} personalPreview={preview === "personal"} section={currentSection} focusLinkedComments={focus !== "details"}
                projectSelection={selection} reportsPreview={reportsPreview}
                githubAccountResult={currentSection === "GitHub" && typeof account === "string" ? account : undefined}
                openScheduleProposals={currentSection === "Gantt" && focus === "proposals"}
                localGanttSubject={localGantt?.subject}
                linkedTaskId={(currentSection === "Backlog" || (currentSection === "Gantt" && focus === "schedule"))
                    && typeof task === "string" ? task : null} />
        </RequireSession>
    );
}
