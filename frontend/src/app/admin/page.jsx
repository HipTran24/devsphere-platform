import RequireSession from "../../features/auth/components/RequireSession";
import Administration from "../../features/governance/Administration";

export const metadata = { title: "Administration | DevSphere" };

export default function AdministrationPage() {
    return <RequireSession><Administration /></RequireSession>;
}
