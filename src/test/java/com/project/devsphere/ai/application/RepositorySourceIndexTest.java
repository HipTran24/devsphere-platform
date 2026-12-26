package com.project.devsphere.ai.application;

import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.assertj.core.api.Assertions.assertThat;

class RepositorySourceIndexTest {
    @Test
    void searchesByContentOutsideKnownPathsAndPreservesLineReferences() throws Exception {
        var files = new LinkedHashMap<String, String>();
        for (int n = 0; n < 30; n++) files.put("src/module" + n + ".java", "class Module" + n + " {}");
        files.put("worker/UnknownFile.py", "import json\n\ndef dispatch_invoice_queue():\n    return True");
        var index = RepositorySourceIndex.read(zip(files));

        assertThat(index.indexedFiles()).isEqualTo(31);
        assertThat(index.find("Where is dispatch_invoice_queue called?"))
                .singleElement().satisfies(excerpt -> {
                    assertThat(excerpt.path()).isEqualTo("worker/UnknownFile.py");
                    assertThat(excerpt.startLine()).isEqualTo(1);
                    assertThat(excerpt.endLine()).isEqualTo(4);
                    assertThat(excerpt.text()).contains("def dispatch_invoice_queue()");
                });
    }

    @Test
    void excludesPrivateAndGeneratedFilesAndPreservesRedactedLineNumbers() throws Exception {
        var index = RepositorySourceIndex.read(zip(Map.of(
                ".env", "SECRET=hidden",
                "node_modules/package/index.js", "thirdParty()",
                "build/artifact", "binary\u0000data",
                "src/Gateway.java", "class Gateway {\nString secret = \"test-only-marker\";\nvoid connect() {}\n}")));
        assertThat(index.indexedFiles()).isEqualTo(1);
        assertThat(index.omittedFiles()).isEqualTo(3);
        var entry = index.find("Gateway.java").getFirst();
        assertThat(entry.text()).contains("[redacted]\nvoid connect()").doesNotContain("test-only-marker");
        assertThat(entry.endLine()).isEqualTo(4);
    }

    @Test
    void relatesUniqueDefinitionsAcrossFilesAndExplainsExclusions() throws Exception {
        var index = RepositorySourceIndex.read(zip(Map.of(
                "src/Runner.ts", "export const dispatch = () => issueInvoice();",
                "src/Billing.ts", "export function issueInvoice() { return 5; }",
                "src/Runner.test.ts", "dispatch(); // issueInvoice()",
                "src/large.ts", "A".repeat(512 * 1024 + 1),
                "src/pointer.txt", "version https://git-lfs.github.com/spec/v1\noid sha256:abc",
                ".env.local", "PRIVATE=true")));
        assertThat(index.indexedFiles()).isEqualTo(3);
        assertThat(index.graph().testFiles()).isEqualTo(1);
        assertThat(index.graph().links()).isEqualTo(2);
        assertThat(index.graph().exclusions()).containsEntry("oversized",1).containsEntry("excludedPath",1);
        assertThat(index.find("src/Runner.ts")).extracting(RepositorySourceIndex.Excerpt::path)
                .contains("src/Billing.ts", "src/Runner.test.ts");
    }

    @Test
    void ambiguousAndQuotedReferencesAreNotReportedAsKnownEdges() throws Exception {
        var index = RepositorySourceIndex.read(zip(Map.of(
                "shared/a.py", "def handle(): pass",
                "shared/b.py", "def handle(): pass",
                "shared/c.py", "def uniqueCall(): pass",
                "main.py", "handle()\nprint('uniqueCall')\n# uniqueCall()")));
        assertThat(index.graph().symbols()).isEqualTo(3);
        assertThat(index.graph().links()).isZero();
    }

    @Test
    void projectReviewReportsReciprocalReferencesAndSamplesMultipleFolders() throws Exception {
        var index = RepositorySourceIndex.read(zip(Map.of(
                "server/Order.java", "class Order { Billing delegate; }",
                "client/Billing.java", "class Billing { Order order; }",
                "README.md", "Project review")));
        assertThat(index.graph().overview().get("structure").toString()).contains("possibleReciprocalPairs=1");
        assertThat(index.find("architecture review")).extracting(RepositorySourceIndex.Excerpt::path)
                .contains("server/Order.java", "client/Billing.java");
    }

    static byte[] zip(Map<String, String> files) throws IOException {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            for (var file : files.entrySet()) {
                zip.putNextEntry(new ZipEntry("repository-deadbeef/" + file.getKey()));
                zip.write(file.getValue().getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        return bytes.toByteArray();
    }
}
