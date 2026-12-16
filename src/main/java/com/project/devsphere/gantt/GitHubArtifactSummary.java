package com.project.devsphere.gantt;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Locale;
import java.util.zip.ZipInputStream;
import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamException;
import tools.jackson.databind.json.JsonMapper;

final class GitHubArtifactSummary {
    static final int MAX_ZIP = 4 * 1024 * 1024;
    private static final int MAX_EXPANDED = 8 * 1024 * 1024;
    private static final JsonMapper JSON = JsonMapper.builder().build();
    record Summary(Long tests, long failures, long errors, long skipped, Long linesCovered, Long linesMissed,
                   Long lintErrors, Long lintWarnings, Long checkstyleFindings, Long spotbugsFindings, Long semgrepFindings) {
        Summary(Long tests, long failures, long errors, long skipped, Long linesCovered, Long linesMissed) {
            this(tests, failures, errors, skipped, linesCovered, linesMissed, null, null);
        }
        Summary(Long tests, long failures, long errors, long skipped, Long linesCovered, Long linesMissed,
                Long lintErrors, Long lintWarnings) {
            this(tests, failures, errors, skipped, linesCovered, linesMissed, lintErrors, lintWarnings, null, null, null);
        }
    }

    private GitHubArtifactSummary() {}

    static Summary read(byte[] bytes) throws IOException {
        if (bytes.length > MAX_ZIP) throw new IOException("Artifact exceeds size limit");
        var factory = XMLInputFactory.newFactory();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
        long[] totals = new long[6];
        boolean tests = false;
        boolean coverage = false;
        Long lintErrors = null;
        Long lintWarnings = null;
        Long checkstyle = null, spotbugs = null, semgrep = null;
        int remaining = MAX_EXPANDED;
        try (var zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            for (int entryNumber = 0; ; entryNumber++) {
                var entry = zip.getNextEntry();
                if (entry == null) break;
                if (entryNumber == 256) throw new IOException("Too many artifact entries");
                byte[] entryBytes = zip.readNBytes(remaining + 1);
                remaining -= entryBytes.length;
                if (remaining < 0) throw new IOException("Expanded report exceeds size limit");
                if (entry.isDirectory()) continue;
                String filename = entry.getName().toLowerCase(Locale.ROOT);
                if (filename.equals("semgrep.json") || filename.endsWith("/semgrep.json")) {
                    try {
                        var results = JSON.readTree(entryBytes).path("results");
                        if (results.isArray()) semgrep = (long) results.size();
                    } catch (tools.jackson.core.JacksonException ignored) { }
                    continue;
                }
                if (filename.equals("eslint.json") || filename.endsWith("/eslint.json")) {
                    try {
                        var report = JSON.readTree(entryBytes);
                        if (report.isArray()) {
                            lintErrors = 0L;
                            lintWarnings = 0L;
                            for (var file : report) {
                                lintErrors += number(file.path("errorCount").asText(""));
                                lintWarnings += number(file.path("warningCount").asText(""));
                            }
                        }
                    } catch (tools.jackson.core.JacksonException ignored) {
                        // Malformed lint output has no summary.
                    }
                    continue;
                }
                if (!filename.endsWith(".xml")) continue;
                try {
                    var values = readXml(factory, entryBytes);
                    if (values == null) continue;
                    tests |= values.tests() != null;
                    coverage |= values.linesCovered() != null;
                    totals[0] += values.tests() == null ? 0 : values.tests();
                    totals[1] += values.failures();
                    totals[2] += values.errors();
                    totals[3] += values.skipped();
                    totals[4] += values.linesCovered() == null ? 0 : values.linesCovered();
                    totals[5] += values.linesMissed() == null ? 0 : values.linesMissed();
                    if (values.checkstyleFindings() != null) checkstyle = (checkstyle == null ? 0 : checkstyle) + values.checkstyleFindings();
                    if (values.spotbugsFindings() != null) spotbugs = (spotbugs == null ? 0 : spotbugs) + values.spotbugsFindings();
                } catch (XMLStreamException ignored) {
                    // Unrecognized or invalid XML remains available as the original artifact on GitHub.
                }
            }
        }
        return new Summary(tests ? totals[0] : null, totals[1], totals[2], totals[3], coverage ? totals[4] : null, coverage ? totals[5] : null,
                lintErrors, lintWarnings, checkstyle, spotbugs, semgrep);
    }

    private static Summary readXml(XMLInputFactory factory, byte[] bytes) throws XMLStreamException {
        var xml = factory.createXMLStreamReader(new ByteArrayInputStream(bytes));
        try {
            String root = "";
            int depth = 0;
            int countingDepth = 0;
            Long tests = null;
            long failures = 0, errors = 0, skipped = 0;
            Long covered = null, missed = null;
            long qualityFindings = 0;
            while (xml.hasNext()) {
                switch (xml.next()) {
                    case XMLStreamConstants.START_ELEMENT -> {
                        depth++;
                        String name = xml.getLocalName();
                        if (depth == 1) root = name;
                        if (("checkstyle".equals(root) && depth == 3 && "error".equals(name))
                                || ("BugCollection".equals(root) && depth == 2 && "BugInstance".equals(name))) qualityFindings++;
                        if ((root.equals("testsuite") || root.equals("testsuites")) && countingDepth == 0
                                && (name.equals("testsuite") || name.equals("testsuites")) && xml.getAttributeValue(null, "tests") != null) {
                            countingDepth = depth;
                            tests = (tests == null ? 0 : tests) + number(xml.getAttributeValue(null, "tests"));
                            failures += number(xml.getAttributeValue(null, "failures"));
                            errors += number(xml.getAttributeValue(null, "errors"));
                            skipped += number(xml.getAttributeValue(null, "skipped"));
                        }
                        if (root.equals("report") && depth == 2 && name.equals("counter") && "LINE".equals(xml.getAttributeValue(null, "type"))) {
                            covered = number(xml.getAttributeValue(null, "covered"));
                            missed = number(xml.getAttributeValue(null, "missed"));
                        }
                        if (root.equals("coverage") && depth == 1 && xml.getAttributeValue(null, "lines-valid") != null) {
                            covered = number(xml.getAttributeValue(null, "lines-covered"));
                            missed = Math.max(0, number(xml.getAttributeValue(null, "lines-valid")) - covered);
                        }
                    }
                    case XMLStreamConstants.END_ELEMENT -> { if (depth-- == countingDepth) countingDepth = 0; }
                    default -> { }
                }
            }
            if ("checkstyle".equals(root) || "BugCollection".equals(root)) {
                return new Summary(null, 0, 0, 0, null, null, null, null,
                        "checkstyle".equals(root) ? qualityFindings : null, "BugCollection".equals(root) ? qualityFindings : null, null);
            }
            return tests == null && covered == null ? null : new Summary(tests, failures, errors, skipped, covered, missed, null, null);
        } finally {
            xml.close();
        }
    }

    private static long number(String value) {
        try { return Math.clamp(Long.parseLong(value), 0, 1_000_000_000L); }
        catch (NumberFormatException failure) { return 0; }
    }
}
