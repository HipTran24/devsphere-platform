import { Plus_Jakarta_Sans } from "next/font/google";
import "../styles/main.css";
import AuthProvider from "../features/auth/components/AuthProvider";
import SkipLink from "../components/ui/SkipLink";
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
            <body>
                <SkipLink />
                <AuthProvider>
                    <AppErrorBoundary>{children}</AppErrorBoundary>
                </AuthProvider>
            </body>
        </html>
    );
}
