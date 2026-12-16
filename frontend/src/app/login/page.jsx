import AuthShell from "../../features/auth/components/AuthShell";
import { safePasswordSignInDestination } from "../../features/auth/sign-in-destination";

export default async function LoginPage({ searchParams }) {
    const { invitation, deadlineWorkspace, deadlineProposal, returnTo: destination } = await searchParams;
    const returnTo = typeof invitation === "string"
        ? safePasswordSignInDestination(`/project-invitations/${invitation}`)
        : typeof deadlineWorkspace === "string" && typeof deadlineProposal === "string"
            ? safePasswordSignInDestination(`/w/${deadlineWorkspace}/deadline-review/${deadlineProposal}`) : safePasswordSignInDestination(destination);
    return <AuthShell mode="login" returnTo={returnTo} />;
}
