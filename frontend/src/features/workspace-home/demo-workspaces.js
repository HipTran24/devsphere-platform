import { readDemoValue, writeDemoValue } from "../auth/demo-store.js";

const demoMembers = [
    { id: "demo-linh", email: "linh@example.com", displayName: "Linh Pham", role: "Member", status: "ACTIVE", avatarColor: "navy" },
    { id: "demo-minh", email: "minh@example.com", displayName: "Minh Tran", role: "Member", status: "ACTIVE", avatarColor: "amber" },
];

const demoPeople = [
    ...demoMembers,
    { displayName: "Kieu Tien", avatarColor: "sky" },
    { displayName: "Alex Nguyen", avatarColor: "wine" },
];

export const demoPeopleByName = new Map(demoPeople.map((person) => [person.displayName, person]));

export const sampleWorkspaces = [
    { slug: "devsphere", name: "DevSphere", createdBy: "Kieu Tien", role: "Owner", status: "ACTIVE" },
    { slug: "client-portal", name: "Client Portal", createdBy: "Linh Pham", role: "Member", status: "ACTIVE" },
    {
        slug: "engineering-tools",
        name: "Engineering Tools",
        createdBy: "Kieu Tien",
        role: "Owner",
        status: "SETUP_INCOMPLETE",
        members: demoMembers,
    },
    { slug: "design-library", name: "Design Library", createdBy: "Minh Tran", role: "Member", status: "ACTIVE" },
    { slug: "release-hub", name: "Release Hub", createdBy: "Kieu Tien", role: "Owner", status: "ACTIVE" },
    { slug: "qa-lab", name: "QA Lab", createdBy: "Alex Nguyen", role: "Member", status: "ACTIVE" },
];

const developerDemoMember = { ...demoMembers[1], email: "minh.dev@example.com", projectRole: "Developer" };
export const dependencyDemoDeveloperEmail = developerDemoMember.email;
const developerDemoWorkspace = {
    slug: "devsphere-dev-demo",
    name: "DevSphere Developer Demo",
    createdBy: "Kieu Tien",
    role: "Member",
    status: "ACTIVE",
    isSampleProject: true,
    members: [developerDemoMember],
};

const sampleProjectKeys = {
    devsphere: "DS",
    [developerDemoWorkspace.slug]: "DS",
    "client-portal": "CP",
    "design-library": "DL",
    "release-hub": "RH",
    "qa-lab": "QA",
};

export function sampleProject(slug) {
    const workspace = slug === developerDemoWorkspace.slug ? developerDemoWorkspace
        : sampleWorkspaces.find((item) => item.slug === slug && item.status === "ACTIVE");
    if (!workspace) return null;
    return {
        name: workspace.name,
        projectKey: sampleProjectKeys[slug],
        status: "PLANNING",
        pmAssignment: { displayName: workspace.createdBy, status: "ACCEPTED" },
    };
}

export const workspaceStorageKey = "devsphere.demo.shared-workspaces";
const invitationLifetime = 7 * 24 * 60 * 60 * 1000;
export const projectRoles = ["Developer", "Client", "Viewer"];
const sampleProjectMembers = [
    { email: "an.member@example.com", displayName: "An Nguyen", avatarColor: "sky", projectRole: "Developer" },
    { email: "minh.member@example.com", displayName: "Minh Tran", avatarColor: "amber", projectRole: "Developer" },
    { email: "mai.member@example.com", displayName: "Mai Le", avatarColor: "wine", projectRole: "Client" },
    { email: "bao.member@example.com", displayName: "Bao Pham", avatarColor: "navy", projectRole: "Viewer" },
];
const sampleProjectInvitations = [
    { email: "an.invite@example.com", role: "Developer", status: "PENDING", days: 2 },
    { email: "bao.invite@example.com", role: "Viewer", status: "PENDING", days: 4 },
    { email: "chi.invite@example.com", role: "Client", status: "PENDING", days: 6 },
    { email: "duy.invite@example.com", role: "Developer", status: "DECLINED", days: 2 },
    { email: "ha.invite@example.com", role: "Viewer", status: "REVOKED", days: 3 },
    { email: "linh.invite@example.com", role: "Client", status: "PENDING", days: -1 },
    { email: "mai.invite@example.com", role: "Developer", status: "ACCEPTED", days: 4 },
    { email: "nam.invite@example.com", role: "Developer", status: "PENDING", days: 7 },
];

