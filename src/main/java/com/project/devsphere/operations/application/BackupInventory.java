package com.project.devsphere.operations.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.project.devsphere.operations.api.dto.BackupStatusResponse;
import java.nio.file.LinkOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/** Identical artefact selection and validation for admin status and the nightly job. */
public final class BackupInventory {
    private BackupInventory() {}

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Pattern BACKUP_FILENAME_PATTERN = Pattern.compile("^devsphere_backup_[A-Za-z0-9_.-]+\\.dump\\.enc$");
    private static final Pattern SHA256_HEX_PATTERN = Pattern.compile("^[0-9a-fA-F]{64}$");
    private static final int MAX_LISTED_BACKUP_ARTIFACTS = 20;
    private static final long MAX_SIDECAR_BYTES = 65_536L;

    public static boolean valid(String directory, BackupStatusResponse.BackupArtifact artifact) {
        if (artifact.sizeBytes() <= 0 || !artifact.sha256Present() || artifact.sha256() == null
                || !BACKUP_FILENAME_PATTERN.matcher(artifact.filename()).matches()) {
            return false;
        }
        Path dump = Path.of(directory).resolve(artifact.filename());
        try (var stream = Files.newInputStream(dump, LinkOption.NOFOLLOW_LINKS)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] block = new byte[65536];
            int count;
            while ((count = stream.read(block)) != -1) {
                digest.update(block, 0, count);
            }
            return HexFormat.of().formatHex(digest.digest()).equalsIgnoreCase(artifact.sha256());
        } catch (IOException | NoSuchAlgorithmException ex) {
            return false;
        }
    }

    public static List<BackupStatusResponse.BackupArtifact> inspectBackupDirectory(String configuredDir) {
        try {
            Path realDir = Path.of(configuredDir).toRealPath();
            if (!Files.isDirectory(realDir)) {
                return List.of();
            }
            List<BackupCandidate> candidates;
            try (Stream<Path> stream = Files.list(realDir)) {
                candidates = stream
                        .filter(path -> Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS))
                        .map(path -> toCandidate(realDir, path))
                        .filter(c -> c != null)
                        .sorted(Comparator.comparing(BackupCandidate::lastModifiedAt).reversed()
                                .thenComparing(BackupCandidate::filename, Comparator.reverseOrder()))
                        .limit(MAX_LISTED_BACKUP_ARTIFACTS)
                        .toList();
            }
            return candidates.stream()
                    .map(c -> buildArtifact(realDir, c.filename(), c.sizeBytes(), c.lastModifiedAt()))
                    .toList();
        } catch (IOException | RuntimeException ex) {
            return List.of();
        }
    }

    private static BackupCandidate toCandidate(Path realDir, Path path) {
        try {
            String filename = path.getFileName().toString();
            if (!BACKUP_FILENAME_PATTERN.matcher(filename).matches()) {
                return null;
            }
            Path realFile = path.toRealPath();
            if (realFile.getParent() == null || !realFile.getParent().equals(realDir) || !Files.isRegularFile(realFile)) {
                return null;
            }
            return new BackupCandidate(
                    realFile,
                    filename,
                    Files.size(realFile),
                    Files.getLastModifiedTime(realFile).toInstant()
            );
        } catch (IOException ex) {
            return null;
        }
    }

    private record BackupCandidate(Path path, String filename, long sizeBytes, Instant lastModifiedAt) {}

    private static BackupStatusResponse.BackupArtifact buildArtifact(
            Path realDir, String filename, long sizeBytes, Instant lastModifiedAt) {
        String shaContent = readSafeSibling(realDir, filename + ".sha256");
        boolean shaPresent = shaContent != null;
        String sha256 = parseSha256(shaContent);

        String base = filename.substring(0, filename.length() - ".dump.enc".length());
        String metaContent = readSafeSibling(realDir, base + ".meta.json");
        boolean metaPresent = metaContent != null;
        String encryption = null;
        String database = null;
        String timestamp = null;
        if (metaContent != null) {
            try {
                JsonNode root = JSON.readTree(metaContent);
                if (root != null && root.isObject()) {
                    encryption = safeText(root, "encryption");
                    database = safeText(root, "database");
                    timestamp = safeText(root, "timestamp");
                }
            } catch (Exception ignored) {
            }
        }
        return new BackupStatusResponse.BackupArtifact(
                filename,
                sizeBytes,
                lastModifiedAt,
                sha256,
                shaPresent,
                metaPresent,
                encryption,
                database,
                timestamp
        );
    }

    private static String readSafeSibling(Path realDir, String siblingName) {
        if (siblingName == null || siblingName.contains("/") || siblingName.contains("\\") || siblingName.contains("..")) {
            return null;
        }
        try {
            Path candidate = realDir.resolve(siblingName).normalize();
            if (candidate.getParent() == null || !candidate.getParent().equals(realDir) || !Files.isRegularFile(candidate, LinkOption.NOFOLLOW_LINKS)) {
                return null;
            }
            Path realSibling = candidate.toRealPath();
            if (realSibling.getParent() == null || !realSibling.getParent().equals(realDir)) {
                return null;
            }
            if (Files.size(realSibling) > MAX_SIDECAR_BYTES) {
                return null;
            }
            return Files.readString(realSibling, StandardCharsets.UTF_8);
        } catch (IOException ex) {
            return null;
        }
    }

    private static String parseSha256(String shaContent) {
        if (shaContent == null || shaContent.isBlank()) {
            return null;
        }
        String firstToken = shaContent.strip().split("\\s+", 2)[0];
        return SHA256_HEX_PATTERN.matcher(firstToken).matches() ? firstToken : null;
    }

    private static String safeText(JsonNode root, String field) {
        JsonNode node = root.get(field);
        if (node == null || !node.isTextual()) {
            return null;
        }
        String value = node.asText().strip();
        return value.isEmpty() || value.length() > 120 ? null : value;
    }
}
