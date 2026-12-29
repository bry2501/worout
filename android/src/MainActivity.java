package app.classic13.workout;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.IOException;

/** Shows the workout page from the app's own files, and keeps progress on the phone. */
public class MainActivity extends Activity {
    private static final String HOME = "https://workout.invalid/";   // never leaves the phone
    private static final long AFTER_TOUCH = 10 * 60_000;             // screen stays on this long after a tap

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable sleep = () -> getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    private long awakeUntil;
    private int crashes;
    private FrameLayout frame;
    private WebView web;
    private SharedPreferences prefs;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("progress", MODE_PRIVATE);
        frame = new FrameLayout(this);
        // Android 15 draws apps under the status bar, buttons and keyboard; keep the page clear of them.
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v, all) -> {
                android.graphics.Insets i = all.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        openPage();
        keepAwake(AFTER_TOUCH);
    }

    private void openPage() {
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                String path = r.getUrl().getPath();
                if (path == null || path.equals("/")) path = "/index.html";
                try {
                    return new WebResourceResponse(type(path), "utf-8", getAssets().open(path.substring(1)));
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, null);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !r.getUrl().toString().startsWith(HOME);
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                frame.removeView(v);
                v.destroy();
                if (++crashes < 4) openPage();                       // progress is already saved
                else finish();
                return true;
            }
        });
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        web.loadUrl(HOME);
    }

    private static String type(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "jpg": return "image/jpeg";
            case "mp4": return "video/mp4";
            case "woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }

    private void keepAwake(long ms) {
        long until = System.currentTimeMillis() + ms;
        if (until < awakeUntil) return;
        awakeUntil = until;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        main.removeCallbacks(sleep);
        main.postDelayed(sleep, ms);
    }

    @Override
    public void onUserInteraction() {
        keepAwake(AFTER_TOUCH);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.onBack ? onBack() : false", used -> {
            if (!"true".equals(used)) moveTaskToBack(true);           // a running timer carries on
        });
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        getWindow().getDecorView().setBackgroundColor(getColor(R.color.bg));
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacks(sleep);
        frame.removeAllViews();
        web.destroy();
        super.onDestroy();
    }

    /** What the page can ask of the phone. */
    private class Bridge {
        @JavascriptInterface
        public String load() {
            return prefs.getString("store", "");
        }

        @JavascriptInterface
        public void save(String json) {
            prefs.edit().putString("store", json).apply();
        }

        @JavascriptInterface
        public void awake(int seconds) {
            main.post(() -> keepAwake(seconds * 1000L));
        }

        @JavascriptInterface
        public void copy(String text) {
            main.post(() -> getSystemService(ClipboardManager.class)
                    .setPrimaryClip(ClipData.newPlainText("Workout progress", text)));
        }
    }
}
