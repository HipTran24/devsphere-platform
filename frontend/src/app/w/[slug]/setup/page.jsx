import RequireSession from "../../../../features/auth/components/RequireSession";
import ProjectSetup from "../../../../features/workspace-home/components/ProjectSetup";
import WorkspaceHomeFooter from "../../../../features/workspace-home/components/WorkspaceHomeFooter";
import WorkspaceHomeNavbar from "../../../../features/workspace-home/components/WorkspaceHomeNavbar";
import styles from "../../../../features/workspace-home/styles/WorkspaceHomeNavbar.module.css";

export const metadata = { title: "Project Setup | DevSphere" };

export default async function ProjectSetupPage({ params }) {
    const { slug } = await params;

    return (
        <RequireSession>
            <div className={styles.workspaceHome}>
                <WorkspaceHomeNavbar onSetupPage />
                <ProjectSetup key={slug} slug={slug} />
                <WorkspaceHomeFooter />
            </div>
        </RequireSession>
    );
}
