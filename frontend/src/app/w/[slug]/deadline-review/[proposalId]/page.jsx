import ClientDeadlineReview from "../../../../../features/governance/ClientDeadlineReview";

export const metadata = { title: "Review proposed deadline | DevSphere" };

export default async function DeadlineReviewPage({ params }) {
    const { slug, proposalId } = await params;
    return <ClientDeadlineReview slug={slug} proposalId={proposalId} />;
}
