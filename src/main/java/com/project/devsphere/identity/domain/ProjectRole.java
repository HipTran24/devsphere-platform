package com.project.devsphere.identity.domain;

import java.util.Set;

public enum ProjectRole {
    PM,
    DEVELOPER,
    CLIENT,
    VIEWER,
    PO,
    QA,
    BA,
    SCRUM_MASTER;

    public static final Set<ProjectRole> INTERNAL = Set.of(PM, DEVELOPER, VIEWER, PO, QA, BA, SCRUM_MASTER);
}
