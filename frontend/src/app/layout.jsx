import { Plus_Jakarta_Sans } from "next/font/google";
import "../styles/main.css";
import AuthProvider from "../features/auth/components/AuthProvider";
import SkipLink from "../components/ui/SkipLink";
import { themeBootstrap } from "../features/appearance/theme";
import ThemeControl from "../features/appearance/ThemeControl";
import { LocaleProvider } from "../features/appearance/LocaleProvider";
import { localeBootstrap } from "../features/appearance/locale";
import AppErrorBoundary from "../components/ui/AppErrorBoundary";

const plusJakartaSans = Plus_Jakarta_Sans({
    subsets: ["latin", "vietnamese"],
    variable: "--font-plus-jakarta-sans",
    display: "swap",
});

export const metadata = {
    title: "DevSphere",
    description: "Software project management platform",
    icons: { icon: { url: "/devsphere-logo.png", type: "image/png", sizes: "512x512" } },
};

export default function RootLayout({ children }) {
    // Browser-side scripts can add attributes to the root element before hydration.
    return (
        <html lang="en" className={plusJakartaSans.variable} suppressHydrationWarning>
            <head>
                <script dangerouslySetInnerHTML={{ __html: themeBootstrap + ";\n" + localeBootstrap }} />
            </head>
            <body>
                <LocaleProvider>
                    <SkipLink />
                    <ThemeControl />
                    <AuthProvider>
                        <AppErrorBoundary>{children}</AppErrorBoundary>
                    </AuthProvider>
                </LocaleProvider>
            </body>
        </html>
    );
}
