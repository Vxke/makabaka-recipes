package cn.makabaka.recipes;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** User input is LAN-only. A separate, non-network origin hosts the bundled solo/cloud UI. */
final class ServerAddress {
    static final ServerAddress BUNDLED = new ServerAddress("https", "appassets.androidplatform.net", 443);
    private static final Pattern RPC = Pattern.compile(
        "https://[a-z0-9]{20}[.]supabase[.]co/rest/v1/rpc/mkbk_sync");
    private static final Pattern INPUT = Pattern.compile(
            "(?:(https?)://)?([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3})(?::([0-9]{1,5}))?/?",
            Pattern.CASE_INSENSITIVE);
    private final String scheme;
    private final String host;
    private final int port;

    private ServerAddress(String scheme, String host, int port) {
        this.scheme = scheme;
        this.host = host;
        this.port = port;
    }

    static ServerAddress parse(String input) {
        if (input == null) return null;
        Matcher m = INPUT.matcher(input.trim());
        if (!m.matches()) return null;
        int[] a = new int[4];
        for (int i = 0; i < a.length; i++) {
            String part = m.group(i + 2);
            a[i] = Integer.parseInt(part);
            if ((part.length() > 1 && part.charAt(0) == '0') || a[i] > 255) return null;
        }
        boolean local = a[0] == 10
            || (a[0] == 192 && a[1] == 168)
            || (a[0] == 172 && a[1] >= 16 && a[1] <= 31);
        if (!local) return null;
        String scheme = m.group(1) == null ? "http" : m.group(1).toLowerCase(Locale.ROOT);
        int port = m.group(6) == null ? (scheme.equals("https") ? 443 : 3789) : Integer.parseInt(m.group(6));
        if (port < 1 || port > 65535) return null;
        return new ServerAddress(scheme, a[0] + "." + a[1] + "." + a[2] + "." + a[3], port);
    }

    String origin() {
        return scheme + "://" + host + (bundled() ? "" : ":" + port);
    }

    boolean bundled() { return this == BUNDLED; }

    static ServerAddress stored(String origin) {
        return BUNDLED.origin().equals(origin) ? BUNDLED : parse(origin);
    }

    String startPage(String mode) {
        if (!bundled() || mode == null) return origin() + "/";
        if (!"solo".equals(mode) && !"cloud".equals(mode)) throw new IllegalArgumentException("Unknown mode");
        return origin() + "/?mode=" + mode;
    }

    boolean permitsRpc(String url, String method, boolean main) {
        return bundled() && !main && ("POST".equals(method) || "OPTIONS".equals(method))
            && url != null && RPC.matcher(url).matches();
    }

    static URI externalLink(String url) {
        if (url == null) return null;
        try {
            URI uri = URI.create(url);
            if (!"http".equals(uri.getScheme()) && !"https".equals(uri.getScheme())) return null;
            if (uri.getHost() == null || uri.getRawUserInfo() != null || uri.getPort() > 65535) return null;
            return uri;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    boolean owns(String url) {
        if (url == null) return false;
        try {
            URI uri = URI.create(url);
            int effectivePort = uri.getPort() == -1 ? (scheme.equals("https") ? 443 : 80) : uri.getPort();
            return scheme.equalsIgnoreCase(uri.getScheme()) && host.equals(uri.getHost())
                && uri.getRawUserInfo() == null && effectivePort == port;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
