package com.pistascruzadas.onlinepoc;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceError;
import android.webkit.WebResourceResponse;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.ConsoleMessage;
import org.json.JSONObject;
import java.io.InputStream;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

// All WebView access is confined to the Android main thread. No external pages
// or network content are allowed in the WebView with the privileged bridge.
public final class LocalEngineRuntime {
    interface Listener {
        void ready();
        void progress(String message);
        void send(String id, String text);
        void failure(String message);
    }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private WebView view;
    private boolean ready;
    private boolean closed;
    private boolean scriptStarted;
    private String stage = "carga del documento";
    private static final String ENGINE_URL = "https://local-engine.invalid/";
    private final Runnable timeout = () -> fail("Timeout inicializando el WebView del motor. Última etapa: " + stage);
    private void progress(String message) {
        stage = message;
        listener.progress("Runtime: " + message);
    }
    LocalEngineRuntime(Context context, Listener listener) { this.listener = listener; }
    void start(Context context) throws Exception {
        final String script;
        try (InputStream in = context.getAssets().open("local-engine/engine.js")) {
            script = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
        progress("bundle leído (" + script.length() + " caracteres).");
        view = new WebView(context);
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(false);
        view.getSettings().setBlockNetworkLoads(true);
        view.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        view.addJavascriptInterface(new Bridge(), "NativeLocalEngine");
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap favicon) {
                if (!closed && !scriptStarted) progress("documento iniciando.");
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError error) {
                if (r.isForMainFrame()) fail("Carga del documento: " + error.getErrorCode() + " " + error.getDescription());
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (closed || scriptStarted || !ENGINE_URL.equals(url)) return;
                scriptStarted = true;
                progress("documento cargado; comprobando puente.");
                v.evaluateJavascript("typeof globalThis.NativeLocalEngine !== 'undefined' && typeof globalThis.NativeLocalEngine.randomId === 'function'", result -> {
                    if (closed) return;
                    if (!"true".equals(result)) { fail("Puente NativeLocalEngine no disponible: " + result); return; }
                    progress("puente disponible; ejecutando bundle.");
                    v.evaluateJavascript(script + "\n;typeof globalThis.localEngineDispatch === 'function'", value -> {
                        if (closed || ready) return;
                        progress("bundle evaluado; dispatch=" + value + "; esperando ready.");
                        if (!"true".equals(value)) fail("El bundle no instaló localEngineDispatch: " + value);
                    });
                });
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                fail("El proceso del WebView del motor terminó."); return true;
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage message) {
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) fail("JavaScript: " + message.message());
                return true;
            }
        });
        // A small trusted HTML document with an HTTPS origin; the bundle is
        // evaluated only after the document and native bridge are available.
        String html = "<!doctype html><meta charset=utf-8>"
            + "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">"
            + "<title>Local engine</title>";
        main.postDelayed(timeout, 15000);
        view.loadDataWithBaseURL(ENGINE_URL, html, "text/html", "UTF-8", null);
    }
    private void fail(String message) { main.post(() -> { if (!closed) listener.failure(message); }); }
    void dispatch(String command, String id, String text) {
        if (!ready || closed || view == null) return;
        view.evaluateJavascript("globalThis.localEngineDispatch(" + JSONObject.quote(command) + "," + JSONObject.quote(id) + "," + JSONObject.quote(text) + ")", null);
    }
    void close() {
        closed = true; ready = false; main.removeCallbacks(timeout);
        if (view != null) { view.removeJavascriptInterface("NativeLocalEngine"); view.destroy(); view = null; }
    }
    public final class Bridge {
        @JavascriptInterface public String randomId() { return UUID.randomUUID().toString(); }
        @JavascriptInterface public void ready() { main.post(() -> { if (!closed && !ready) { ready = true; main.removeCallbacks(timeout); listener.ready(); } }); }
        @JavascriptInterface public void send(String id, String text) { main.post(() -> { if (!closed) listener.send(id, text); }); }
        @JavascriptInterface public void failure(String message) { main.post(() -> fail(message)); }
    }
}
