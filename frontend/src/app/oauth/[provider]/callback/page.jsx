import { notFound } from "next/navigation";
import ProviderCallback from "../../../../features/auth/components/ProviderCallback";
import { providerConfig } from "../../../../features/auth/provider-oauth";

export const metadata = { title: "Account connection | DevSphere", referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function OAuthCallbackPage({ params }) {
    const { provider } = await params;
    if (!providerConfig(provider)) notFound();
    return <ProviderCallback key={provider} provider={provider} />;
}
