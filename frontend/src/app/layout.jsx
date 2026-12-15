import { Plus_Jakarta_Sans } from "next/font/google";
import "../styles/main.css";
import AuthProvider from "../features/auth/components/AuthProvider";
import SkipLink from "../components/ui/SkipLink";
import { themeBootstrap } from "../features/appearance/theme";
import ThemeControl from "../features/appearance/ThemeControl";
import AppErrorBoundary from "../components/ui/AppErrorBoundary";

const plusJakartaSans = Plus_Jakarta_Sans({
    subsets: ["latin", "vietnamese"],
    variable: "--font-plus-jakarta-sans",
    display: "swap",
});

export const metadata = {
    title: "DevSphere",
    description: "Software project management platform",
};

export default function RootLayout({ children }) {
    // Browser-side scripts can add attributes to the root element before hydration.
    return (
        <html lang="en" className={plusJakartaSans.variable} suppressHydrationWarning>
            <head>
                <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
            </head>
            <body>
                <SkipLink />
                <ThemeControl />
                <AuthProvider>
                    <AppErrorBoundary>{children}</AppErrorBoundary>
                </AuthProvider>
            </body>
        </html>
    );
}
