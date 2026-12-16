"use client";

import { useLocale } from "../../appearance/LocaleProvider";
import CreateWorkspaceDialog from "./CreateWorkspaceDialog";
import styles from "../styles/WorkspaceHomeHero.module.css";

export default function WorkspaceHomeHero({ workspaces, onCreate, demo = true }) {
    const { t } = useLocale();
    return (
        <section className={styles.hero}>
            <h1 className={styles.title}>
                {t("The platform for")}{" "}
                <span className={styles.accent}>{t("software delivery")}</span>
            </h1>

            <p className={styles.description}>
                {t("Plan together, connect your GitHub repositories,")}
                <br />
                {t("and track progress from the first task.")}
            </p>

            <div className={styles.buttons}>
                <CreateWorkspaceDialog
                    className={`devsphere-button ${styles.primaryButton}`}
                    workspaces={workspaces}
                    onCreate={onCreate}
                    demo={demo}
                />

                <a href="#my-workspaces" className="devsphere-button">
                    {t("My workspaces")}
                </a>
            </div>
        </section>
    );
}
