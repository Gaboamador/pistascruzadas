package com.pistascruzadas.onlinepoc;

import android.content.Context;
import java.io.InputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import fi.iki.elonen.NanoWSD;

// This transport never interprets game operations and never exposes the host
// channel or the packaged runtime. Each socket gets a native connection ID.
final class LocalHttpServer extends NanoWSD {
    interface Listener {
        void open(String id);
        void message(String id, String text);
        void close(String id);
        void log(String message);
    }
    private final Context context;
    private final String authority;
    private final Listener listener;
    private final ConcurrentHashMap<String, GuestSocket> sockets = new ConcurrentHashMap<>();
    LocalHttpServer(Context context, String ip, int port, Listener listener) {
        super(ip, port);
        this.authority = ip + ":" + port;
        this.context = context.getApplicationContext();
        this.listener = listener;
    }
    @Override public Response serve(IHTTPSession session) {
        String host = session.getHeaders().get("host");
        if (!authority.equals(host)) {
            return newFixedLengthResponse(Response.Status.FORBIDDEN, MIME_PLAINTEXT, "Usá la dirección IPv4 local indicada por el anfitrión.");
        }
        if (isWebsocketRequested(session)) {
            String origin = session.getHeaders().get("origin");
            if (!"/ws".equals(session.getUri()) || host == null || !("http://" + host).equals(origin)) {
                return newFixedLengthResponse(Response.Status.FORBIDDEN, MIME_PLAINTEXT, "WebSocket no autorizado.");
            }
        }
        return super.serve(session);
    }
    @Override protected WebSocket openWebSocket(IHTTPSession handshake) { return new GuestSocket(handshake); }
    private final class GuestSocket extends WebSocket {
        final String id = UUID.randomUUID().toString();
        GuestSocket(IHTTPSession handshake) { super(handshake); }
        @Override protected void onOpen() {
            sockets.put(id, this);
            listener.open(id);
            listener.log("WebSocket invitado abierto.");
        }
        @Override protected void onMessage(WebSocketFrame frame) {
            if (frame.getOpCode() != WebSocketFrame.OpCode.Text) {
                try { close(WebSocketFrame.CloseCode.UnsupportedData, "Solo JSON de texto", false); } catch (IOException ignored) {}
                return;
            }
            String text = frame.getTextPayload();
            if (text == null || text.length() > 32768) {
                try { close(WebSocketFrame.CloseCode.PolicyViolation, "Mensaje inválido", false); } catch (IOException ignored) {}
                return;
            }
            listener.message(id, text);
        }
        @Override protected void onClose(WebSocketFrame.CloseCode code, String reason, boolean remote) {
            sockets.remove(id, this);
            listener.close(id);
            listener.log("WebSocket invitado cerrado.");
        }
        @Override protected void onPong(WebSocketFrame pong) {}
        @Override protected void onException(IOException error) { listener.log("WebSocket: " + error.getClass().getSimpleName()); }
    }
    // Called from the I/O executor, never from Android's main thread.
    void sendTo(String id, String text) {
        GuestSocket socket = sockets.get(id);
        if (socket == null || !socket.isOpen()) return;
        try { socket.send(text); }
        catch (IOException error) {
            listener.log("No se pudo entregar un mensaje al invitado.");
            try { socket.close(WebSocketFrame.CloseCode.InternalServerError, "Error de transporte", false); } catch (IOException ignored) {}
        }
    }
    @Override protected Response serveHttp(IHTTPSession session) {
        if (session.getMethod() != Method.GET) return newFixedLengthResponse(Response.Status.METHOD_NOT_ALLOWED, MIME_PLAINTEXT, "Método no permitido.");
        String uri = session.getUri();
        listener.log("HTTP " + uri + " desde " + session.getRemoteIpAddress());
        if ("/health".equals(uri)) return newFixedLengthResponse(Response.Status.OK, "application/json", "{\"status\":\"ok\",\"server\":\"android-local\"}");
        if (uri.matches("/|/index\\.html|/unirse|/mesa/[A-Z0-9]{1,32}(/preparar)?")) return asset("index.html", "text/html; charset=utf-8");
        // Only public Vite output. Never expose local-engine or native assets.
        if (!uri.matches("/(assets|icons)/[A-Za-z0-9_ .-]+" ) && !uri.equals("/favicon.svg")) return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Recurso no encontrado.");
        if (uri.contains("..")) return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Recurso no encontrado.");
        String lower = uri.toLowerCase(java.util.Locale.ROOT);
        String mime = lower.endsWith(".js") ? "application/javascript" : lower.endsWith(".css") ? "text/css" : lower.endsWith(".svg") ? "image/svg+xml" : lower.endsWith(".png") ? "image/png" : lower.endsWith(".ttf") ? "font/ttf" : lower.endsWith(".woff2") ? "font/woff2" : lower.endsWith(".woff") ? "font/woff" : null;
        if (mime == null) return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Recurso no encontrado.");
        return asset(uri.substring(1), mime);
    }
    private Response asset(String name, String mime) {
        try (InputStream in = context.getAssets().open("public/" + name)) {
            byte[] bytes = in.readAllBytes();
            Response response = newFixedLengthResponse(Response.Status.OK, mime, new ByteArrayInputStream(bytes), bytes.length);
            // Vite fingerprints assets; HTML and other files must remain fresh.
            boolean fingerprinted = name.matches("assets/[^/]+-[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9]+" );
            response.addHeader("Cache-Control", fingerprinted ? "private, max-age=3600" : "no-store");
            listener.log("HTTP 200 " + name + " (" + bytes.length + " bytes)");
            response.addHeader("X-Content-Type-Options", "nosniff");
            return response;
        } catch (IOException e) {
            listener.log("Error leyendo recurso web: " + name);
            return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Recurso no disponible.");
        }
    }
}
