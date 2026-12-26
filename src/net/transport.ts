// How phones talk. The app finds games over UDP; play runs over TCP (WebSocket) to the host's
// Kotlin server, which browsers can join too. Two windows on one device use BroadcastChannel.
import { Capacitor, registerPlugin, PluginListenerHandle } from '@capacitor/core';

export const PORT = 47911;

export interface Transport {
  /** Returns this device's LAN addresses. */
  open(host: boolean, onMessage: (from: string, data: string) => void): Promise<string[]>;
  send(to: string, data: string): void;
  broadcast(data: string): void;
  close(): void;
}

interface LanUdp {
  start(o: { port: number }): Promise<{ addresses: string[] }>;
  send(o: { host: string; port: number; data: string }): Promise<void>;
  broadcast(o: { port: number; data: string }): Promise<void>;
  stop(): Promise<void>;
  addListener(e: 'message', cb: (m: { from: string; data: string }) => void): Promise<PluginListenerHandle>;
}
const udp = registerPlugin<LanUdp>('LanUdp');

interface LanServer {
  start(o: { port: number }): Promise<void>;
  send(o: { to: string; data: string }): Promise<void>;
  stop(): Promise<void>;
  addListener(e: 'message', cb: (m: { from: string; data: string }) => void): Promise<PluginListenerHandle>;
}
export const TCP_PORT = 47912;
const native = Capacitor.isNativePlatform();
// Tests put a stand-in server on window to drive the real Kotlin code from a desktop browser.
const server: LanServer | null = (window as any).__lanServer ?? (native ? registerPlugin<LanServer>('LanServer') : null);

/** "ip" or "ip:udpPort" or "ip:47912" all mean the host's TCP port. */
function url(addr: string) {
  const [host, port] = addr.split(':');
  return `ws://${host}:${!port || Number(port) === PORT ? TCP_PORT : port}`;
}

class LanTransport implements Transport {
  private listeners: PluginListenerHandle[] = [];
  private ch = native ? null : new BroadcastChannel('lastfall-lan');
  private me = 'tab-' + Math.random().toString(36).slice(2, 7);
  private sockets = new Map<string, WebSocket>();
  private servedBy = '';
  private hosting = false;
  private closed = false;
  private onMessage: (from: string, data: string) => void = () => {};

  async open(host: boolean, onMessage: (from: string, data: string) => void) {
    this.onMessage = onMessage;
    this.hosting = host;
    if (this.ch) this.ch.onmessage = (e) => { if (e.data.to === '*' || e.data.to === this.me) onMessage(e.data.from, e.data.data); };
    let addresses: string[] = native ? [] : [this.me];
    // UDP first: it asks for the local network permission.
    if (native) {
      this.listeners.push(await udp.addListener('message', (m) => onMessage(m.from, m.data)));
      addresses = (await udp.start({ port: host ? PORT : 0 })).addresses;
    }
    if (host && server) {
      this.listeners.push(await server.addListener('message', (m) => onMessage(m.from, m.data)));
      await server.start({ port: TCP_PORT });
    }
    // A page the host served knows where its host is, so the game shows up by itself.
    if (!host && !native && location.protocol === 'http:') {
      fetch('lastfall-host').then((r) => r.text()).then((t) => { if (t === 'lastfall') this.servedBy = location.hostname + ':' + (location.port || '80'); }).catch(() => {});
    }
    return addresses;
  }

  private tcp(addr: string, data: string) {
    let s = this.sockets.get(addr);
    if (!s || s.readyState > WebSocket.OPEN) {
      try { s = new WebSocket(url(addr)); } catch { return; }
      s.onmessage = (e) => { if (!this.closed) this.onMessage(addr, String(e.data)); };
      this.sockets.set(addr, s);
    }
    // Still connecting: the caller repeats itself, so nothing needs queueing.
    if (s.readyState === WebSocket.OPEN && s.bufferedAmount < 1 << 18) s.send(data);
  }

  send(to: string, data: string) {
    if (to.startsWith('ws-')) void server?.send({ to, data }).catch(() => {});
    else if (to.startsWith('tab-')) this.ch?.postMessage({ from: this.me, to, data });
    else if (!this.hosting) this.tcp(to, data);
    else if (native) {
      const i = to.lastIndexOf(':');
      udp.send({ host: to.slice(0, i), port: Number(to.slice(i + 1)), data }).catch(() => {});
    }
  }
  broadcast(data: string) {
    this.ch?.postMessage({ from: this.me, to: '*', data });
    if (native) udp.broadcast({ port: PORT, data }).catch(() => {});
    else if (this.servedBy) this.tcp(this.servedBy, data);
  }
  close() {
    this.closed = true;
    this.listeners.forEach((l) => void l.remove());
    this.sockets.forEach((s) => s.close());
    this.ch?.close();
    if (native) void udp.stop();
    if (this.hosting) void server?.stop();
  }
}

export const makeTransport = (): Transport => new LanTransport();
/** True when this device can accept phones over the network (the app). */
export const canServe = !!server;
