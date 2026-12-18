import ClientPortalRouteView from "./ClientPortalRouteView";

export const metadata = { title: "Client Portal | DevSphere" };

export default async function ClientPortalPage({ params }) {
    const { slug } = await params;
    return <ClientPortalRouteView key={slug} slug={slug} />;
}
