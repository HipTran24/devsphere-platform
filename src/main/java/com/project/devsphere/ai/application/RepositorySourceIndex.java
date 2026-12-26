package com.project.devsphere.ai.application;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.HashSet;
import java.util.regex.Pattern;
import java.util.zip.ZipInputStream;

/** A read-only snapshot of eligible UTF-8 files. Nothing is extracted to disk. */
final class RepositorySourceIndex {
    private static final int MAX_FILE_BYTES = 512 * 1024;
    private static final int MAX_EXPANDED_BYTES = 48 * 1024 * 1024;
    private static final int MAX_INDEX_CHARS = 12 * 1024 * 1024;
    private static final int MAX_ENTRIES = 12_000;
    private static final int MAX_EXCERPTS = 14;
    private static final int MAX_EXCERPT_CHARS = 2_000;
    private static final Set<String> GENERATED = Set.of("node_modules", ".git", ".next", "target", "dist", "vendor",
            "coverage", ".venv", "__pycache__", ".gradle", "bower_components", ".cache");
    private static final Set<String> PRIVATE = Set.of("secrets", "credentials", ".ssh", ".aws", ".gnupg");
    private static final Pattern PRIVATE_FILE = Pattern.compile(
            "(?i)(?:^\\.env(?:\\..*)?$|^id_(?:rsa|ed25519)(?:\\..*)?$|^\\.?(?:npmrc|netrc|pypirc)$|"
            + ".*\\.(?:pem|key|p12|pfx|jks|keystore|kdbx)$|^(?:credentials|secrets)(?:\\..*)?$)");
    private static final Pattern TERM = Pattern.compile("[\\p{L}\\p{N}_-]{3,80}");
    private static final Set<String> COMMON = Set.of("the", "and", "how", "where", "from", "which", "file", "source",
            "code", "repo", "project", "what", "this", "that", "nào", "trong", "của", "được", "giải", "thích");
    private static final Pattern CREDENTIAL = Pattern.compile(
            "(?i)-----BEGIN .*PRIVATE KEY|(?:xox[baprs]-|AIza|rk_live_|sk_live_)[\\w-]{10,}");

    record Excerpt(String path, int startLine, int endLine, String text) {}
    record SourceFile(String path, String text, String lowerPath, String lowerText) {}
    private record Match(SourceFile file, int score, int anchor) {}

    private final List<SourceFile> files;
    private final RepositoryGraph graph;

    private RepositorySourceIndex(List<SourceFile> files, Map<String, Integer> exclusions) {
        this.files = List.copyOf(files);
        this.graph = RepositoryGraph.build(files, Map.copyOf(exclusions));
    }

