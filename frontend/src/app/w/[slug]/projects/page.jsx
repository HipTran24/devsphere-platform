import { cookies, headers } from "next/headers";
import RequireSession from "../../../../features/auth/components/RequireSession";
import ProjectPage from "../../../../features/project/ProjectPage";
import { localGanttConnection } from "../../../../lib/local-gantt-connection";

export const metadata = { title: "Project | DevSphere" };
const sections = { members: "Members", requirements: "Requirements", backlog: "Backlog", board: "Board", gantt: "Gantt",
    "control-tower": "Control Tower", planning: "AI Planning", github: "GitHub", chat: "Chat", reports: "Reports",
    settings: "Settings", client: "Client portal", sprints: "Sprints", capacity: "Capacity", milestones: "Milestones",
    "workspace-members": "Workspace members" };

export default async function WorkspaceProjectPage({ params, searchParams }) {
    const [{ slug }, { section, task, focus, preview }] = await Promise.all([params, searchParams]);
    const currentSection = typeof section === "string" && Object.hasOwn(sections, section) ? sections[section] : "Overview";
    const localGantt = ["Gantt", "Backlog", "Board", "Control Tower"].includes(currentSection) && process.env.DEVSPHERE_LOCAL_GANTT_CONFIG
        ? await localGanttConnection(slug, await headers(), await cookies()) : null;
    return (
        <RequireSession>
            <ProjectPage slug={slug} personalPreview={preview === "personal"} section={currentSection} focusLinkedComments={focus !== "details"}
                openScheduleProposals={currentSection === "Gantt" && focus === "proposals"}
                localGanttSubject={localGantt?.subject}
                linkedTaskId={(currentSection === "Backlog" || (currentSection === "Gantt" && focus === "schedule"))
                    && typeof task === "string" ? task : null} />
        </RequireSession>
    );
}
