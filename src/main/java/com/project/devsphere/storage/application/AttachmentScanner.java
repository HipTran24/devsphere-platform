package com.project.devsphere.storage.application;

@FunctionalInterface
public interface AttachmentScanner {
    /** Only an explicit clean verdict permits publication. Outages must throw. */
    boolean isClean(byte[] content);
}
