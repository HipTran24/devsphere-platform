package com.project.devsphere.operations;

import com.project.devsphere.operations.application.BackupInventory;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.assertj.core.api.Assertions.assertThat;

class BackupInventoryTest {
    @Test
    void notesAndSymlinksCannotMaskOldOrCorruptDumps(@TempDir Path directory) throws Exception {
        String dir = directory.toString();
        Path file = Files.writeString(directory.resolve("devsphere_backup_001.dump.enc"), "abc");
        Files.writeString(directory.resolve("notes.txt"), "today");
        Files.createSymbolicLink(directory.resolve("devsphere_backup_002.dump.enc"), file);
        var found = BackupInventory.inspectBackupDirectory(dir);
        assertThat(found).hasSize(1);
        assertThat(found.getFirst().filename()).isEqualTo(file.getFileName().toString());
        assertThat(BackupInventory.valid(dir, found.getFirst())).isFalse();
        Files.writeString(file.resolveSibling(file.getFileName() + ".sha256"),
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  " + file.getFileName());
        assertThat(BackupInventory.valid(dir, BackupInventory.inspectBackupDirectory(dir).getFirst())).isTrue();
        Files.writeString(file, "xyz");
        assertThat(BackupInventory.valid(dir, BackupInventory.inspectBackupDirectory(dir).getFirst())).isFalse();
    }
}
