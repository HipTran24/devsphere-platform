export const sampleRequirements = [
    {
        id: "sample-workspace-invitations",
        versions: [
            {
                title: "Workspace invitations",
                description: "A Workspace Owner can invite a teammate by email.",
                acceptanceSummary: "The recipient can accept the invitation and open the Workspace.",
            },
            {
                title: "Workspace invitations",
                description: "A Workspace Owner can invite a teammate by email. Pending invitations appear on the recipient's Workspace Home.",
                acceptanceSummary: "The recipient can accept or decline a pending invitation. An expired invitation cannot grant Workspace access.",
                changeReason: "Clarify how recipients decline invitations and what happens after expiry.",
            },
        ],
    },
    {
        id: "sample-email-verification",
        versions: [{
            title: "Email verification",
            description: "New users verify their email address with a one-time code after signing up.",
            acceptanceSummary: "A valid code verifies the account. An incorrect or expired code shows an inline error.",
        }],
    },
    {
        id: "sample-project-setup",
        versions: [{
            title: "Project setup and PM assignment",
            description: "The Workspace Owner sets the project objective, planned start and committed deadline, then assigns a Project Manager.",
            acceptanceSummary: "Each Workspace has one Project. An assigned member becomes PM after accepting, and the Project remains in Planning until activation.",
        }],
    },
    {
        id: "sample-backlog",
        versions: [{
            title: "Backlog hierarchy",
            description: "The PM organizes project work into epics, stories, tasks and subtasks.",
            acceptanceSummary: "The Backlog shows parent and child items in a tree, and the PM can open a task to view its details.",
        }],
    },
];
