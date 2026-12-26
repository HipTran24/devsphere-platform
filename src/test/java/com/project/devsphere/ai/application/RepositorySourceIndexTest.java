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
