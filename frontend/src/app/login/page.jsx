import AuthShell from "../../features/auth/components/AuthShell";
import { safeSignInDestination } from "../../features/auth/sign-in-destination";

export default async function LoginPage({ searchParams }) {
    const { invitation, deadlineWorkspace, deadlineProposal, returnTo: destination } = await searchParams;
    const returnTo = typeof invitation === "string"
        ? safeSignInDestination(`/project-invitations/${invitation}`)
        : typeof deadlineWorkspace === "string" && typeof deadlineProposal === "string"
            ? safeSignInDestination(`/w/${deadlineWorkspace}/deadline-review/${deadlineProposal}`) : safeSignInDestination(destination);
    return <AuthShell mode="login" returnTo={returnTo} />;
}
