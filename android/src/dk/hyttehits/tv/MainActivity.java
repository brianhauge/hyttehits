package dk.hyttehits.tv;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

/** Shows the TV version of the game in a full-screen browser. */
public class MainActivity extends Activity {
    private WebView web;
    private TextView offline;
    private boolean failed;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);

        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.background));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        // Songs start by themselves
        settings.setMediaPlaybackRequiresUserGesture(false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new Client());

        offline = new TextView(this);
        offline.setText(R.string.offline);
        offline.setTextColor(0xffffffff);
        offline.setTextSize(24);
        offline.setGravity(Gravity.CENTER);
        offline.setBackgroundColor(getColor(R.color.background));
        offline.setVisibility(View.GONE);
        offline.setFocusable(true);
        offline.setOnClickListener(view -> load());

        FrameLayout layout = new FrameLayout(this);
        layout.addView(web);
        layout.addView(offline);
        setContentView(layout);
        load();
    }

    private void load() {
        failed = false;
        web.loadUrl(getString(R.string.url));
    }

    private void showOffline() {
        failed = true;
        offline.setVisibility(View.VISIBLE);
        offline.requestFocus();
    }

    /** The page decides what Back does, and answers whether to leave the app. */
    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (keyCode != KeyEvent.KEYCODE_BACK || event.isCanceled()) return super.onKeyUp(keyCode, event);
        if (offline.getVisibility() == View.VISIBLE) {
            finish();
        } else {
            web.evaluateJavascript("window.tvBack ? tvBack() : true", leave -> {
                if (!"false".equals(leave)) finish();
            });
        }
        return true;
    }

    @Override
    protected void onStart() {
        super.onStart();
        web.onResume();
    }

    /** Stops the music when the app is no longer visible. */
    @Override
    protected void onStop() {
        web.onPause();
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    private class Client extends WebViewClient {
        /** Links in the video player must not lead away from the game. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            String home = Uri.parse(getString(R.string.url)).getHost();
            return request.isForMainFrame() && !home.equals(request.getUrl().getHost());
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showOffline();
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame()) showOffline();
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (failed) return;
            offline.setVisibility(View.GONE);
            web.requestFocus();
        }

        /** Start over if the browser runs out of memory. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            recreate();
            return true;
        }
    }
}