function emailKey(email) {
    return email.trim().toLowerCase();
}

function sharedWorkspaces() {
    return readDemoValue(workspaceStorageKey, true) ?? [];
}

function isRetiredBoardDemo({ workspace, project }) {
    return workspace.slug === "board-ui-demo" && workspace.ownerEmail === "board.pm@example.com" && project?.projectKey === "BD";
}

function updateWorkspaces(change) {
    function commit() {
        const records = sharedWorkspaces();
        change(records);
        writeDemoValue(workspaceStorageKey, records, true);
        if (JSON.stringify(sharedWorkspaces()) !== JSON.stringify(records)) {
            throw new Error("Could not save this change in browser storage.");
        }
        window.dispatchEvent(new Event(workspaceStorageKey));
    }

    return navigator.locks ? navigator.locks.request(workspaceStorageKey, commit) : Promise.resolve().then(commit);
}

function legacyWorkspaces(userEmail) {
    const fallback = userEmail === developerDemoMember.email ? [developerDemoWorkspace] : sampleWorkspaces;
    return readDemoValue(`devsphere.demo.workspaces:${userEmail}`) ?? fallback;
}

function legacyProject(userEmail, slug) {
    return readDemoValue(`devsphere.demo.project:${userEmail}:${slug}`);
}

function workspaceMember(record, email) {
    return record.members.find((person) => person.email === email && person.status === "ACTIVE");
}

function memberIdentity(user, role) {
    const email = emailKey(user.email);
    return { id: email, email, displayName: user.displayName || email, avatarColor: user.avatarColor, role, status: "ACTIVE" };
}

export function workspaceList(userEmail) {
    const email = emailKey(userEmail);
    const records = sharedWorkspaces();
    const visible = records.flatMap((record) => {
        if (isRetiredBoardDemo(record)) return [];
        const person = workspaceMember(record, email);
        return person ? [{ ...record.workspace, role: person.role, members: record.members,
            projectRole: projectMemberRole(record.project, person) }] : [];
    });
    return [...visible.reverse(), ...legacyWorkspaces(userEmail).filter(({ slug }) =>
        !records.some(({ workspace }) => workspace.slug === slug))];
}

export function workspaceSlugInUse(slug) {
    return slug === developerDemoWorkspace.slug || sampleWorkspaces.some((workspace) => workspace.slug === slug)
        || sharedWorkspaces().some(({ workspace }) => workspace.slug === slug);
}

export function createDemoWorkspace(user, workspace) {
    return updateWorkspaces((records) => {
        if (workspaceSlugInUse(workspace.slug)
            || legacyWorkspaces(user.email).some(({ slug }) => slug === workspace.slug)) {
            throw new Error("This workspace URL is already in use.");
        }
        records.push({
            workspace: { ...workspace, ownerEmail: emailKey(user.email), createdBy: user.displayName || user.email, status: "SETUP_INCOMPLETE" },
            members: [memberIdentity(user, "Owner")],
        });
    });
}

