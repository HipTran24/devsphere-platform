import Image from "next/image";
import { Plug } from "lucide-react";

// @lobehub/icons-static-svg 1.107.0, MIT. See public/providers/LICENSE.txt.
const logos = {
    DEEPSEEK: "deepseek",
    CODEX: "codex",
    GEMINI: "gemini",
    CLAUDE: "claude",
    VLLM_SELF_HOST: "vllm",
};

export default function ProviderLogo({ provider, size = 22 }) {
    const logo = logos[provider];
    return logo
        ? <Image src={"/providers/" + logo + "-color.svg"} width={size} height={size} alt="" unoptimized />
        : <Plug size={size} aria-hidden="true" />;
}
