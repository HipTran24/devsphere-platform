package com.project.devsphere.storage.infrastructure;

import com.project.devsphere.storage.application.StorageException;
import org.junit.jupiter.api.Test;

import java.io.DataInputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.util.concurrent.Executors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ClamAvAttachmentScannerTest {
    @Test
    void acceptsOnlyExplicitCleanReplies() throws Exception {
        assertThat(scan("stream: OK\0")).isTrue();
        assertThat(scan("stream: test FOUND\0")).isFalse();
        for (String reply : new String[]{"stream: OK", "scan limit ERROR\0", ""}) {
            assertThatThrownBy(() -> scan(reply)).isInstanceOf(StorageException.class);
        }
    }

    private boolean scan(String reply) throws Exception {
        try (var listener = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
             var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            listener.setSoTimeout(3000);
            var server = executor.submit(() -> {
                try (var client = listener.accept()) {
                    client.setSoTimeout(3000);
                    var input = new DataInputStream(client.getInputStream());
                    assertThat(input.readNBytes(10)).containsExactly("zINSTREAM\0".getBytes());
                    assertThat(input.readInt()).isEqualTo(3);
                    assertThat(input.readNBytes(3)).containsExactly(1, 2, 3);
                    assertThat(input.readInt()).isZero();
                    client.getOutputStream().write(reply.getBytes());
                }
                return null;
            });
            try {
                return new ClamAvAttachmentScanner(listener.getInetAddress().getHostAddress(), listener.getLocalPort(), 3000)
                        .isClean(new byte[]{1, 2, 3});
            } finally {
                server.get();
            }
        }
    }
}