function ownedWorkspace(records, user, slug) {
    const email = emailKey(user.email);
    const record = records.find(({ workspace }) => workspace.slug === slug);
    if (record?.workspace.ownerEmail === email) return record;
    const legacy = legacyWorkspaces(user.email).find((workspace) => workspace.slug === slug);
    if (record || legacy?.role !== "Owner") throw new Error("Only the workspace owner can make this change.");

    const savedProject = legacyProject(user.email, slug);
    const project = savedProject ?? sampleProject(slug);
    const imported = {
        workspace: {
            ...legacy,
            ownerEmail: email,
            projectStorageEmail: user.email,
            createdBy: legacy.createdBy === "You" ? user.displayName || email : legacy.createdBy,
            isSampleProject: !savedProject && slug === "devsphere",
        },
        members: [memberIdentity(user, "Owner"), ...(legacy.members ?? []).filter((member) => member.email !== email)],
        project,
    };
    if (project?.pmAssignment?.status === "ACCEPTED"
        && (!project.pmAssignment.userId || project.pmAssignment.userId === user.id)) {
        imported.project = { ...project, pmAssignment: { ...project.pmAssignment, email } };
    } else if (project?.pmAssignment?.status === "PENDING") {
        const candidate = imported.members.find(({ id }) => id === project.pmAssignment.userId);
        if (candidate?.email) {
            imported.project = {
                ...project,
                pmAssignment: { ...project.pmAssignment, email: candidate.email, id: crypto.randomUUID(), assignedBy: user.displayName || email },
            };
        }
    }
    const projectKeys = ["requirements", "backlog", "sprints"].map((name) => `devsphere.demo.${name}:${user.email}:${slug}`);
    projectKeys.push(`devsphere.demo.backlog:${user.email}:${slug}:lastSequence`);
    for (const key of projectKeys) {
        const previous = readDemoValue(key);
        if (previous !== null && readDemoValue(key, true) === null) writeDemoValue(key, previous, true);
    }
    records.push(imported);
    return imported;
}

export function readProject(userEmail, slug) {
    const record = sharedWorkspaces().find(({ workspace }) => workspace.slug === slug);
    if (record) return workspaceMember(record, emailKey(userEmail)) ? record.project ?? null : null;
    return legacyProject(userEmail, slug);
}

export function createDemoProject(user, slug, details) {
    return updateWorkspaces((records) => {
        const record = ownedWorkspace(records, user, slug);
        record.project ??= { ...details, status: "PLANNING" };
    });
}

export function restoreDemoPmAssignment(user, slug) {
    return updateWorkspaces((records) => {
        const { project } = ownedWorkspace(records, user, slug);
        const pending = pendingProjectManager(project);
        if (pending && !pending.id) project.pmAssignment = null;
    });
}

export function invitationStatus(invitation) {
    return invitation.status === "PENDING" && invitation.expiresAt <= Date.now() ? "EXPIRED" : invitation.status;
}

export function isProjectManager(project, workspace, user) {
    const manager = project?.pmAssignment;
    return manager?.status === "ACCEPTED" && (manager.email
        ? manager.email === emailKey(user.email)
        : workspace?.role === "Owner" && (!manager.userId || manager.userId === user.id));
}

function managedProject(records, user, slug) {
    const record = records.find(({ workspace }) => workspace.slug === slug) ?? ownedWorkspace(records, user, slug);
    const member = workspaceMember(record, emailKey(user.email));
    if (!member || record.workspace.status !== "ACTIVE" || !isProjectManager(record.project, member, user)) {
        throw new Error("Only the project manager can manage project members.");
    }
    return record;
}

export function shareDevSphereDependencyDemo(user) {
    return updateWorkspaces((records) => {
        const record = managedProject(records, user, "devsphere");
        if (!record.workspace.isSampleProject || record.members.some(({ email }) => email === dependencyDemoDeveloperEmail)) return;
        const takenNames = new Set(record.members.map(({ displayName }) => displayName));
        const displayName = [developerDemoMember.displayName, "Minh (Demo Dev)", dependencyDemoDeveloperEmail]
            .find((name) => !takenNames.has(name));
        if (!displayName) return;
        record.members.push({
            ...memberIdentity({ ...developerDemoMember, displayName }, "Member"),
            projectRole: "Developer",
        });
    });
}

