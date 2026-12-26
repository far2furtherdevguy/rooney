package com.lastfall.game;

import android.Manifest;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.WifiManager;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Minimal UDP for LAN play: bind, send, broadcast, and receive events. */
@CapacitorPlugin(name = "LanUdp", permissions = {
    @Permission(alias = "lan", strings = { "android.permission.ACCESS_LOCAL_NETWORK" })
})
public class LanUdpPlugin extends Plugin {
    private DatagramSocket socket;
    private WifiManager.MulticastLock lock;
    private final ExecutorService sender = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void start(PluginCall call) {
        // Android 17 and later asks the user before any local network traffic.
        if (Build.VERSION.SDK_INT >= 37 && getPermissionState("lan") != PermissionState.GRANTED) {
            requestPermissionForAlias("lan", call, "lanResult");
            return;
        }
        open(call);
    }

    @PermissionCallback
    private void lanResult(PluginCall call) {
        if (getPermissionState("lan") == PermissionState.GRANTED) open(call);
        else call.reject("Local network permission was denied");
    }

    private void open(PluginCall call) {
        close();
        try {
            int port = call.getInt("port", 0);
            DatagramSocket s = new DatagramSocket(null);
            s.setReuseAddress(true);
            s.setBroadcast(true);
            s.bind(new InetSocketAddress(port));
            // A joiner on a hotspot without internet must not be routed over mobile data.
            if (port == 0) bindToWifi(s);
            socket = s;
            WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            lock = wifi.createMulticastLock("lastfall");
            lock.setReferenceCounted(false);
            lock.acquire();
            new Thread(() -> receive(s)).start();

            JSArray addresses = new JSArray();
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress a : ni.getInterfaceAddresses()) {
                    if (a.getAddress() instanceof Inet4Address && a.getAddress().isSiteLocalAddress()) {
                        addresses.put(a.getAddress().getHostAddress());
                    }
                }
            }
            JSObject out = new JSObject();
            out.put("addresses", addresses);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Could not open the network: " + e.getMessage());
        }
    }

    private void bindToWifi(DatagramSocket s) {
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities c = cm.getNetworkCapabilities(n);
            if (c != null && c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                try { n.bindSocket(s); } catch (Exception ignored) { }
                return;
            }
        }
    }

    private void receive(DatagramSocket s) {
        byte[] buffer = new byte[16384];
        while (!s.isClosed()) {
            try {
                DatagramPacket p = new DatagramPacket(buffer, buffer.length);
                s.receive(p);
                JSObject m = new JSObject();
                m.put("from", p.getAddress().getHostAddress() + ":" + p.getPort());
                m.put("data", new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8));
                notifyListeners("message", m);
            } catch (Exception e) {
                if (s.isClosed()) return;
            }
        }
    }

    @PluginMethod
    public void send(PluginCall call) {
        String host = call.getString("host");
        String data = call.getString("data");
        int port = call.getInt("port", 0);
        sender.execute(() -> {
            try {
                byte[] b = data.getBytes(StandardCharsets.UTF_8);
                socket.send(new DatagramPacket(b, b.length, InetAddress.getByName(host), port));
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void broadcast(PluginCall call) {
        String data = call.getString("data");
        int port = call.getInt("port", 0);
        sender.execute(() -> {
            byte[] b = data.getBytes(StandardCharsets.UTF_8);
            // Send on every interface's own broadcast address; hotspots often drop 255.255.255.255.
            try {
                for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!ni.isUp() || ni.isLoopback()) continue;
                    for (InterfaceAddress a : ni.getInterfaceAddresses()) {
                        if (a.getBroadcast() == null) continue;
                        try { socket.send(new DatagramPacket(b, b.length, a.getBroadcast(), port)); } catch (Exception ignored) { }
                    }
                }
                try { socket.send(new DatagramPacket(b, b.length, InetAddress.getByName("255.255.255.255"), port)); } catch (Exception ignored) { }
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        sender.execute(() -> { close(); call.resolve(); });
    }

    private void close() {
        if (socket != null) socket.close();
        socket = null;
        if (lock != null && lock.isHeld()) lock.release();
    }

    @Override
    protected void handleOnDestroy() {
        close();
    }
}
