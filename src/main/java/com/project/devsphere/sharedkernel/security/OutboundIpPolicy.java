package com.project.devsphere.sharedkernel.security;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Shared outbound SSRF IP/hostname policy used by AI, GitHub, and S3 HTTP clients.
 */
public final class OutboundIpPolicy {

    public static final Pattern IPV4_LITERAL = Pattern.compile("^\\d{1,3}(\\.\\d{1,3}){3}$");
    public static final Pattern NON_CANONICAL_NUMERIC_HOST = Pattern.compile(
            "^(?:\\d+|0x[0-9a-f]+|(?:0[0-7]+|0x[0-9a-f]+|\\d+)(?:\\.(?:0[0-7]+|0x[0-9a-f]+|\\d+)){1,3})$"
    );
    public static final Set<String> BLOCKED_METADATA_HOSTS = Set.of(
            "metadata",
            "metadata.google.internal",
            "metadata.aws.internal",
            "instance-data",
            "instance-data.ec2.internal",
            "169.254.169.254",
            "169.254.170.2",
            "100.100.100.200",
            "fd00:ec2::254",
            "::ffff:169.254.169.254",
            "::ffff:a9fe:a9fe",
            "0:0:0:0:0:ffff:a9fe:a9fe"
    );

    private OutboundIpPolicy() {
    }

    /**
     * Checks whether {@code address} (including any IPv4-mapped/compatible/NAT64 IPv6 wrapper)
     * violates SSRF restrictions and returns a concise violation reason, or {@code null} if allowed.
     */
    public static String checkAddressViolation(
            InetAddress address,
            boolean ipv4MappedInputLiteral,
            boolean allowLoopback,
            boolean allowPrivateRanges) {
        if (address == null) {
            return "Resolved address must not be null";
        }

        InetAddress effective = address;
        boolean ipv4Mapped = ipv4MappedInputLiteral;
        byte[] raw = address.getAddress();
        if (raw.length == 16) {
            InetAddress unwrapped = unwrapEmbeddedIpv4(raw);
            if (unwrapped != null) {
                effective = unwrapped;
                ipv4Mapped = true;
            }
        }

        if (isMetadataAddress(address) || isMetadataAddress(effective)) {
            return "targets a forbidden cloud metadata address";
        }
        if (address.isLinkLocalAddress() || effective.isLinkLocalAddress()
                || address.isMulticastAddress() || effective.isMulticastAddress()
                || address.isAnyLocalAddress() || effective.isAnyLocalAddress()) {
            return "targets a forbidden link-local, multicast, or unspecified address";
        }
        if (isCarrierGradeNat(effective)) {
            return "targets a forbidden carrier-grade NAT address (100.64.0.0/10)";
        }
        if (isBenchmarkRange(effective)) {
            return "targets a forbidden benchmark network address (198.18.0.0/15)";
        }
        if (effective.isLoopbackAddress() || address.isLoopbackAddress()) {
            if (ipv4Mapped || !allowLoopback) {
                return "loopback address is not permitted";
            }
            return null;
        }
        if (effective.isSiteLocalAddress() || isUniqueLocalIpv6(effective)
                || address.isSiteLocalAddress() || isUniqueLocalIpv6(address)) {
            if (ipv4Mapped || !allowPrivateRanges) {
                return "must not target private or internal IP ranges";
            }
        }
        return null;
    }

    public static boolean isIpLiteral(String host) {
        String normalized = normalizeHost(host);
        return IPV4_LITERAL.matcher(normalized).matches() || normalized.contains(":");
    }

    public static boolean isIpv6Literal(String normalizedHost) {
        return normalizedHost != null && normalizedHost.contains(":");
    }

    public static boolean isIpv4MappedInput(String normalizedHost, InetAddress resolvedLiteral) {
        return isIpv6Literal(normalizedHost) && resolvedLiteral instanceof Inet4Address;
    }

