package app.kumo.client;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

/** Asks once for a server and password, then shows Kumo with nothing around it. */
public class MainActivity extends Activity {
    private static final int INK = 0xff11141b, SHEET = 0xff212632, LINE = 0xff394053, TEXT = 0xffeff1f6, SOFT = 0xffaab1c2, CORAL = 0xffff8f70, ON_CORAL = 0xff2a1109, BAD = 0xffff9c8f;

    private FrameLayout root, body;
    private WebView web;
    private View full;
    private WebChromeClient.CustomViewCallback fullDone;
    private SharedPreferences saved;
    private boolean broken;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        saved = getSharedPreferences("server", MODE_PRIVATE);
        root = new FrameLayout(this);
        root.setBackgroundColor(INK);
        body = new FrameLayout(this);
        root.addView(body, match());
        setContentView(root);
        root.setOnApplyWindowInsetsListener((v, in) -> {
            // Bars, cutouts and the keyboard are kept clear here, so the page itself never has to know about them.
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                body.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            body.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        String base = saved.getString("base", null);
        if (base == null) connect(null); else show(base);
    }

    // ---- choosing a server ----

    private void connect(String problem) {
        dropWeb();
        LinearLayout form = column();
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.logo);
        form.addView(logo, new LinearLayout.LayoutParams(dp(76), dp(76)));
        form.addView(text("Connect to Kumo", 28, TEXT, true), gap(18));
        form.addView(text("On your PC, open Kumo’s settings and turn on “Use Kumo on other devices”. The address and password are shown there.", 15, SOFT, false), gap(8));
        EditText address = field("Address, like 192.168.1.20:43110", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setText(saved.getString("typed", ""));
        EditText password = field("Password", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        address.setImeOptions(EditorInfo.IME_ACTION_NEXT);
        password.setImeOptions(EditorInfo.IME_ACTION_GO | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        form.addView(address, gap(24));
        form.addView(password, gap(12));
        TextView note = text(problem == null ? "" : problem, 14, BAD, false);
        note.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        note.setVisibility(problem == null ? View.GONE : View.VISIBLE);
        form.addView(note, gap(12));
        Button go = button("Connect", true);
        form.addView(go, gap(16));
        go.setOnClickListener(v -> {
            String a = address.getText().toString(), p = password.getText().toString();
            note.setVisibility(View.VISIBLE);
            if (a.trim().isEmpty() || p.trim().isEmpty()) { note.setText(a.trim().isEmpty() ? "Enter the address shown on your PC." : "Enter the password shown on your PC."); return; }
            note.setVisibility(View.GONE);
            go.setEnabled(false); go.setText("Connecting…"); go.setAlpha(.6f);
            ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(go.getWindowToken(), 0);
            new Thread(() -> {
                Server.Session s = null; String why = null;
                try { s = Server.signIn(a, p); } catch (Server.Problem e) { why = e.getMessage(); } catch (RuntimeException e) { why = "That didn’t work. Check the address and try again."; }
                Server.Session session = s; String bad = why;
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    if (session == null) { note.setText(bad); note.setVisibility(View.VISIBLE); go.setEnabled(true); go.setText("Connect"); go.setAlpha(1); return; }
                    saved.edit().putString("base", session.base).putString("typed", a.trim()).apply();
                    CookieManager.getInstance().setCookie(session.base, session.cookie, ok -> { CookieManager.getInstance().flush(); show(session.base); });
                });
            }).start();
        });
        password.setOnEditorActionListener((v, id, e) -> { if (id == EditorInfo.IME_ACTION_GO) { go.performClick(); return true; } return false; });
        put(form);
    }

    private void forget() {
        String base = saved.getString("base", null);
        saved.edit().remove("base").apply();
        if (base != null) CookieManager.getInstance().setCookie(base, "kumo_device=; Path=/; Max-Age=0");
        CookieManager.getInstance().flush();
        connect(null);
    }

    private void unreachable(String base) {
        dropWeb();
        LinearLayout page = column();
        page.addView(text("Can’t reach Kumo", 26, TEXT, true));
        page.addView(text("Nothing answered at " + base + ". Check that Kumo is open on your PC and this device is on the same network.", 15, SOFT, false), gap(10));
        Button again = button("Try again", true), other = button("Use another address", false);
        again.setOnClickListener(v -> show(base));
        other.setOnClickListener(v -> connect(null));
        page.addView(again, gap(24)); page.addView(other, gap(10));
        put(page);
    }

    // ---- Kumo itself ----

    private void show(String base) {
        dropWeb();
        broken = false;
        Uri home = Uri.parse(base);
        web = new WebView(this);
        web.setBackgroundColor(INK);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setTextZoom(100); s.setUseWideViewPort(true);
        s.setUserAgentString(s.getUserAgentString() + " KumoAndroid");
        ProgressBar wait = new ProgressBar(this);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("kumo".equals(u.getScheme())) { if (r.hasGesture() || r.isForMainFrame()) forget(); return true; }
                if (home.getScheme().equals(u.getScheme()) && home.getAuthority().equals(u.getAuthority())) return false;
                // Anything that isn't Kumo belongs in the real browser.
                if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (RuntimeException ignored) { }
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) { broken = true; v.post(() -> { if (v == web) unreachable(base); }); } }
            @Override public void onPageFinished(WebView v, String url) {
                if (broken || v != web) return;
                body.removeView(wait);
                // A new password on the PC signs every device out; ask again here instead of showing the web form.
                v.evaluateJavascript("!!document.querySelector('form[action=\"/signin\"]')", out -> { if ("true".equals(out) && v == web) connect("You’ve been signed out. Enter the current password to carry on."); });
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { if (v == web) show(base); return true; }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onShowCustomView(View view, CustomViewCallback done) {
                if (full != null) { done.onCustomViewHidden(); return; }
                full = view; fullDone = done;
                view.setBackgroundColor(Color.BLACK);
                root.addView(view, match());
                body.setVisibility(View.INVISIBLE);
                bars(false);
// The page only knows it is full screen a moment later. Video turns sideways; the reader stays as you hold it.
                WebView v = web;
                view.postDelayed(() -> { if (full == view && v == web) v.evaluateJavascript("(()=>{const f=document.fullscreenElement;return !!f&&(f.tagName==='VIDEO'||!!f.querySelector('video'))})()", out -> { if ("true".equals(out) && full == view) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE); }); }, 350);
            }
            @Override public void onHideCustomView() { endFull(); }
        });
        put(web);
        body.addView(wait, new FrameLayout.LayoutParams(dp(44), dp(44), Gravity.CENTER));
        web.loadUrl(base + "/");
        web.requestFocus();
    }

    private void endFull() {
        if (full == null) return;
        root.removeView(full);
        full = null;
        body.setVisibility(View.VISIBLE);
        bars(true);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        WebChromeClient.CustomViewCallback done = fullDone;
        fullDone = null;
        if (done != null) done.onCustomViewHidden();
    }

    @SuppressWarnings("deprecation")
    private void bars(boolean on) {
        if (on) getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            if (on) c.show(WindowInsets.Type.systemBars()); else c.hide(WindowInsets.Type.systemBars());
        } else getWindow().getDecorView().setSystemUiVisibility(on ? 0 : View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    /** Back leaves full screen, then closes what's open on the page, then retraces your steps, then leaves the app. */
    private void back() {
        if (full != null) { endFull(); return; }
        if (web == null) { moveTaskToBack(true); return; }
        WebView v = web;
        v.evaluateJavascript("(()=>{const d=document.querySelector('dialog[open]');if(d){d.close();return true}return false})()", out -> {
            if ("true".equals(out) || v != web) return;
            if (v.canGoBack()) v.goBack(); else moveTaskToBack(true);
        });
    }
    @SuppressWarnings("deprecation") @Override public void onBackPressed() { back(); }

    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); if (web != null) { web.evaluateJavascript("document.querySelectorAll('video').forEach(v=>v.pause())", null); web.onPause(); } }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onDestroy() { dropWeb(); super.onDestroy(); }

    private void dropWeb() {
        endFull();
        if (web == null) return;
        WebView old = web; web = null;
        body.removeView(old); old.destroy();
    }

    // ---- plain views ----

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private static FrameLayout.LayoutParams match() { return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT); }
    private LinearLayout.LayoutParams gap(int top) { LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT); p.topMargin = dp(top); return p; }
    private LinearLayout column() { LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); l.setPadding(dp(26), dp(32), dp(26), dp(32)); return l; }

    private void put(View v) {
        body.removeAllViews();
        if (v instanceof WebView) { body.addView(v, match()); return; }
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        FrameLayout middle = new FrameLayout(this);
        int width = Math.min(dp(460), getResources().getDisplayMetrics().widthPixels);
        middle.addView(v, new FrameLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        scroll.addView(middle, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        body.addView(scroll, match());
    }

    private TextView text(String s, int size, int color, boolean strong) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextSize(size); t.setTextColor(color); t.setLineSpacing(0, 1.15f);
        if (strong) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return t;
    }
    private GradientDrawable pill(int color, int line, int radius) { GradientDrawable d = new GradientDrawable(); d.setColor(color); d.setCornerRadius(dp(radius)); if (line != 0) d.setStroke(dp(1), line); return d; }
    private EditText field(String hint, int type) {
        EditText e = new EditText(this);
        e.setHint(hint); e.setInputType(type | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS); e.setSingleLine(true);
        e.setTextColor(TEXT); e.setHintTextColor(0xff8b93a7); e.setTextSize(16); e.setTypeface(Typeface.DEFAULT);
        e.setBackground(pill(SHEET, LINE, 16)); e.setPadding(dp(18), 0, dp(18), 0); e.setMinHeight(dp(54));
        return e;
    }
    private Button button(String label, boolean main) {
        Button b = new Button(this);
        b.setText(label); b.setAllCaps(false); b.setTextSize(16); b.setTextColor(main ? ON_CORAL : TEXT); b.setStateListAnimator(null);
        b.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL)); b.setMinHeight(dp(54));
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff), pill(main ? CORAL : SHEET, 0, 99), null));
        return b;
    }
}