    static RepositorySourceIndex read(byte[] archive) {
        var files = new ArrayList<SourceFile>();
        int expanded = 0;
        int chars = 0;
        int entries = 0;
        var exclusions = new LinkedHashMap<String, Integer>();
        byte[] buffer = new byte[8192];
        try (var zip = new ZipInputStream(new ByteArrayInputStream(archive))) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                if (++entries > MAX_ENTRIES) throw tooLarge();
                if (entry.isDirectory()) continue;
                String path = relativePath(entry.getName());
                boolean eligible = path != null;
                var file = eligible ? new java.io.ByteArrayOutputStream() : null;
                int fileSize = 0;
                for (int read; (read = zip.read(buffer)) != -1;) {
                    expanded += read;
                    fileSize += read;
                    if (expanded > MAX_EXPANDED_BYTES) throw tooLarge();
                    if (file != null && fileSize <= MAX_FILE_BYTES) file.write(buffer, 0, read);
                }
                if (file == null || fileSize > MAX_FILE_BYTES) {
                    exclusions.merge(file == null ? "excludedPath" : "oversized", 1, Integer::sum);
                    continue;
                }
                String text = decode(file.toByteArray());
                if (text == null || text.isBlank()) {
                    exclusions.merge(text == null ? "binaryOrSensitive" : "empty", 1, Integer::sum);
                    continue;
                }
                chars += text.length();
                if (chars > MAX_INDEX_CHARS) throw tooLarge();
                files.add(new SourceFile(path, text, path.toLowerCase(Locale.ROOT), text.toLowerCase(Locale.ROOT)));
            }
        } catch (IOException ex) {
            throw AiException.unprocessable("SOURCE_ARCHIVE_INVALID", "Could not read the repository archive.");
        }
        if (files.isEmpty()) throw AiException.unprocessable("SOURCE_EMPTY", "The repository contains no readable source.");
        return new RepositorySourceIndex(files, exclusions);
    }

    private static AiException tooLarge() {
        return AiException.unprocessable("SOURCE_TOO_LARGE", "The repository exceeds the current source analysis limit.");
    }

    private static String relativePath(String archivePath) {
        int root = archivePath.indexOf('/');
        if (root < 0 || root == archivePath.length() - 1 || archivePath.length() > 500
                || archivePath.indexOf('\\') >= 0 || archivePath.codePoints().anyMatch(Character::isISOControl)) return null;
        String path = archivePath.substring(root + 1);
        if (!path.equals(ProjectAiContext.redactSensitive(path))) return null;
        String[] parts = path.toLowerCase(Locale.ROOT).split("/", -1);
        for (String part : parts) {
            if (part.isBlank() || part.equals("..") || part.equals(".") || GENERATED.contains(part) || PRIVATE.contains(part)) {
                return null;
            }
        }
        String name = parts[parts.length - 1];
        if (PRIVATE_FILE.matcher(name).matches() || name.endsWith(".lock") || name.endsWith(".min.js")
                || name.equals("package-lock.json") || name.equals("pnpm-lock.yaml")) return null;
        return path;
    }

    private static String decode(byte[] bytes) {
        for (byte value : bytes) if (value == 0) return null;
        try {
            String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
            if (CREDENTIAL.matcher(text).find() || text.startsWith("version https://git-lfs.github.com/spec/v1")) return null;
            var safe = new StringBuilder(text.length());
            text.lines().forEach(line -> safe.append(ProjectAiContext.redactSensitive(line)).append('\n'));
            return safe.toString();
        } catch (CharacterCodingException ex) {
            return null;
        }
    }

    RepositoryGraph graph() { return graph; }
    int indexedFiles() { return files.size(); }
    int omittedFiles() { return graph.excluded(); }

    List<Excerpt> find(String question) {
        String query = question.toLowerCase(Locale.ROOT);
        List<String> terms = TERM.matcher(query).results().map(match -> match.group())
                .filter(term -> !COMMON.contains(term)).distinct().limit(24).toList();
        var matches = new ArrayList<Match>();
        for (SourceFile file : files) {
            String name = file.lowerPath().substring(file.lowerPath().lastIndexOf('/') + 1);
            int score = query.contains(file.lowerPath()) ? 100 : query.contains(name) ? 80 : 0;
            int anchor = -1;
            int anchorWeight = 0;
            for (String term : terms) {
                if (file.lowerPath().contains(term)) score += 8;
                int offset = file.lowerText().indexOf(term);
                if (offset >= 0) {
                    score += 2;
                    if (term.length() > anchorWeight) {
                        anchor = offset;
                        anchorWeight = term.length();
                    }
                }
            }
            if (score == 0 && (name.equals("readme.md") || name.equals("package.json") || name.equals("pom.xml"))) score = 1;
            if (score > 0) matches.add(new Match(file, score, anchor));
        }
        matches.sort(Comparator.comparingInt(Match::score).reversed()
                .thenComparing(match -> match.file().path()));
        // Reserve room for related declarations, callers and representative files in broad reviews.
        var chosen = new LinkedHashMap<String, Match>();
        boolean review = query.matches("(?s).*(overview|architecture|whole repo|entire|review|tổng thể|toàn bộ|kiến trúc|đánh giá).*");
        matches.stream().limit(review ? 4 : 8).forEach(m -> chosen.put(m.file().path(), m));
        var seeds = new HashSet<>(chosen.keySet());
        var byPath = new LinkedHashMap<String, SourceFile>();
        for (SourceFile f : files) byPath.put(f.path(), f);
        if (matches.isEmpty() || review) {
            // A broad question must not spend the entire prompt budget on repeated generic terms.
            var directories = new HashSet<String>();
            for (var focus : graph.keyFiles()) {
                int slash = focus.path().lastIndexOf('/');
                String directory = slash < 0 ? "." : focus.path().substring(0, slash);
                if (directories.add(directory)) addRelated(chosen, byPath.get(focus.path()), "");
                if (chosen.size() >= 9) break;
            }
        }
        for (var node : graph.files()) {
            if (chosen.size() >= MAX_EXCERPTS) break;
            for (var ref : node.references()) {
                if (chosen.size() >= MAX_EXCERPTS) break;
                if (seeds.contains(node.path())) {
                    addRelated(chosen, byPath.get(ref.target()), ref.symbol());
                } else if (seeds.contains(ref.target())) {
                    addRelated(chosen, byPath.get(node.path()), ref.symbol());
                }
            }
        }
        matches.stream().limit(MAX_EXCERPTS).forEach(m -> chosen.putIfAbsent(m.file().path(), m));
        return chosen.values().stream().limit(MAX_EXCERPTS).map(RepositorySourceIndex::excerpt).toList();
    }

    private static void addRelated(Map<String, Match> chosen, SourceFile file, String symbol) {
        chosen.putIfAbsent(file.path(), new Match(file, 0, file.text().indexOf(symbol)));
    }

    private static Excerpt excerpt(Match match) {
        var lines = match.file().text().lines().toList();
        int target = 0;
        int offset = 0;
        while (target + 1 < lines.size() && offset + lines.get(target).length() < match.anchor()) {
            offset += lines.get(target++).length() + 1;
        }
        int first = Math.max(0, target - 5);
        // Avoid consuming the entire excerpt before the matching line.
        if (lines.subList(first, target).stream().mapToInt(line -> line.length() + 1).sum() > MAX_EXCERPT_CHARS / 2) {
            first = target;
        }
        var snippet = new StringBuilder();
        int end = first;
        while (end < lines.size() && end < target + 18 && snippet.length() < MAX_EXCERPT_CHARS) {
            String line = lines.get(end++);
            int remaining = MAX_EXCERPT_CHARS - snippet.length();
            snippet.append(line, 0, Math.min(line.length(), remaining - 1)).append('\n');
        }
        return new Excerpt(match.file().path(), first + 1, end, snippet.toString());
    }
}