export function projectInvitations(user, slug) {
    const record = sharedWorkspaces().find(({ workspace }) => workspace.slug === slug);
    const member = record && workspaceMember(record, emailKey(user.email));
    return member && isProjectManager(record.project, member, user) ? record.projectInvitations ?? [] : [];
}

export function receivedProjectInvitations(userEmail) {
    const email = emailKey(userEmail);
    return sharedWorkspaces().flatMap((record) =>
        (record.projectInvitations ?? [])
            .filter((invite) => invite.email === email && (invite.status !== "ACCEPTED" || workspaceMember(record, email)))
            .map((invite) => ({
                ...invite, status: invitationStatus(invite), workspace: record.project.name, slug: record.workspace.slug, shared: true,
            }))
    ).reverse();
}

export function projectMemberRole(project, member) {
    const manager = project?.pmAssignment;
    const isManager = manager?.status === "ACCEPTED" && (manager.email
        ? manager.email === member.email
        : manager.userId ? manager.userId === member.id : manager.displayName === member.displayName);
    return isManager ? "PM" : member.projectRole ?? "Viewer";
}

export function loadSampleProjectMembers(user, slug) {
    return updateWorkspaces((records) => {
        const record = managedProject(records, user, slug);
        if (record.workspace.sampleMembersLoaded) return;
        const existingEmails = new Set(record.members.filter((member) => member.email).map((member) => emailKey(member.email)));
        for (const invite of record.projectInvitations ?? []) {
            if (invitationStatus(invite) === "PENDING") existingEmails.add(invite.email);
        }
        for (const sample of sampleProjectMembers) {
            if (!existingEmails.has(sample.email)) {
                record.members.push({ ...memberIdentity(sample, "Member"), projectRole: sample.projectRole });
            }
        }
        record.workspace.sampleMembersLoaded = true;
    });
}

export function inviteProjectMember(user, slug, recipient, role) {
    return updateWorkspaces((records) => {
        const record = managedProject(records, user, slug);
        const email = emailKey(recipient);
        if (!projectRoles.includes(role)) throw new Error("Choose a valid project role.");
        if (workspaceMember(record, email)) throw new Error("This email already belongs to a project member.");
        record.projectInvitations ??= [];
        if (record.projectInvitations.some((invite) => invite.email === email && invitationStatus(invite) === "PENDING")) {
            throw new Error("This email already has a pending invitation.");
        }
        record.projectInvitations.push({
            id: crypto.randomUUID(),
            email,
            role,
            inviter: user.displayName || user.email,
            status: "PENDING",
            expiresAt: Date.now() + invitationLifetime,
        });
    });
}

export function loadSampleProjectInvitations(user, slug) {
    return updateWorkspaces((records) => {
        const record = managedProject(records, user, slug);
        if (record.workspace.sampleInvitationsLoaded || record.projectInvitations?.length) return;
        record.projectInvitations = [];
        const now = Date.now();
        for (const { days, ...invite } of sampleProjectInvitations) {
            if (workspaceMember(record, invite.email)) continue;
            record.projectInvitations.push({
                ...invite,
                id: crypto.randomUUID(),
                inviter: user.displayName || user.email,
                expiresAt: now + days * 86400000,
            });
        }
        record.workspace.sampleInvitationsLoaded = true;
    });
}

export function revokeProjectInvitation(user, slug, id) {
    return updateWorkspaces((records) => {
        const record = managedProject(records, user, slug);
        const invite = record.projectInvitations?.find((item) => item.id === id);
        if (!invite || invitationStatus(invite) !== "PENDING") throw new Error("This invitation is no longer pending.");
        invite.status = "REVOKED";
    });
}

