package cn.makabaka.recipes;

public final class ServerAddressTest {
    private static int checks;

    private static void verify(boolean ok, String msg) {
        checks++;
        if (!ok) throw new AssertionError(msg);
    }

    private static void valid(String input, String origin) {
        ServerAddress s = ServerAddress.parse(input);
        verify(s != null && s.origin().equals(origin), input);
        verify(s.owns(origin + "/"), origin);
        verify(s.owns(origin + "/api/recipes?order=desc#section"), origin);
    }

    public static void main(String[] args) {
        valid(" 192.168.0.1 ", "http://192.168.0.1:3789");
        valid("http://172.16.1.21:3789/", "http://172.16.1.21:3789");
        valid("HTTP://10.0.2.2:5000", "http://10.0.2.2:5000");
        valid("https://172.31.255.2", "https://172.31.255.2:443");
        String[] invalid = {null, "", "10.0.0", "http://localhost:3789", "192.168.1.8./",
            "https://bad.invalid", "http://192.168.1.8@127.0.0.1/", "10.1.2.3:0",
            "10.1.2.3:65536", "10.1.2.3:3789/recipes", "192.168.1.2:3789?token",
            "192.168.1.2/#room", "192.168.1.256", "192.168.1.002", "172.32.2.2",
            "172.15.0.1", "file:///sdcard/", "data:text/html,1", "169.254.169.254",
            "http://u:p@192.168.1.1", "10.0.0.1.example.com", "127.0.0.1", "8.8.8.8",
            "http://192.168.0.1:3789&url=x", "10.0.0.1:port", "10.0.0.1:3789%00"};
        for (String value : invalid) verify(ServerAddress.parse(value) == null, value);
        ServerAddress base = ServerAddress.parse("10.0.0.1");
        String[] other = {null, "//10.0.0.1:3789/", "https://10.0.0.1:3789/", "http://10.0.0.1/",
            "http://10.0.0.1.evil:3789/", "file:///test", "content://test", "javascript:void(0)",
            "http://a@10.0.0.1:3789/", "http://10.0.0.1:3789@evil/", "http://10.0.0.2:3789/",
            "http://10.0.0.1:3789\\@evil/", "http://10.0.0.1:3790/"};
        for (String url : other) verify(!base.owns(url), url);
        String[] blocked = {null, "//example.org/v", "app://video", "intent://title", "http:evil",
            "https://user@example.org/path", "javascript:alert(1)", "file:///upload.txt", "data:,test",
            "https://example.org:99999/path", "https://example.org\\@evil.invalid/1", "https://ex ample.org"};
        for (String url : blocked) verify(ServerAddress.externalLink(url) == null, url);
        verify(ServerAddress.externalLink("https://example.org/v?q=1") != null, "https video");
        verify(ServerAddress.externalLink("http://example.org/food") != null, "http video");
        System.out.println("Server address and origin checks passed: " + checks);
    }
}
