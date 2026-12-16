import { redirect } from "next/navigation";

export default async function MilestonesPage({ params }) {
    const { slug } = await params;
    redirect(`/w/${encodeURIComponent(slug)}/client`);
}
