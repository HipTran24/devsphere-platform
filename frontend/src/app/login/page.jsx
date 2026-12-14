import AuthShell from "../../features/auth/components/AuthShell";
import { invitationIdPattern } from "../../features/project/members/project-invitations-api";

export default async function LoginPage({ searchParams }) {
    const { invitation } = await searchParams;
    const returnTo = typeof invitation === "string" && invitationIdPattern.test(invitation)
        ? `/project-invitations/${invitation}` : undefined;
    return <AuthShell mode="login" returnTo={returnTo} />;
}
