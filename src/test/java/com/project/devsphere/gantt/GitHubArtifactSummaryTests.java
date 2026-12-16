package com.project.devsphere.gantt;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;

class GitHubArtifactSummaryTests {
    @Test
    void readsJUnitAndJacocoWithoutCountingNestedTotalsTwice() throws Exception {
        var result = GitHubArtifactSummary.read(archive(Map.of(
                "test-results/TEST-unit.xml", """
                        <testsuites tests="5" failures="1" errors="1" skipped="1">
                            <testsuite tests="5" failures="1" errors="1" skipped="1"/>
                        </testsuites>
                        """,
                "coverage/jacoco.xml", """
                        <!DOCTYPE report SYSTEM "https://example.invalid/report.dtd">
                        <report><package><counter type="LINE" covered="5" missed="4"/></package>
                            <counter type="LINE" covered="12" missed="8"/></report>
                        """)));
        assertEquals(new GitHubArtifactSummary.Summary(5L, 1, 1, 1, 12L, 8L), result);
    }

    @Test
    void rejectsArchivesThatExpandPastTheReadLimit() throws Exception {
        byte[] compressed = archive(Map.of("large.xml", " ".repeat(8 * 1024 * 1024 + 1)));
        assertThrows(IOException.class, () -> GitHubArtifactSummary.read(compressed));
    }

    @Test
    void countsLintFindingsWithoutTreatingThemAsTests() throws Exception {
        var result = GitHubArtifactSummary.read(archive(Map.of("eslint.json", """
                [{"errorCount":1,"warningCount":2},{"errorCount":0,"warningCount":3}]
                """)));
        assertEquals(new GitHubArtifactSummary.Summary(null, 0, 0, 0, null, null, 1L, 5L), result);
    }

    private static byte[] archive(Map<String, String> entries) throws IOException {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            for (var entry : entries.entrySet()) {
                zip.putNextEntry(new ZipEntry(entry.getKey()));
                zip.write(entry.getValue().getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        return bytes.toByteArray();
    }
}
