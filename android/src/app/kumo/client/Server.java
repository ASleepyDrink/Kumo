package app.kumo.client;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Finding Kumo at the address someone typed, and signing in to it. */
final class Server {
    static final int PORT = 43110;

    static final class Problem extends Exception { Problem(String m) { super(m); } }
    static final class Session { final String base, cookie; Session(String b, String c) { base = b; cookie = c; } }

    /** Addresses to try, best first. Without http or https both are tried, on Kumo's own port unless another is given. */
    static List<String> candidates(String typed) throws Problem {
        String t = typed.trim().replaceAll("\\s+", "");
        boolean scheme = t.toLowerCase(Locale.ROOT).matches("^https?://.*");
        if (!scheme && t.contains("://")) throw new Problem("The address should start with http:// or https://.");
        URI u;
        try { u = new URI(scheme ? t : "http://" + t); } catch (Exception e) { throw new Problem("That address doesn’t look right. It should look like 192.168.1.20:43110."); }
        if (u.getHost() == null || u.getUserInfo() != null) throw new Problem("That address doesn’t look right. It should look like 192.168.1.20:43110.");
        String host = u.getHost(), port = u.getPort() > 0 ? ":" + u.getPort() : "";
        List<String> out = new ArrayList<>();
        if (scheme) {
            String s = u.getScheme().toLowerCase(Locale.ROOT);
            out.add(s + "://" + host + port);
            if (port.isEmpty()) out.add(s + "://" + host + ":" + PORT);
        } else if (!port.isEmpty()) {
            out.add("http://" + host + port); out.add("https://" + host + port);
        } else {
            out.add("http://" + host + ":" + PORT); out.add("https://" + host); out.add("http://" + host);
        }
        return out;
    }

    /** The password is only sent once an address has answered as Kumo. */
    static Session signIn(String typed, String password) throws Problem {
        IOException last = null;
        boolean other = false;
        for (String base : candidates(typed)) {
            try {
                if (!isKumo(base)) { other = true; continue; }
            } catch (IOException e) { last = last == null || e instanceof javax.net.ssl.SSLException ? e : last; continue; }
            try { return post(base, password); } catch (IOException e) { throw new Problem("The connection dropped while signing in. Try again."); }
        }
        if (last instanceof javax.net.ssl.SSLHandshakeException) throw new Problem("Android doesn’t trust that server’s certificate. Use http:// on your home network, or a certificate from a known provider.");
        if (other) throw new Problem("Something answered there, but it isn’t Kumo. Check the address and port.");
        throw new Problem("Nothing answered at that address. Check that Kumo is open on your PC, sharing is on, and this device is on the same network.");
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(5000); c.setReadTimeout(10000); c.setInstanceFollowRedirects(false); c.setUseCaches(false);
        c.setRequestProperty("User-Agent", "Android KumoAndroid");
        return c;
    }

    private static boolean isKumo(String base) throws IOException {
        HttpURLConnection c = open(base + "/manifest.webmanifest");
        try {
            if (c.getResponseCode() != 200) return false;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) { byte[] b = new byte[4096]; for (int n; out.size() < 16384 && (n = in.read(b)) > 0; ) out.write(b, 0, n); }
            return out.toString("UTF-8").contains("\"name\": \"Kumo\"");
        } finally { c.disconnect(); }
    }

    private static Session post(String base, String password) throws IOException, Problem {
        HttpURLConnection c = open(base + "/signin");
        try {
            c.setRequestMethod("POST"); c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            c.getOutputStream().write(("password=" + URLEncoder.encode(password.trim(), "UTF-8")).getBytes("UTF-8"));
            int code = c.getResponseCode();
            if (code == 403) throw new Problem("That password isn’t right. It’s in Kumo’s settings on your PC, under Other devices.");
            if (code == 429) throw new Problem("Too many tries. Wait five minutes, then try again.");
            String cookie = c.getHeaderField("Set-Cookie");
            if (code != 303 || cookie == null) throw new Problem("Kumo gave an unexpected answer (" + code + "). Make sure it’s up to date.");
            return new Session(base, cookie);
        } finally { c.disconnect(); }
    }
}
