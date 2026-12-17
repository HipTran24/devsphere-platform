import RequireSession from "../../features/auth/components/RequireSession";
import { loginHref } from "../../features/auth/sign-in-destination";
import Administration from "../../features/governance/Administration";

export const metadata = { title: "Administration | DevSphere" };

export default function AdministrationPage() {
    return <RequireSession allowAdmin signInHref={loginHref("/admin")}><Administration /></RequireSession>;
}
