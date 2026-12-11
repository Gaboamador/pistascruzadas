package com.pistascruzadas.onlinepoc;

import android.Manifest;
import android.content.Context;
import android.net.wifi.SoftApConfiguration;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import java.util.ArrayList;
import java.util.List;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONObject;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Enumeration;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "LocalHotspot", permissions = {
    @Permission(alias = "nearbyWifi", strings = { Manifest.permission.NEARBY_WIFI_DEVICES })
})
public class LocalHotspotPlugin extends Plugin {
    private static final int PORT = 8080;
    private static final String HOST = "native-host";
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private Session current;
    private boolean destroyed;
    private final class Session {
        LocalEngineRuntime runtime;
        WifiManager.LocalOnlyHotspotReservation reservation;
        LocalHttpServer server;
        PluginCall startCall;
        boolean running;
        boolean stopping;
        boolean bridgeVerified;
        List<HotspotAddressSelector.Address> beforeHotspot;
        HotspotAddressSelector.Address address;
        final Runnable timeout = () -> fail(this, "Timeout iniciando el motor o el hotspot.");
        Session(PluginCall call) { startCall = call; }
    }
    @PluginMethod public void start(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33) { call.reject("El modo local requiere Android 13 o superior."); return; }
        if (getPermissionState("nearbyWifi") != PermissionState.GRANTED) {
            requestPermissionForAlias("nearbyWifi", call, "nearbyWifiCallback"); return;
        }
        main.post(() -> begin(call));
    }
    @PermissionCallback private void nearbyWifiCallback(PluginCall call) {
        if (getPermissionState("nearbyWifi") != PermissionState.GRANTED) { call.reject("Permiso de dispositivos cercanos denegado."); return; }
        main.post(() -> begin(call));
    }
    private boolean live(Session s) { return !destroyed && current == s && !s.stopping; }
    private void begin(PluginCall call) {
        if (destroyed || current != null) { call.reject("El servicio local ya está activo, iniciándose o deteniéndose."); return; }
        Session s = new Session(call); current = s;
        main.postDelayed(s.timeout, 45000);
        log("1/3 Cargando WebView aislado y dominio JavaScript.");
        s.runtime = new LocalEngineRuntime(getActivity(), new LocalEngineRuntime.Listener() {
            @Override public void progress(String message) { if (live(s)) log(message); }
            @Override public void ready() {
                if (!live(s)) return;
                log("Runtime listo: structuredClone, identificadores y autoprueba de partida OK.");
                s.runtime.dispatch("host", HOST, "");
            }
            @Override public void send(String id, String text) {
                if (!live(s)) return;
                if (HOST.equals(id)) {
                    try {
                        JSONObject message = new JSONObject(text);
                        if (!s.bridgeVerified && "welcome".equals(message.optString("type"))) {
                            s.runtime.dispatch("message", HOST, "{\"type\":\"ping\",\"id\":\"native-check\"}");
                        } else if (!s.bridgeVerified && "pong".equals(message.optString("type")) && "native-check".equals(message.optString("id"))) {
                            s.bridgeVerified = true;
                            log("2/3 Puente Java ↔ JavaScript verificado (welcome/ping/pong).");
                            startHotspot(s);
                            return;
                        }
                        JSObject event = new JSObject(); event.put("text", text);
                        notifyListeners("hostMessage", event);
                    } catch (Exception error) { fail(s, "Error de puente: " + error.getMessage()); }
                } else if (s.server != null) {
                    LocalHttpServer server = s.server;
                    io.execute(() -> server.sendTo(id, text));
                }
            }
            @Override public void failure(String message) { fail(s, "Runtime: " + message); }
        });
        try { s.runtime.start(getActivity()); }
        catch (Exception error) { fail(s, "No se pudo cargar el motor: " + error); }
    }
    private void startHotspot(Session s) {
        if (!live(s)) return;
        WifiManager manager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (manager == null) { fail(s, "WifiManager no disponible."); return; }
        log("3/3 Solicitando hotspot y servidor HTTP/WebSocket.");
        s.beforeHotspot = networkAddresses();
        log("Interfaces antes del hotspot: " + s.beforeHotspot);
        try {
            manager.startLocalOnlyHotspot(new WifiManager.LocalOnlyHotspotCallback() {
                @Override public void onStarted(WifiManager.LocalOnlyHotspotReservation result) {
                    if (!live(s)) { result.close(); return; }
                    s.reservation = result;
                    findHotspotAddress(s, 0);
                }
                @Override public void onFailed(int reason) { fail(s, "Android rechazó el hotspot. Código " + reason); }
                @Override public void onStopped() { if (live(s)) { s.reservation = null; fail(s, "Android detuvo el hotspot."); } }
            }, main);
        } catch (Exception error) { fail(s, "Hotspot: " + error); }
    }
    private void findHotspotAddress(Session s, int attempt) {
        if (!live(s)) return;
        List<HotspotAddressSelector.Address> after = networkAddresses();
        HotspotAddressSelector.Address candidate = HotspotAddressSelector.select(s.beforeHotspot, after);
        if (candidate == null) {
            if (attempt < 20) { main.postDelayed(() -> findHotspotAddress(s, attempt + 1), 250); return; }
            fail(s, "No se pudo identificar una IPv4 exclusiva del hotspot. Interfaces: " + after);
            return;
        }
        s.address = candidate;
        log("Interfaz elegida para el servidor: " + candidate);
        startServer(s);
    }
    private void startServer(Session s) {
        LocalHttpServer server = new LocalHttpServer(getContext(), s.address.ip, PORT, new LocalHttpServer.Listener() {
            private void dispatch(String command, String id, String text) {
                main.post(() -> { if (live(s)) s.runtime.dispatch(command, id, text); });
            }
            @Override public void open(String id) { dispatch("open", id, ""); }
            @Override public void message(String id, String text) { dispatch("message", id, text); }
            @Override public void close(String id) { dispatch("close", id, ""); }
            @Override public void log(String message) { main.post(() -> { if (live(s)) LocalHotspotPlugin.this.log(message); }); }
        });
        s.server = server;
        io.execute(() -> {
            try {
                server.start(60000, false);
                main.post(() -> {
                    if (!live(s)) return;
                    s.running = true; main.removeCallbacks(s.timeout);
                    getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    log("Servidor local listo en puerto " + PORT + ".");
                    PluginCall call = s.startCall; s.startCall = null;
                    if (call != null) call.resolve(status());
                });
            } catch (Exception error) { main.post(() -> fail(s, "Servidor: " + error)); }
        });
    }
    @PluginMethod public void hostSend(PluginCall call) {
        String text = call.getString("text");
        main.post(() -> {
            Session s = current;
            if (s == null || !live(s) || !s.running) { call.reject("El servicio local no está activo."); return; }
            if (text == null || text.length() > 32768) { call.reject("Mensaje inválido."); return; }
            s.runtime.dispatch("message", HOST, text);
            call.resolve();
        });
    }
    @PluginMethod public void generateQr(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.isEmpty() || text.length() > 1024) { call.reject("Contenido QR inválido."); return; }
        try {
            java.util.Map<com.google.zxing.EncodeHintType, Object> hints = new java.util.EnumMap<>(com.google.zxing.EncodeHintType.class);
            hints.put(com.google.zxing.EncodeHintType.CHARACTER_SET, "UTF-8");
            hints.put(com.google.zxing.EncodeHintType.MARGIN, 4);
            com.google.zxing.common.BitMatrix matrix = new com.google.zxing.qrcode.QRCodeWriter().encode(text, com.google.zxing.BarcodeFormat.QR_CODE, 0, 0, hints);
            StringBuilder path = new StringBuilder();
            for (int y = 0; y < matrix.getHeight(); y++) for (int x = 0; x < matrix.getWidth(); x++) {
                if (matrix.get(x, y)) path.append("M").append(x).append(" ").append(y).append("h1v1h-1z");
            }
            JSObject result = new JSObject(); result.put("size", matrix.getWidth()); result.put("path", path.toString()); call.resolve(result);
        } catch (Exception error) { call.reject("No se pudo generar el QR: " + error.getMessage()); }
    }
    @PluginMethod public void getStatus(PluginCall call) { main.post(() -> call.resolve(status())); }
    @PluginMethod public void stop(PluginCall call) {
        main.post(() -> {
            if (current == null) { call.resolve(status()); return; }
            if (current.stopping) { call.reject("El servicio se está deteniendo."); return; }
            shutdown(current, "Detención solicitada.", call);
        });
    }
    private void fail(Session s, String message) {
        if (!live(s)) return;
        log("ERROR: " + message);
        shutdown(s, message, null);
    }
    private void shutdown(Session s, String reason, PluginCall stopCall) {
        if (current != s || s.stopping) return;
        s.stopping = true; s.running = false;
        if (getActivity() != null) getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        main.removeCallbacks(s.timeout);
        PluginCall failedStart = s.startCall; s.startCall = null;
        if (s.runtime != null) { s.runtime.close(); s.runtime = null; }
        WifiManager.LocalOnlyHotspotReservation reservation = s.reservation; s.reservation = null;
        LocalHttpServer server = s.server; s.server = null;
        io.execute(() -> {
            try { if (server != null) server.stop(); }
            finally {
                main.post(() -> {
                    if (reservation != null) { try { reservation.close(); } catch (Exception ignored) {} }
                    if (current != s) return;
                    current = null;
                    if (!destroyed) {
                        log("Servidor, hotspot y runtime detenidos.");
                        JSObject event = new JSObject(); event.put("reason", reason);
                        notifyListeners("hotspotStopped", event);
                        if (failedStart != null) failedStart.reject(reason);
                        if (stopCall != null) stopCall.resolve(status());
                    }
                });
            }
        });
    }
    private JSObject status() {
        Session s = current;
        JSObject result = new JSObject();
        result.put("active", s != null && s.running);
        result.put("busy", s != null && !s.running);
        result.put("bridgeVerified", s != null && s.bridgeVerified);
        JSArray items = new JSArray();
        if (s != null && s.running && s.address != null) {
            JSObject item = new JSObject(); item.put("interface", s.address.name);
            item.put("url", "http://" + s.address.ip + ":" + PORT); items.put(item);
        }
        result.put("addresses", items);
        if (s != null && s.reservation != null) {
            SoftApConfiguration config = s.reservation.getSoftApConfiguration();
            result.put("ssid", config.getSsid()); result.put("password", config.getPassphrase());
        }
        return result;
    }
    private List<HotspotAddressSelector.Address> networkAddresses() {
        List<HotspotAddressSelector.Address> items = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces != null && interfaces.hasMoreElements()) {
                NetworkInterface network = interfaces.nextElement();
                if (!network.isUp() || network.isLoopback()) continue;
                Enumeration<InetAddress> ips = network.getInetAddresses();
                while (ips.hasMoreElements()) {
                    InetAddress ip = ips.nextElement();
                    if (!(ip instanceof Inet4Address) || !ip.isSiteLocalAddress() || ip.isLinkLocalAddress()) continue;
                    items.add(new HotspotAddressSelector.Address(network.getName(), ip.getHostAddress()));
                }
            }
        } catch (Exception e) { log("No se pudieron enumerar las IP: " + e.getMessage()); }
        return items;
    }
    private void log(String message) {
        if (destroyed) return;
        JSObject event = new JSObject(); event.put("message", message);
        notifyListeners("serverLog", event);
    }
    @Override protected void handleOnDestroy() {
        destroyed = true;
        if (current != null && !current.stopping) shutdown(current, "Aplicación cerrada.", null);
        io.shutdown();
        super.handleOnDestroy();
    }
}
