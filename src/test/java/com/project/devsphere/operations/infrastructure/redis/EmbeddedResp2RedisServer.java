package com.project.devsphere.operations.infrastructure.redis;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Lightweight in-JVM RESP2 server over {@link ServerSocket} for testing {@link RedisRespClient}
 * and cache integration without external Redis containers.
 */
public final class EmbeddedResp2RedisServer implements AutoCloseable {

    private static final byte[] CRLF = new byte[]{'\r', '\n'};

    private final String requiredUsername;
    private final String requiredPassword;
    private final ConcurrentHashMap<String, Entry> store = new ConcurrentHashMap<>();
    private final Set<Socket> activeSockets = ConcurrentHashMap.newKeySet();
    private final AtomicBoolean running = new AtomicBoolean(false);

    private volatile ServerSocket serverSocket;
    private volatile ExecutorService executor;
    private volatile int boundPort;

    public EmbeddedResp2RedisServer() {
        this(null, null);
    }

    public EmbeddedResp2RedisServer(String requiredPassword) {
        this(null, requiredPassword);
    }

    public EmbeddedResp2RedisServer(String requiredUsername, String requiredPassword) {
        this.requiredUsername = requiredUsername;
        this.requiredPassword = requiredPassword;
    }

    public synchronized void start() throws IOException {
        if (running.get()) {
            return;
        }
        int portToBind = boundPort > 0 ? boundPort : 0;
        ServerSocket ss = new ServerSocket(portToBind, 50, InetAddress.getLoopbackAddress());
        this.boundPort = ss.getLocalPort();
        this.serverSocket = ss;
        this.executor = Executors.newVirtualThreadPerTaskExecutor();
        this.running.set(true);

        executor.submit(() -> acceptLoop(ss));
    }

    public synchronized void stop() {
        if (!running.compareAndSet(true, false)) {
            return;
        }
        ServerSocket ss = this.serverSocket;
        this.serverSocket = null;
        if (ss != null) {
            try {
                ss.close();
            } catch (IOException ignored) {
            }
        }
        for (Socket socket : activeSockets) {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
        }
        activeSockets.clear();
        ExecutorService exec = this.executor;
        this.executor = null;
        if (exec != null) {
            exec.shutdownNow();
        }
    }

    @Override
    public void close() {
        stop();
    }

    public int getPort() {
        return boundPort;
    }

    public boolean isRunning() {
        return running.get();
    }

    public void clearAll() {
        store.clear();
    }

    public String getRaw(String key) {
        Entry e = getLiveEntry(key);
        return e != null ? e.value() : null;
    }

    public int keyCount() {
        long now = System.currentTimeMillis();
        store.entrySet().removeIf(entry -> entry.getValue().isExpired(now));
        return store.size();
    }

    private void acceptLoop(ServerSocket ss) {
        while (running.get() && !ss.isClosed()) {
            try {
                Socket client = ss.accept();
                activeSockets.add(client);
                ExecutorService exec = this.executor;
                if (exec != null && !exec.isShutdown()) {
                    exec.submit(() -> handleClient(client));
                } else {
                    client.close();
                }
            } catch (IOException ex) {
                if (!running.get()) {
                    break;
                }
            }
        }
    }

    private void handleClient(Socket socket) {
        boolean authenticated = requiredPassword == null || requiredPassword.isEmpty();
        try (socket;
             BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
             BufferedOutputStream out = new BufferedOutputStream(socket.getOutputStream())) {

            while (running.get() && !socket.isClosed()) {
                List<String> args = readCommand(in);
                if (args == null || args.isEmpty()) {
                    break;
                }
                String cmd = args.get(0).toUpperCase(Locale.ROOT);

                if ("QUIT".equals(cmd)) {
                    writeSimpleString(out, "OK");
                    out.flush();
                    break;
                }

                if ("AUTH".equals(cmd)) {
                    authenticated = handleAuth(args, out);
                    out.flush();
                    continue;
                }

                if (!authenticated) {
                    writeError(out, "NOAUTH Authentication required.");
                    out.flush();
                    continue;
                }

                switch (cmd) {
                    case "PING" -> {
                        if (args.size() > 1) {
                            writeBulkString(out, args.get(1));
                        } else {
                            writeSimpleString(out, "PONG");
                        }
                    }
                    case "GET" -> {
                        if (args.size() != 2) {
                            writeError(out, "ERR wrong number of arguments for 'get' command");
                        } else {
                            Entry entry = getLiveEntry(args.get(1));
                            if (entry == null) {
                                writeNullBulk(out);
                            } else {
                                writeBulkString(out, entry.value());
                            }
                        }
                    }
                    case "SET" -> handleSet(args, out);
                    case "DEL" -> handleDel(args, out);
                    case "INCR" -> handleIncr(args, out);
                    case "PEXPIRE" -> handlePexpire(args, out);
                    case "PTTL" -> handlePttl(args, out);
                    default -> writeError(out, "ERR unknown command '" + cmd + "'");
                }
                out.flush();
            }
        } catch (IOException ignored) {
        } finally {
            activeSockets.remove(socket);
        }
    }

