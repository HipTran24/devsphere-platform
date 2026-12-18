"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import BrandMark from "../../../components/ui/BrandMark";
import ArrowIcon from "./ArrowIcon";
import RegisterForm from "./RegisterForm";
import LoginForm from "./LoginForm";
import { useAuth } from "./AuthProvider";
import { signedInDestination } from "../sign-in-destination";
import styles from "../styles/auth.module.css";

const switchDuration = 260;
const skipPanelMotion = "(max-width: 680px), (prefers-reduced-motion: reduce)";

function WelcomeContent({ isLogin }) {
    const { t } = useLocale();
    return (
        <>
            <h2 className={styles.welcome}>
                {t(isLogin ? "WELCOME TO" : "WELCOME")}
                <span>{isLogin ? "DEVSPHERE!" : t("BACK!")}</span>
            </h2>
            <p className={styles.description}>
                {isLogin
                    ? t("Sign In to keep your projects moving and your team connected. New to DevSphere?")
                    : t("Already have an account? Sign In to plan, build, and deliver with your team.")}
            </p>
            <Link className={styles.switchButton} href={isLogin ? "/register" : "/login"} prefetch={true}>
                <span>{t(isLogin ? "Sign Up" : "Sign In")}</span><ArrowIcon />
            </Link>
        </>
    );
}

export default function AuthShell({ mode = "register", children, returnTo }) {
    const { t } = useLocale();
    const [activeMode, setActiveMode] = useState(mode);
    const [transitioning, setTransitioning] = useState(false);
    const nextPath = useRef(null);
    const navigationTimer = useRef(null);
    const router = useRouter();
    const auth = useAuth();
    const isLogin = activeMode === "login";

    useEffect(() => () => clearTimeout(navigationTimer.current), []);
    useEffect(() => {
        if (!children && auth.ready && auth.session) router.replace(signedInDestination(auth.session, returnTo));
    }, [auth.ready, auth.session, children, returnTo, router]);

    function finishNavigation() {
        const destination = nextPath.current;
        if (!destination) return;
        nextPath.current = null;
        clearTimeout(navigationTimer.current);
        router.push(destination, { scroll: false });
    }

    function handleNavigation(event) {
        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest("a");
        if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
        const destination = link.getAttribute("href");
        if (destination !== "/login" && destination !== "/register") return;
        if (window.matchMedia(skipPanelMotion).matches) return;
        const nextMode = destination === "/login" ? "login" : "register";
        if (nextMode === activeMode) return;
        event.preventDefault();
        event.stopPropagation();
        if (transitioning) return;

        setActiveMode(nextMode);
        setTransitioning(true);
        nextPath.current = destination;
        navigationTimer.current = setTimeout(finishNavigation, switchDuration + 100);
    }

    return (
        <main id="main-content" tabIndex={-1} className={styles.page} onClickCapture={children ? undefined : handleNavigation}>
            <div className={`${styles.card} ${isLogin ? styles.loginCard : ""}`} style={{ "--auth-switch-duration": `${switchDuration}ms` }}>
                <aside className={styles.introPanel} onTransitionEnd={(event) => {
                    if (event.target === event.currentTarget && event.propertyName === "transform") finishNavigation();
                }}>
                    <span className={`${styles.borderBeam} ${transitioning ? styles.borderBeamPaused : ""}`} aria-hidden="true" />
                    <div className={styles.brand}>
                        <BrandMark />
                        <span>DevSphere</span>
                    </div>
                    <div className={styles.introContent}>
                        <div className={`${styles.welcomeView} ${styles.registerWelcome} ${isLogin ? styles.inactiveView : ""}`} inert={isLogin} aria-hidden={isLogin}>
                            <WelcomeContent isLogin={false} />
                        </div>
                        <div className={`${styles.welcomeView} ${styles.loginWelcome} ${!isLogin ? styles.inactiveView : ""}`} inert={!isLogin} aria-hidden={!isLogin}>
                            <WelcomeContent isLogin />
                        </div>
                    </div>
                    <p className={styles.manifest}>
                        <span>{t("PLAN")}</span><i>/</i><span>{t("BUILD")}</span><i>/</i><span>{t("VERIFY")}</span><i>/</i><span>{t("OPTIMIZE")}</span>
                    </p>
                </aside>
                <section className={styles.formPanel} inert={transitioning} aria-busy={transitioning}>
                    <div className={styles.formStage}>
                        {children || <>
                        <div className={`${styles.formView} ${styles.registerView} ${isLogin ? styles.inactiveView : ""}`} inert={isLogin} aria-hidden={isLogin}>
                            <RegisterForm />
                        </div>
                        <div className={`${styles.formView} ${styles.loginView} ${!isLogin ? styles.inactiveView : ""}`} inert={!isLogin} aria-hidden={!isLogin}>
                            <LoginForm returnTo={returnTo} />
                        </div>
                        </>}
                    </div>
                </section>
            </div>
        </main>
    );
}