    public static String normalizeHost(String host) {
        String normalized = host == null ? "" : host.strip().toLowerCase(Locale.ROOT);
        if (normalized.startsWith("[") && normalized.endsWith("]")) {
            normalized = normalized.substring(1, normalized.length() - 1);
        }
        while (normalized.endsWith(".")) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        return normalized;
    }

    public static boolean isLoopbackHostname(String normalized) {
        return "localhost".equals(normalized)
                || "localhost.localdomain".equals(normalized)
                || normalized.endsWith(".localhost");
    }

    public static boolean hasWhitespaceOrControl(String value) {
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (Character.isWhitespace(c) || Character.isISOControl(c)) {
                return true;
            }
        }
        return false;
    }

    public static boolean hasLeadingZeroOctet(String ipv4) {
        String[] parts = ipv4.split("\\.");
        if (parts.length != 4) {
            return true;
        }
        for (String part : parts) {
            if (part.length() > 1 && part.startsWith("0")) {
                return true;
            }
            int octet;
            try {
                octet = Integer.parseInt(part);
            } catch (NumberFormatException ex) {
                return true;
            }
            if (octet < 0 || octet > 255) {
                return true;
            }
        }
        return false;
    }

    public static boolean isMetadataAddress(InetAddress address) {
        String text = address.getHostAddress().toLowerCase(Locale.ROOT);
        int scope = text.indexOf('%');
        if (scope >= 0) {
            text = text.substring(0, scope);
        }
        return "169.254.169.254".equals(text)
                || "169.254.170.2".equals(text)
                || "100.100.100.200".equals(text)
                || "fd00:ec2:0:0:0:0:0:254".equals(text)
                || "0:0:0:0:0:ffff:a9fe:a9fe".equals(text);
    }

    public static boolean isUniqueLocalIpv6(InetAddress address) {
        byte[] bytes = address.getAddress();
        return bytes.length == 16 && (bytes[0] & 0xFE) == 0xFC;
    }

    public static boolean isCarrierGradeNat(InetAddress address) {
        byte[] bytes = address.getAddress();
        return bytes.length == 4 && (bytes[0] & 0xFF) == 100 && (bytes[1] & 0xC0) == 64;
    }

    public static boolean isBenchmarkRange(InetAddress address) {
        byte[] bytes = address.getAddress();
        return bytes.length == 4 && (bytes[0] & 0xFF) == 198 && (bytes[1] & 0xFE) == 18;
    }

    private static InetAddress unwrapEmbeddedIpv4(byte[] bytes) {
        if (bytes.length != 16) {
            return null;
        }
        boolean zeros0to9 = true;
        for (int i = 0; i < 10; i++) {
            if (bytes[i] != 0) {
                zeros0to9 = false;
                break;
            }
        }
        // ::ffff:0:0/96 (IPv4-mapped IPv6)
        boolean isIpv4Mapped = zeros0to9 && bytes[10] == (byte) 0xFF && bytes[11] == (byte) 0xFF;
        // ::/96 (IPv4-compatible IPv6, excluding :: and ::1)
        boolean isIpv4Compatible = zeros0to9 && bytes[10] == 0 && bytes[11] == 0
                && !(bytes[12] == 0 && bytes[13] == 0 && bytes[14] == 0 && (bytes[15] == 0 || bytes[15] == 1));
        // 64:ff9b::/96 (NAT64 well-known prefix)
        boolean isNat64 = bytes[0] == 0 && bytes[1] == 0x64 && bytes[2] == (byte) 0xFF && bytes[3] == (byte) 0x9B
                && bytes[4] == 0 && bytes[5] == 0 && bytes[6] == 0 && bytes[7] == 0
                && bytes[8] == 0 && bytes[9] == 0 && bytes[10] == 0 && bytes[11] == 0;

        if (!isIpv4Mapped && !isIpv4Compatible && !isNat64) {
            return null;
        }
        try {
            return InetAddress.getByAddress(Arrays.copyOfRange(bytes, 12, 16));
        } catch (UnknownHostException ex) {
            return null;
        }
    }
}
