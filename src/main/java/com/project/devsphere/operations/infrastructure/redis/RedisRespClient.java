package com.project.devsphere.operations.infrastructure.redis;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Thread-safe, bounded-pool wire-level RESP2 Redis client using JDK sockets ({@link Socket} /
 * {@link SSLSocketFactory}) with strict connect/read timeouts and a fail-open circuit breaker.
 */
@Component
public class RedisRespClient implements AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(RedisRespClient.class);
    private static final byte[] CRLF = new byte[]{'\r', '\n'};

    public enum OpStatus {
        HIT,
        MISS,
        DISABLED,
        CIRCUIT_OPEN,
        ERROR
    }

    public record OpResult<T>(OpStatus status, T value) {
        public boolean isSuccess() {
            return status == OpStatus.HIT || status == OpStatus.MISS;
        }
    }

    private final RedisProperties properties;
    private final Clock clock;
    private final int maxPoolSize;
    private final Semaphore poolPermits;
    private final ConcurrentLinkedDeque<PooledConnection> idleConnections = new ConcurrentLinkedDeque<>();
    private final AtomicLong circuitOpenUntilMs = new AtomicLong(0L);
    private final AtomicBoolean closed = new AtomicBoolean(false);

    @Autowired
    public RedisRespClient(RedisProperties properties) {
        this(properties, Clock.systemUTC());
    }

    public RedisRespClient(RedisProperties properties, Clock clock) {
        this.properties = Objects.requireNonNull(properties, "properties must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.maxPoolSize = Math.max(1, properties.getMaxPoolSize());
        this.poolPermits = new Semaphore(this.maxPoolSize);
    }

    public boolean isEnabled() {
        return properties.isEnabled();
    }

    public boolean isCircuitOpen() {
        return clock.millis() < circuitOpenUntilMs.get();
    }

    public String circuitState() {
        if (!properties.isEnabled()) {
            return "DISABLED";
        }
        return isCircuitOpen() ? "OPEN" : "CLOSED";
    }

    public String ping() {
        if (!properties.isEnabled() || isCircuitOpen() || closed.get()) {
            return null;
        }
        try {
            RespValue response = executeCommand("PING", new String[]{"PING"});
            return response.asString();
        } catch (IOException ex) {
            tripCircuitBreaker("PING", ex);
            return null;
        }
    }

    public String get(String key) {
        return getWithStatus(key).value();
    }

    public OpResult<String> getWithStatus(String key) {
        if (!properties.isEnabled()) {
            return new OpResult<>(OpStatus.DISABLED, null);
        }
        if (closed.get() || isCircuitOpen()) {
            return new OpResult<>(OpStatus.CIRCUIT_OPEN, null);
        }
        if (key == null || key.isEmpty()) {
            return new OpResult<>(OpStatus.MISS, null);
        }
        try {
            RespValue response = executeCommand("GET", new String[]{"GET", qualifyKey(key)});
            if (response.type() == RespType.NULL_BULK || response.value() == null) {
                return new OpResult<>(OpStatus.MISS, null);
            }
            return new OpResult<>(OpStatus.HIT, response.asString());
        } catch (IOException ex) {
            tripCircuitBreaker("GET", ex);
            return new OpResult<>(OpStatus.ERROR, null);
        }
    }

    public boolean set(String key, String value, long ttlMs) {
        if (!properties.isEnabled() || closed.get() || isCircuitOpen() || key == null || key.isEmpty() || value == null) {
            return false;
        }
        try {
            String[] args = ttlMs > 0
                    ? new String[]{"SET", qualifyKey(key), value, "PX", Long.toString(ttlMs)}
                    : new String[]{"SET", qualifyKey(key), value};
            RespValue response = executeCommand("SET", args);
            return "OK".equalsIgnoreCase(response.asString());
        } catch (IOException ex) {
            tripCircuitBreaker("SET", ex);
            return false;
        }
    }

    public long del(String... keys) {
        if (!properties.isEnabled() || closed.get() || isCircuitOpen() || keys == null || keys.length == 0) {
            return 0L;
        }
        List<String> args = new ArrayList<>(keys.length + 1);
        args.add("DEL");
        for (String key : keys) {
            if (key != null && !key.isEmpty()) {
                args.add(qualifyKey(key));
            }
        }
        if (args.size() == 1) {
            return 0L;
        }
        try {
            RespValue response = executeCommand("DEL", args.toArray(String[]::new));
            Long deleted = response.asLong();
            return deleted != null ? deleted : 0L;
        } catch (IOException ex) {
            tripCircuitBreaker("DEL", ex);
            return 0L;
        }
    }

    public Long incr(String key) {
        if (!properties.isEnabled() || closed.get() || isCircuitOpen() || key == null || key.isEmpty()) {
            return null;
        }
        try {
            RespValue response = executeCommand("INCR", new String[]{"INCR", qualifyKey(key)});
            return response.asLong();
        } catch (IOException ex) {
            tripCircuitBreaker("INCR", ex);
            return null;
        }
    }

    public boolean pexpire(String key, long ttlMs) {
        if (!properties.isEnabled() || closed.get() || isCircuitOpen() || key == null || key.isEmpty()) {
            return false;
        }
        try {
            RespValue response = executeCommand("PEXPIRE", new String[]{"PEXPIRE", qualifyKey(key), Long.toString(ttlMs)});
            Long applied = response.asLong();
            return applied != null && applied == 1L;
        } catch (IOException ex) {
            tripCircuitBreaker("PEXPIRE", ex);
            return false;
        }
    }

    public long pttl(String key) {
        if (!properties.isEnabled() || closed.get() || isCircuitOpen() || key == null || key.isEmpty()) {
            return -2L;
        }
        try {
            RespValue response = executeCommand("PTTL", new String[]{"PTTL", qualifyKey(key)});
            Long ttl = response.asLong();
            return ttl != null ? ttl : -2L;
        } catch (IOException ex) {
            tripCircuitBreaker("PTTL", ex);
            return -2L;
        }
    }

    String qualifyKey(String key) {
        String prefix = properties.getKeyPrefix();
        if (prefix == null || prefix.isEmpty() || key.startsWith(prefix)) {
            return key;
        }
        return prefix + key;
    }

    private RespValue executeCommand(String commandName, String[] args) throws IOException {
        int acquireTimeoutMs = Math.max(50, properties.getConnectTimeoutMs());
        boolean acquired;
        try {
            acquired = poolPermits.tryAcquire(acquireTimeoutMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted waiting for Redis connection pool", ex);
        }
        if (!acquired) {
            throw new IOException("Redis connection pool exhausted (maxPoolSize=" + maxPoolSize + ")");
        }

        PooledConnection conn = null;
        try {
            conn = pollHealthyIdleConnection();
            boolean reused = conn != null;
            if (conn == null) {
                conn = openAndAuthenticateConnection();
            }

            try {
                RespValue result = sendAndReceive(conn, args);
                circuitOpenUntilMs.set(0L);
                releaseConnection(conn);
                conn = null;
                return result;
            } catch (IOException firstFailure) {
                closeQuietly(conn);
                conn = null;
                if (!reused) {
                    throw firstFailure;
                }
                // One retry on a fresh socket when an idle pooled socket was closed remotely.
                conn = openAndAuthenticateConnection();
                RespValue result = sendAndReceive(conn, args);
                circuitOpenUntilMs.set(0L);
                releaseConnection(conn);
                conn = null;
                return result;
            }
        } catch (RedisServerException ex) {
            throw new IOException("Redis " + commandName + " rejected: " + ex.getMessage(), ex);
        } finally {
            closeQuietly(conn);
            poolPermits.release();
        }
    }

    private PooledConnection pollHealthyIdleConnection() {
        PooledConnection conn;
        while ((conn = idleConnections.pollFirst()) != null) {
            if (conn.isHealthy() && !closed.get()) {
                return conn;
            }
            closeQuietly(conn);
        }
        return null;
    }

    private void releaseConnection(PooledConnection conn) {
        if (conn == null) {
            return;
        }
        if (closed.get() || !conn.isHealthy()) {
            closeQuietly(conn);
            return;
        }
        idleConnections.offerFirst(conn);
    }

    private PooledConnection openAndAuthenticateConnection() throws IOException {
        String host = properties.getHost();
        if (host == null || host.isBlank()) {
            throw new IOException("Redis host is blank");
        }
        int port = properties.getPort();
        if (port < 1 || port > 65535) {
            throw new IOException("Redis port out of range: " + port);
        }
        int connectTimeoutMs = Math.max(100, properties.getConnectTimeoutMs());
        int readTimeoutMs = Math.max(100, properties.getReadTimeoutMs());

        Socket socket = null;
        try {
            if (properties.isTlsEnabled()) {
                socket = SSLSocketFactory.getDefault().createSocket();
                socket.connect(new InetSocketAddress(host.trim(), port), connectTimeoutMs);
                socket.setSoTimeout(readTimeoutMs);
                socket.setTcpNoDelay(true);
                ((SSLSocket) socket).startHandshake();
            } else {
                socket = new Socket();
                socket.connect(new InetSocketAddress(host.trim(), port), connectTimeoutMs);
                socket.setSoTimeout(readTimeoutMs);
                socket.setTcpNoDelay(true);
            }

            PooledConnection conn = new PooledConnection(
                    socket,
                    new BufferedInputStream(socket.getInputStream()),
                    new BufferedOutputStream(socket.getOutputStream())
            );

            String password = properties.getPassword();
            if (password != null && !password.isEmpty()) {
                String username = properties.getUsername();
                String[] authArgs = (username != null && !username.isBlank())
                        ? new String[]{"AUTH", username.trim(), password}
                        : new String[]{"AUTH", password};
                RespValue authResult = sendAndReceive(conn, authArgs);
                if (!"OK".equalsIgnoreCase(authResult.asString())) {
                    throw new IOException("Unexpected AUTH response from Redis");
                }
            }
            return conn;
        } catch (IOException ex) {
            if (socket != null) {
                try {
                    socket.close();
                } catch (IOException ignored) {
                }
            }
            throw ex;
        } catch (RuntimeException ex) {
            if (socket != null) {
                try {
                    socket.close();
                } catch (IOException ignored) {
                }
            }
            throw new IOException("Redis connection initialization failed", ex);
        }
    }

    private static RespValue sendAndReceive(PooledConnection conn, String[] args) throws IOException {
        writeRespCommand(conn.out(), args);
        conn.out().flush();
        return readRespValue(conn.in());
    }

    private static void writeRespCommand(OutputStream out, String[] args) throws IOException {
        out.write('*');
        out.write(Integer.toString(args.length).getBytes(StandardCharsets.US_ASCII));
        out.write(CRLF);
        for (String arg : args) {
            byte[] payload = arg.getBytes(StandardCharsets.UTF_8);
            out.write('$');
            out.write(Integer.toString(payload.length).getBytes(StandardCharsets.US_ASCII));
            out.write(CRLF);
            out.write(payload);
            out.write(CRLF);
        }
    }

    private static RespValue readRespValue(InputStream in) throws IOException {
        int prefix = in.read();
        if (prefix == -1) {
            throw new EOFException("Redis connection closed before response");
        }
        return switch (prefix) {
            case '+' -> new RespValue(RespType.SIMPLE_STRING, readLine(in));
            case '-' -> throw new RedisServerException(readLine(in));
            case ':' -> {
                String line = readLine(in);
                try {
                    yield new RespValue(RespType.INTEGER, Long.parseLong(line));
                } catch (NumberFormatException ex) {
                    throw new IOException("Invalid RESP2 integer: " + line, ex);
                }
            }
            case '$' -> {
                String lenLine = readLine(in);
                int len;
                try {
                    len = Integer.parseInt(lenLine);
                } catch (NumberFormatException ex) {
                    throw new IOException("Invalid RESP2 bulk length: " + lenLine, ex);
                }
                if (len == -1) {
                    yield new RespValue(RespType.NULL_BULK, null);
                }
                if (len < 0) {
                    throw new IOException("Negative RESP2 bulk length: " + len);
                }
                byte[] buf = in.readNBytes(len);
                if (buf.length < len) {
                    throw new EOFException("Truncated RESP2 bulk string");
                }
                expectCrlf(in);
                yield new RespValue(RespType.BULK_STRING, new String(buf, StandardCharsets.UTF_8));
            }
            case '*' -> {
                String countLine = readLine(in);
                int count;
                try {
                    count = Integer.parseInt(countLine);
                } catch (NumberFormatException ex) {
                    throw new IOException("Invalid RESP2 array length: " + countLine, ex);
                }
                if (count == -1) {
                    yield new RespValue(RespType.NULL_ARRAY, null);
                }
                if (count < 0) {
                    throw new IOException("Negative RESP2 array length: " + count);
                }
                List<RespValue> items = new ArrayList<>(count);
                for (int i = 0; i < count; i++) {
                    items.add(readRespValue(in));
                }
                yield new RespValue(RespType.ARRAY, items);
            }
            default -> throw new IOException("Unsupported RESP2 prefix byte: " + prefix);
        };
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(32);
        while (true) {
            int b = in.read();
            if (b == -1) {
                throw new EOFException("Unexpected EOF while reading RESP2 line");
            }
            if (b == '\r') {
                int next = in.read();
                if (next == -1) {
                    throw new EOFException("Unexpected EOF after CR in RESP2 line");
                }
                if (next == '\n') {
                    return buffer.toString(StandardCharsets.UTF_8);
                }
                buffer.write('\r');
                buffer.write(next);
            } else {
                buffer.write(b);
            }
        }
    }

    private static void expectCrlf(InputStream in) throws IOException {
        int cr = in.read();
        int lf = in.read();
        if (cr != '\r' || lf != '\n') {
            throw new IOException("Expected CRLF terminator in RESP2 stream");
        }
    }

    private void tripCircuitBreaker(String command, Throwable ex) {
        long now = clock.millis();
        long cooldownMs = Math.max(0L, properties.getCircuitBreakerCooldownMs());
        long until = now + cooldownMs;
        long previousUntil = circuitOpenUntilMs.getAndSet(until);
        if (previousUntil <= now) {
            log.warn("Redis {} failed ({}:{}): {} — opening circuit breaker for {} ms",
                    command,
                    properties.getHost(),
                    properties.getPort(),
                    ex.getClass().getSimpleName(),
                    cooldownMs);
        }
    }

    private static void closeQuietly(PooledConnection conn) {
        if (conn != null) {
            try {
                conn.socket().close();
            } catch (IOException ignored) {
            }
        }
    }

    @PreDestroy
    @Override
    public void close() {
        closed.set(true);
        PooledConnection conn;
        while ((conn = idleConnections.pollFirst()) != null) {
            closeQuietly(conn);
        }
    }

    /** Testing helper exposing current idle pool count. */
    int idlePoolSize() {
        return idleConnections.size();
    }

    private enum RespType {
        SIMPLE_STRING,
        INTEGER,
        BULK_STRING,
        NULL_BULK,
        ARRAY,
        NULL_ARRAY
    }

    private record RespValue(RespType type, Object value) {
        String asString() {
            return value == null ? null : value.toString();
        }

        Long asLong() {
            if (value instanceof Long l) {
                return l;
            }
            if (value instanceof String s) {
                return Long.parseLong(s);
            }
            return null;
        }
    }

    private static final class RedisServerException extends IOException {
        RedisServerException(String message) {
            super(message);
        }
    }

    private record PooledConnection(Socket socket, BufferedInputStream in, BufferedOutputStream out) {
        boolean isHealthy() {
            return socket != null && socket.isConnected() && !socket.isClosed()
                    && !socket.isInputShutdown() && !socket.isOutputShutdown();
        }
    }
}
