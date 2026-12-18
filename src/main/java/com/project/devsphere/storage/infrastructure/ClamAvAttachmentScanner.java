package com.project.devsphere.storage.infrastructure;

import com.project.devsphere.storage.application.AttachmentScanner;
import com.project.devsphere.storage.application.StorageException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/** clamd INSTREAM on a private network. Do not send filenames, URLs or credentials. */
@Component
public final class ClamAvAttachmentScanner implements AttachmentScanner {
    private final String host;
    private final int port;
    private final int timeoutMs;

    public ClamAvAttachmentScanner(@Value("${devsphere.storage.clamav.host:127.0.0.1}") String host,
                                   @Value("${devsphere.storage.clamav.port:3310}") int port,
                                   @Value("${devsphere.storage.clamav.timeout-ms:15000}") int timeoutMs) {
        if (host.isBlank() || port < 1 || port > 65535 || timeoutMs < 1) {
            throw new IllegalArgumentException("Invalid attachment scanner configuration");
        }
        this.host = host;
        this.port = port;
        this.timeoutMs = timeoutMs;
    }

    @Override
    public boolean isClean(byte[] content) {
        try (Socket socket = new Socket()) {
            // SO_TIMEOUT only bounds reads. Also interrupt stalled writes to the scanner.
            CompletableFuture.delayedExecutor(timeoutMs, TimeUnit.MILLISECONDS).execute(() -> {
                try { socket.close(); } catch (IOException ignored) { }
            });
            socket.connect(new InetSocketAddress(host, port), timeoutMs);
            socket.setSoTimeout(timeoutMs);
            var output = new DataOutputStream(socket.getOutputStream());
            output.writeBytes("zINSTREAM\0");
            for (int offset = 0; offset < content.length; offset += 8192) {
                int length = Math.min(8192, content.length - offset);
                output.writeInt(length);
                output.write(content, offset, length);
            }
            output.writeInt(0);
            output.flush();
            var input = socket.getInputStream();
            var reply = new ByteArrayOutputStream();
            for (int b; reply.size() < 1024 && (b = input.read()) != -1;) {
                if (b == 0) {
                    String verdict = reply.toString(StandardCharsets.US_ASCII);
                    if ("stream: OK".equals(verdict)) return true;
                    if (verdict.startsWith("stream: ") && verdict.endsWith(" FOUND")) return false;
                    break;
                }
                reply.write(b);
            }
            throw StorageException.storageUnavailable("Attachment scan did not produce a verdict");
        } catch (IOException unavailable) {
            throw StorageException.storageUnavailable("Attachment scanner is unavailable");
        }
    }
}
