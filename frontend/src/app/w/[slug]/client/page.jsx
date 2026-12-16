import ClientMilestones from "../../../../features/project/gantt/ClientMilestones";

export const metadata = { title: "Client Portal | DevSphere" };

export default async function ClientPortalPage({ params }) {
    const { slug } = await params;
    return <ClientMilestones key={slug} slug={slug} />;
}
