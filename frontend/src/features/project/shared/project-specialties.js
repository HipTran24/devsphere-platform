import { displayRole } from "../../workspace-home/workspace-project-api.js";

export const PROJECT_SPECIALTY_PRESETS = [
    "DEV",
    "Backend Developer",
    "Frontend Developer",
    "Fullstack Developer",
    "AI Engineer",
    "DevOps",
    "QA Testing",
    "Business Analyst",
    "Product Owner",
    "Scrum Master",
];

const ROLE_PRIORITY = ["PM", "PO", "SCRUM_MASTER", "BA", "QA", "DEVELOPER", "CLIENT", "VIEWER"];

export function resolveMemberPosition(member) {
    if (!member) return "";
    if (typeof member.positionName === "string" && member.positionName.trim()) {
        return member.positionName.trim();
    }
    const positions = member.positions;
    if (positions && typeof positions === "object") {
        for (const role of ["DEVELOPER", "QA", "BA", "PO", "SCRUM_MASTER", "VIEWER"]) {
            if (typeof positions[role] === "string" && positions[role].trim()) {
                return positions[role].trim();
            }
        }
        const anyVal = Object.values(positions).find((val) => typeof val === "string" && val.trim());
        if (anyVal) return anyVal.trim();
    }
    return "";
}

export function resolvePrimaryRoleCode(roles = []) {
    const list = Array.isArray(roles) ? roles : [];
    for (const code of ROLE_PRIORITY) {
        if (list.includes(code)) return code;
    }
    return list[0] || "";
}

export function resolveRoleBadgeLabel({ roles = [], role = "", position = "" } = {}, t = (value) => value) {
    const cleanPos = typeof position === "string" ? position.trim() : "";
    const code = role || resolvePrimaryRoleCode(roles);
    if (code === "PM" || (Array.isArray(roles) && roles.includes("PM"))) {
        return t("Project Manager");
    }
    if (cleanPos) return t(cleanPos);
    if (!code) return "";
    return t(displayRole(code));
}

export function resolveRoleTone(roleCode = "", isAi = false) {
    if (isAi) return "ai";
    if (roleCode === "PM") return "pm";
    if (roleCode === "CLIENT") return "client";
    if (roleCode === "QA") return "qa";
    return "member";
}

export function defaultSpecialtyForRole(roleCodeOrLabel) {
    const key = String(roleCodeOrLabel || "").trim().toUpperCase();
    if (key === "QA" || key === "QA / TESTER") return "QA Testing";
    if (key === "BA" || key === "BUSINESS ANALYST") return "Business Analyst";
    if (key === "PO" || key === "PRODUCT OWNER") return "Product Owner";
    if (key === "SCRUM_MASTER" || key === "SCRUM MASTER") return "Scrum Master";
    if (key === "DEVELOPER") return "DEV";
    return "";
}
