package com.planetpush.mobile;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

final class ConsoleAddress {
    private ConsoleAddress() {}

    static String normalize(String value) {
        URI uri = parse(value == null ? "" : value.trim());
        if (uri.getRawQuery() != null || uri.getRawFragment() != null
                || !(uri.getRawPath() == null || uri.getRawPath().isEmpty() || "/".equals(uri.getRawPath()))) {
            throw new IllegalArgumentException("Use the HTTPS service root address.");
        }
        return origin(uri);
    }

    static boolean contains(String origin, String value) {
        try {
            return origin.equals(origin(parse(value)));
        } catch (IllegalArgumentException error) {
            return false;
        }
    }

    static boolean isBackupBlob(String origin, String value) {
        return value != null && value.startsWith("blob:") && contains(origin, value.substring(5));
    }

    static boolean isHttps(String value) {
        try {
            parse(value);
            return true;
        } catch (IllegalArgumentException error) {
            return false;
        }
    }

    private static URI parse(String value) {
        try {
            URI uri = new URI(value);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null
                    || uri.getRawUserInfo() != null || uri.getPort() == 0 || uri.getPort() > 65535
                    || value.indexOf('\\') >= 0) {
                throw new IllegalArgumentException("Invalid HTTPS address.");
            }
            return uri;
        } catch (URISyntaxException | NullPointerException error) {
            throw new IllegalArgumentException("Invalid HTTPS address.", error);
        }
    }

    private static String origin(URI uri) {
        int port = uri.getPort();
        return "https://" + uri.getHost().toLowerCase(Locale.ROOT)
                + (port == -1 || port == 443 ? "" : ":" + port);
    }
}