    private boolean handleAuth(List<String> args, OutputStream out) throws IOException {
        if (args.size() == 2) {
            if ((requiredUsername == null || requiredUsername.isEmpty())
                    && requiredPassword != null
                    && requiredPassword.equals(args.get(1))) {
                writeSimpleString(out, "OK");
                return true;
            }
            writeError(out, "WRONGPASS invalid username-password pair or user is disabled.");
            return false;
        }
        if (args.size() == 3) {
            boolean userOk = requiredUsername == null || requiredUsername.isEmpty() || requiredUsername.equals(args.get(1));
            boolean passOk = requiredPassword != null && requiredPassword.equals(args.get(2));
            if (userOk && passOk) {
                writeSimpleString(out, "OK");
                return true;
            }
            writeError(out, "WRONGPASS invalid username-password pair or user is disabled.");
            return false;
        }
        writeError(out, "ERR wrong number of arguments for 'auth' command");
        return false;
    }

    private void handleSet(List<String> args, OutputStream out) throws IOException {
        if (args.size() < 3) {
            writeError(out, "ERR wrong number of arguments for 'set' command");
            return;
        }
        String key = args.get(1);
        String val = args.get(2);
        long expiresAt = -1L;

        for (int i = 3; i < args.size(); i++) {
            String opt = args.get(i).toUpperCase(Locale.ROOT);
            if ("PX".equals(opt) && i + 1 < args.size()) {
                long ms = Long.parseLong(args.get(++i));
                if (ms <= 0) {
                    store.remove(key);
                    writeSimpleString(out, "OK");
                    return;
                }
                expiresAt = System.currentTimeMillis() + ms;
            } else if ("EX".equals(opt) && i + 1 < args.size()) {
                long sec = Long.parseLong(args.get(++i));
                if (sec <= 0) {
                    store.remove(key);
                    writeSimpleString(out, "OK");
                    return;
                }
                expiresAt = System.currentTimeMillis() + (sec * 1000L);
            } else {
                writeError(out, "ERR syntax error");
                return;
            }
        }

        store.put(key, new Entry(val, expiresAt));
        writeSimpleString(out, "OK");
    }

    private void handleDel(List<String> args, OutputStream out) throws IOException {
        if (args.size() < 2) {
            writeError(out, "ERR wrong number of arguments for 'del' command");
            return;
        }
        long deleted = 0;
        for (int i = 1; i < args.size(); i++) {
            Entry removed = store.remove(args.get(i));
            if (removed != null && !removed.isExpired(System.currentTimeMillis())) {
                deleted++;
            }
        }
        writeInteger(out, deleted);
    }

    private void handleIncr(List<String> args, OutputStream out) throws IOException {
        if (args.size() != 2) {
            writeError(out, "ERR wrong number of arguments for 'incr' command");
            return;
        }
        String key = args.get(1);
        try {
            long[] updated = new long[1];
            store.compute(key, (k, current) -> {
                long now = System.currentTimeMillis();
                if (current == null || current.isExpired(now)) {
                    updated[0] = 1L;
                    return new Entry("1", -1L);
                }
                long parsed = Long.parseLong(current.value());
                updated[0] = parsed + 1L;
                return new Entry(Long.toString(updated[0]), current.expiresAtMs());
            });
            writeInteger(out, updated[0]);
        } catch (NumberFormatException ex) {
            writeError(out, "ERR value is not an integer or out of range");
        }
    }

