import { redirect } from "next/navigation";
import { projectHref } from "../../../../features/project/project-routes";
import ClientMilestones from "../../../../features/project/gantt/ClientMilestones";

export const metadata = { title: "Client Portal | DevSphere" };

export default async function ClientPortalPage({ params }) {
    const { slug } = await params;
    const isLocalPreview = process.env.NODE_ENV === "development"
        && (process.env.NEXT_PUBLIC_AUTH_MOCK === "true" || Boolean(process.env.DEVSPHERE_LOCAL_GANTT_CONFIG));
    if (!isLocalPreview) redirect(projectHref(slug, "client"));
    return <ClientMilestones key={slug} slug={slug} />;
}
