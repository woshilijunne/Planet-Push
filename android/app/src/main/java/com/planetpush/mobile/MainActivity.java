package com.planetpush.mobile;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Message;
import android.text.InputType;
import android.view.Menu;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import android.widget.Toolbar;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.net.ssl.HttpsURLConnection;

public final class MainActivity extends Activity {
    private static final int IMPORT_REQUEST = 100;
    private static final int EXPORT_REQUEST = 101;
    private static final int BACKUP_LIMIT = 120000;
    private static final String ADDRESS_KEY = "console_address";
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private SharedPreferences preferences;
    private String consoleAddress;
    private WebView webView;
    private Toolbar toolbar;
    private ProgressBar progress;
    private LinearLayout errorPanel;
    private TextView errorText;
    private ValueCallback<Uri[]> importCallback;
    private byte[] pendingBackup;
    private boolean exporting;
    private boolean pageFailed;
    private boolean clearHistoryOnLoad;
    private int sessionGeneration;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        preferences = getSharedPreferences("planet_push", MODE_PRIVATE);
        try {
            consoleAddress = ConsoleAddress.normalize(preferences.getString(ADDRESS_KEY, BuildConfig.DEFAULT_CONSOLE_URL));
        } catch (IllegalArgumentException error) {
            consoleAddress = BuildConfig.DEFAULT_CONSOLE_URL;
        }
        buildLayout();
        configureWebView();
        loadConsole();
    }

    private void buildLayout() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.rgb(247, 249, 248));
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets edges = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                        | android.view.WindowInsets.Type.displayCutout());
                android.graphics.Insets keyboard = insets.getInsets(android.view.WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, Math.max(edges.bottom, keyboard.bottom));
                return android.view.WindowInsets.CONSUMED;
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets.consumeSystemWindowInsets();
        });
        toolbar = new Toolbar(this);
        toolbar.setTitle("Planet Push");
        toolbar.setTitleTextColor(Color.rgb(29, 44, 39));
        root.addView(toolbar, new LinearLayout.LayoutParams(-1, dp(56)));
        Menu menu = toolbar.getMenu();
        menu.add(0, 1, 0, R.string.refresh).setIcon(android.R.drawable.ic_popup_sync)
                .setShowAsAction(android.view.MenuItem.SHOW_AS_ACTION_ALWAYS);
        menu.add(0, 2, 1, R.string.cloud_address).setIcon(android.R.drawable.ic_menu_preferences)
                .setShowAsAction(android.view.MenuItem.SHOW_AS_ACTION_IF_ROOM);
        menu.add(0, 3, 2, R.string.export_config);
        menu.add(0, 4, 3, R.string.open_browser);
        menu.add(0, 5, 4, R.string.clear_login);
        menu.add(0, 6, 5, R.string.about_app);
        toolbar.setOnMenuItemClickListener(item -> {
            switch (item.getItemId()) {
                case 1:
                    new AlertDialog.Builder(this).setTitle(R.string.refresh)
                            .setMessage(R.string.refresh_confirmation)
                            .setNegativeButton(android.R.string.cancel, null)
                            .setPositiveButton(R.string.refresh, (dialog, which) -> loadConsole()).show();
                    break;
                case 2: showAddressDialog(); break;
                case 3: exportConfiguration(); break;
                case 4: openExternal(consoleAddress + "/"); break;
                case 5:
                    new AlertDialog.Builder(this).setTitle(R.string.clear_login)
                            .setMessage(R.string.clear_login_confirmation)
                            .setNegativeButton(android.R.string.cancel, null)
                            .setPositiveButton(R.string.clear_login, (dialog, which) -> clearSession(this::loadConsole)).show();
                    break;
                case 6:
                    new AlertDialog.Builder(this).setTitle("Planet Push " + BuildConfig.VERSION_NAME)
                            .setMessage(R.string.about_content).setPositiveButton(android.R.string.ok, null).show();
                    break;
                default: return false;
            }
            return true;
        });
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        root.addView(progress, new LinearLayout.LayoutParams(-1, dp(3)));
        FrameLayout body = new FrameLayout(this);
        root.addView(body, new LinearLayout.LayoutParams(-1, 0, 1));
        webView = new WebView(this);
        webView.setSaveEnabled(false);
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            webView.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        }
        body.addView(webView, new FrameLayout.LayoutParams(-1, -1));
        errorPanel = new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(android.view.Gravity.CENTER);
        errorPanel.setPadding(dp(24), dp(24), dp(24), dp(24));
        errorPanel.setBackgroundColor(Color.rgb(247, 249, 248));
        errorText = new TextView(this);
        errorText.setTextSize(16);
        errorText.setGravity(android.view.Gravity.CENTER);
        errorPanel.addView(errorText, new LinearLayout.LayoutParams(-1, -2));
        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setOnClickListener(view -> loadConsole());
        errorPanel.addView(retry);
        Button address = new Button(this);
        address.setText(R.string.cloud_address);
        address.setOnClickListener(view -> showAddressDialog());
        errorPanel.addView(address);
        body.addView(errorPanel, new FrameLayout.LayoutParams(-1, -1));
        errorPanel.setVisibility(View.GONE);
        setContentView(root);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        if (android.os.Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                String url = request.getUrl().toString();
                if (ConsoleAddress.contains(consoleAddress, url)) return false;
                if (request.hasGesture() && ConsoleAddress.isHttps(url)) openExternal(url);
                else toast(R.string.blocked_link);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (!ConsoleAddress.contains(consoleAddress, url)) {
                    view.stopLoading();
                    showError(R.string.untrusted_page);
                } else {
                    pageFailed = false;
                    errorPanel.setVisibility(View.GONE);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!ConsoleAddress.contains(consoleAddress, url)) return;
                if (clearHistoryOnLoad) { view.clearHistory(); clearHistoryOnLoad = false; }
                if (!pageFailed) progress.setVisibility(View.GONE);
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError(R.string.connection_failed);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) showError(R.string.server_failed);
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (error.getUrl().equals(view.getUrl())) showError(R.string.tls_failed);
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int value) {
                progress.setProgress(value);
                progress.setVisibility(value == 100 || pageFailed ? View.GONE : View.VISIBLE);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (!ConsoleAddress.contains(consoleAddress, view.getUrl())) return false;
                cancelImport();
                importCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
                try {
                    startActivityForResult(intent, IMPORT_REQUEST);
                } catch (ActivityNotFoundException error) {
                    cancelImport();
                    toast(R.string.file_picker_unavailable);
                }
                return true;
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean dialog, boolean userGesture, Message result) {
                if (!userGesture || !ConsoleAddress.contains(consoleAddress, view.getUrl())) return false;
                WebView popup = new WebView(MainActivity.this);
                popup.getSettings().setAllowFileAccess(false);
                popup.getSettings().setAllowContentAccess(false);
                popup.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView temporary, WebResourceRequest request) {
                        openExternal(request.getUrl().toString());
                        temporary.post(temporary::destroy);
                        return true;
                    }
                });
                ((WebView.WebViewTransport) result.obj).setWebView(popup);
                result.sendToTarget();
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) { request.deny(); }
        });
        // The deployed console uses a Blob download. Fetch the safe configuration with the same session instead.
        webView.setDownloadListener((url, userAgent, disposition, type, length) -> {
            if (ConsoleAddress.isBackupBlob(consoleAddress, url)
                    && ConsoleAddress.contains(consoleAddress, webView.getUrl())) exportConfiguration();
            else toast(R.string.unsupported_download);
        });
    }

    private void loadConsole() {
        pageFailed = false;
        toolbar.setSubtitle(Uri.parse(consoleAddress).getAuthority());
        errorPanel.setVisibility(View.GONE);
        progress.setVisibility(View.VISIBLE);
        webView.loadUrl(consoleAddress + "/");
    }

    private void showAddressDialog() {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(consoleAddress);
        input.setSelectAllOnFocus(true);
        input.setContentDescription(getString(R.string.cloud_address));
        int margin = dp(20);
        LinearLayout container = new LinearLayout(this);
        container.setPadding(margin, dp(8), margin, 0);
        container.addView(input, new LinearLayout.LayoutParams(-1, -2));
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle(R.string.cloud_address)
                .setView(container).setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(R.string.connect, null).create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String next;
            try {
                next = ConsoleAddress.normalize(input.getText().toString());
            } catch (IllegalArgumentException error) {
                input.setError(getString(R.string.address_invalid));
                return;
            }
            dialog.dismiss();
            if (next.equals(consoleAddress)) return;
            consoleAddress = next;
            preferences.edit().putString(ADDRESS_KEY, next).apply();
            clearSession(this::loadConsole);
        }));
        dialog.show();
    }

    private void clearSession(Runnable completed) {
        sessionGeneration++;
        cancelImport();
        pendingBackup = null;
        webView.stopLoading();
        webView.setVisibility(View.INVISIBLE);
        clearHistoryOnLoad = true;
        webView.clearHistory();
        webView.clearCache(true);
        webView.clearFormData();
        WebStorage.getInstance().deleteAllData();
        CookieManager.getInstance().removeAllCookies(removed -> {
            CookieManager.getInstance().flush();
            if (!isFinishing() && !isDestroyed()) { webView.setVisibility(View.VISIBLE); completed.run(); }
        });
    }

    private void exportConfiguration() {
        if (exporting || pendingBackup != null) return;
        final String address = consoleAddress;
        final int generation = sessionGeneration;
        final String cookie = CookieManager.getInstance().getCookie(address + "/");
        if (cookie == null || cookie.isEmpty()) {
            toast(R.string.login_required);
            return;
        }
        exporting = true;
        io.execute(() -> {
            byte[] backup = null;
            int failure = R.string.export_failed;
            HttpsURLConnection connection = null;
            try {
                connection = (HttpsURLConnection) new java.net.URL(address + "/admin/config").openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(20000);
                connection.setRequestProperty("Cookie", cookie);
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("Cache-Control", "no-store");
                int status = connection.getResponseCode();
                if (status == 401) failure = R.string.login_required;
                if (status != 200) throw new java.io.IOException("Configuration request failed.");
                try (InputStream source = connection.getInputStream(); ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                    byte[] chunk = new byte[4096];
                    int count;
                    while ((count = source.read(chunk)) != -1) {
                        if (buffer.size() + count > BACKUP_LIMIT) throw new java.io.IOException("Configuration exceeds limit.");
                        buffer.write(chunk, 0, count);
                    }
                    backup = ConfigBackup.fromConfiguration(buffer.toString("UTF-8")).getBytes(StandardCharsets.UTF_8);
                }
            } catch (Exception error) {
                // Do not log responses or cookies from the authenticated request.
            } finally {
                if (connection != null) connection.disconnect();
            }
            byte[] result = backup;
            int message = failure;
            runOnUiThread(() -> {
                exporting = false;
                if (isFinishing() || isDestroyed() || !address.equals(consoleAddress) || generation != sessionGeneration) return;
                if (result == null) { toast(message); return; }
                pendingBackup = result;
                SimpleDateFormat date = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
                date.setTimeZone(TimeZone.getTimeZone("Asia/Shanghai"));
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/json").putExtra(Intent.EXTRA_TITLE, "zsxq-watches-" + date.format(new Date()) + ".json");
                try { startActivityForResult(intent, EXPORT_REQUEST); }
                catch (ActivityNotFoundException error) { pendingBackup = null; toast(R.string.file_picker_unavailable); }
            });
        });
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        if (request == IMPORT_REQUEST) {
            ValueCallback<Uri[]> callback = importCallback;
            importCallback = null;
            if (callback != null) callback.onReceiveValue(uri == null ? null : new Uri[]{uri});
        } else if (request == EXPORT_REQUEST) {
            byte[] backup = pendingBackup;
            pendingBackup = null;
            if (uri == null || backup == null) return;
            Uri target = uri;
            io.execute(() -> {
                boolean saved = false;
                try (OutputStream output = getContentResolver().openOutputStream(target, "wt")) {
                    if (output != null) { output.write(backup); saved = true; }
                } catch (Exception error) {
                    // Providers can revoke access while the picker is open.
                }
                boolean success = saved;
                runOnUiThread(() -> { if (!isFinishing() && !isDestroyed()) toast(success ? R.string.export_saved : R.string.export_failed); });
            });
        }
    }

    private void openExternal(String value) {
        if (!ConsoleAddress.isHttps(value)) { toast(R.string.blocked_link); return; }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(value)).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException error) { toast(R.string.browser_unavailable); }
    }

    private void cancelImport() {
        if (importCallback != null) { importCallback.onReceiveValue(null); importCallback = null; }
    }

    private void showError(int message) {
        pageFailed = true;
        progress.setVisibility(View.GONE);
        errorText.setText(message);
        errorPanel.setVisibility(View.VISIBLE);
    }

    private void toast(int message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (!ConsoleAddress.contains(consoleAddress, webView.getUrl()) || pageFailed) { super.onBackPressed(); return; }
        webView.evaluateJavascript("(() => { const dialog = document.querySelector('dialog[open]'); if (!dialog) return false; dialog.close(); return true; })()", closed -> {
            if ("true".equals(closed) || isFinishing() || isDestroyed()) return;
            if (webView.canGoBack()) webView.goBack(); else finish();
        });
    }

    @Override
    protected void onResume() { super.onResume(); if (webView != null) webView.onResume(); }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        cancelImport();
        pendingBackup = null;
        if (webView != null) {
            webView.stopLoading();
            ((FrameLayout) webView.getParent()).removeView(webView);
            webView.destroy();
        }
        io.shutdownNow();
        super.onDestroy();
    }
}
