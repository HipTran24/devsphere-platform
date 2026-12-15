export const themeKey = "devsphere.theme";
export const themeEvent = "devsphere:theme";

export function normalizeTheme(value) {
    return value === "light" ? "light" : "dark";
}

export const themeBootstrap = `try { if (localStorage.getItem("${themeKey}") === "light") document.documentElement.dataset.theme = "light"; } catch {}`;
