import ClientMilestones from "../../../../features/project/gantt/ClientMilestones";

export const metadata = { title: "Milestone review | DevSphere" };

export default async function MilestonesPage({ params }) {
    const { slug } = await params;
    return <ClientMilestones key={slug} slug={slug} />;
}