    private void handlePexpire(List<String> args, OutputStream out) throws IOException {
        if (args.size() != 3) {
            writeError(out, "ERR wrong number of arguments for 'pexpire' command");
            return;
        }
        String key = args.get(1);
        long ttlMs;
        try {
            ttlMs = Long.parseLong(args.get(2));
        } catch (NumberFormatException ex) {
            writeError(out, "ERR value is not an integer or out of range");
            return;
        }
        long[] result = new long[1];
        store.compute(key, (k, current) -> {
            long now = System.currentTimeMillis();
            if (current == null || current.isExpired(now)) {
                result[0] = 0L;
                return null;
            }
            result[0] = 1L;
            if (ttlMs <= 0) {
                return null;
            }
            return new Entry(current.value(), now + ttlMs);
        });
        writeInteger(out, result[0]);
    }

    private void handlePttl(List<String> args, OutputStream out) throws IOException {
        if (args.size() != 2) {
            writeError(out, "ERR wrong number of arguments for 'pttl' command");
            return;
        }
        Entry entry = getLiveEntry(args.get(1));
        if (entry == null) {
            writeInteger(out, -2L);
        } else if (entry.expiresAtMs() < 0) {
            writeInteger(out, -1L);
        } else {
            long remaining = Math.max(0L, entry.expiresAtMs() - System.currentTimeMillis());
            writeInteger(out, remaining);
        }
    }

    private Entry getLiveEntry(String key) {
        Entry entry = store.get(key);
        if (entry == null) {
            return null;
        }
        if (entry.isExpired(System.currentTimeMillis())) {
            store.remove(key, entry);
            return null;
        }
        return entry;
    }

    private static List<String> readCommand(InputStream in) throws IOException {
        int first = in.read();
        if (first == -1) {
            return null;
        }
        if (first != '*') {
            // Inline fallback
            String rest = readLine(in);
            String full = ((char) first) + rest;
            String[] parts = full.trim().split("\\s+");
            return List.of(parts);
        }
        int argc = Integer.parseInt(readLine(in));
        List<String> args = new ArrayList<>(argc);
        for (int i = 0; i < argc; i++) {
            int prefix = in.read();
            if (prefix != '$') {
                throw new IOException("Expected bulk string '$' in command array");
            }
            int len = Integer.parseInt(readLine(in));
            byte[] buf = in.readNBytes(len);
            if (buf.length < len) {
                throw new EOFException("Truncated bulk argument");
            }
            if (in.read() != '\r' || in.read() != '\n') {
                throw new IOException("Missing CRLF after bulk argument");
            }
            args.add(new String(buf, StandardCharsets.UTF_8));
        }
        return args;
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(32);
        while (true) {
            int b = in.read();
            if (b == -1) {
                throw new EOFException("Unexpected EOF");
            }
            if (b == '\r') {
                int next = in.read();
                if (next == '\n') {
                    return buffer.toString(StandardCharsets.UTF_8);
                }
                buffer.write('\r');
                if (next != -1) {
                    buffer.write(next);
                }
            } else {
                buffer.write(b);
            }
        }
    }

    private static void writeSimpleString(OutputStream out, String value) throws IOException {
        out.write('+');
        out.write(value.getBytes(StandardCharsets.UTF_8));
        out.write(CRLF);
    }

    private static void writeError(OutputStream out, String message) throws IOException {
        out.write('-');
        out.write(message.getBytes(StandardCharsets.UTF_8));
        out.write(CRLF);
    }

    private static void writeInteger(OutputStream out, long value) throws IOException {
        out.write(':');
        out.write(Long.toString(value).getBytes(StandardCharsets.US_ASCII));
        out.write(CRLF);
    }

    private static void writeBulkString(OutputStream out, String value) throws IOException {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        out.write('$');
        out.write(Integer.toString(bytes.length).getBytes(StandardCharsets.US_ASCII));
        out.write(CRLF);
        out.write(bytes);
        out.write(CRLF);
    }

    private static void writeNullBulk(OutputStream out) throws IOException {
        out.write("$-1\r\n".getBytes(StandardCharsets.US_ASCII));
    }

    private record Entry(String value, long expiresAtMs) {
        boolean isExpired(long nowMs) {
            return expiresAtMs >= 0 && nowMs >= expiresAtMs;
        }
    }
}