export function respondToProjectInvitation(user, slug, id, accept) {
    return updateWorkspaces((records) => {
        const record = records.find(({ workspace }) => workspace.slug === slug);
        const email = emailKey(user.email);
        const invite = record?.projectInvitations?.find((item) => item.id === id && item.email === email);
        if (!invite || invitationStatus(invite) !== "PENDING") throw new Error("This invitation is no longer available.");
        if (accept && !workspaceMember(record, email)) {
            record.members.push({ ...memberIdentity(user, "Member"), projectRole: invite.role });
        }
        invite.status = accept ? "ACCEPTED" : "DECLINED";
    });
}

export function manageProjectMember(user, slug, memberId, action, role) {
    return updateWorkspaces((records) => {
        const record = managedProject(records, user, slug);
        const member = record.members.find(({ id, status }) => id === memberId && status === "ACTIVE");
        if (!member || projectMemberRole(record.project, member) === "PM") {
            throw new Error("The project manager cannot be changed here.");
        }
        if (action === "remove") {
            if (member.role === "Owner") throw new Error("The workspace owner keeps access to the project.");
            record.members = record.members.filter(({ id }) => id !== memberId);
        } else if (projectRoles.includes(role)) {
            member.projectRole = role;
        } else {
            throw new Error("Choose a valid project role.");
        }
    });
}

export function pendingProjectManager(project) {
    return project?.pendingPmAssignment ?? (project?.pmAssignment?.status === "PENDING" ? project.pmAssignment : null);
}

export function proposeProjectManager(user, slug, recipient, self = false) {
    return updateWorkspaces((records) => {
        const record = ownedWorkspace(records, user, slug);
        const { project } = record;
        if (!project) throw new Error("Create the project before assigning its manager.");
        const email = emailKey(self ? user.email : recipient);
        const candidate = workspaceMember(record, email);
        if (!self && email === record.workspace.ownerEmail) throw new Error("Select Assign myself to become the PM.");
        if (pendingProjectManager(project)) throw new Error("A PM assignment is already pending.");
        if (project.pmAssignment?.email === email && project.pmAssignment.status === "ACCEPTED") {
            throw new Error("This member is already the project manager.");
        }
        const assignment = {
            id: crypto.randomUUID(),
            userId: candidate?.id ?? email,
            email,
            displayName: candidate?.displayName ?? email,
            assignedBy: user.displayName || user.email,
            status: self ? "ACCEPTED" : "PENDING",
        };
        project.lastPmResponse = null;
        if (self) {
            project.pmAssignment = assignment;
            record.workspace.status = "ACTIVE";
        } else {
            project.pendingPmAssignment = assignment;
        }
    });
}

export function receivedPmAssignments(userEmail) {
    const email = emailKey(userEmail);
    return sharedWorkspaces().flatMap((record) => {
        const { project, workspace } = record;
        const pending = pendingProjectManager(project);
        const assignment = [pending, project?.pmAssignment, project?.lastPmResponse]
            .find((item) => item?.email === email && item.id);
        if (!assignment || (assignment.status === "ACCEPTED" && !workspaceMember(record, email))) return [];
        return [{ ...assignment, slug: workspace.slug, projectName: project.name, projectKey: project.projectKey }];
    });
}

export function respondToPmAssignment(user, slug, id, accept) {
    return updateWorkspaces((records) => {
        const record = records.find(({ workspace }) => workspace.slug === slug);
        const pending = pendingProjectManager(record?.project);
        const email = emailKey(user.email);
        if (!pending || pending.id !== id || pending.email !== email) {
            throw new Error("This PM assignment is no longer available.");
        }
        const { project } = record;
        const response = { ...pending, status: accept ? "ACCEPTED" : "DECLINED" };
        project.pendingPmAssignment = null;
        if (accept) {
            const member = workspaceMember(record, email) ?? memberIdentity(user, "Member");
            if (!workspaceMember(record, email)) record.members.push(member);
            project.pmAssignment = { ...response, userId: member.id, displayName: member.displayName };
            record.workspace.status = "ACTIVE";
        } else {
            project.lastPmResponse = response;
            if (project.pmAssignment?.status === "PENDING") project.pmAssignment = null;
        }
    });
}
