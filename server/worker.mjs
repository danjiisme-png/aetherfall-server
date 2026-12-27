// Co-op relay for Aetherfall on Cloudflare Workers (free plan). The rooms themselves are in rooms.mjs.
// Every player must reach the same rooms, so one single Durable Object holds them all, in memory.
import { MAX_CLIENTS, MAX_MESSAGE, JOIN_WITHIN_MS, allowed, drop, receive, rooms, sweep } from "./rooms.mjs";

const MAX_PER_ADDRESS = 40;
const SILENT_MS = 90_000; // the game says "ping" every 20 seconds; whoever is silent this long is gone

class Client {
  constructor(socket, address, clients) {
    this.socket = socket; this.address = address; this.clients = clients;
    this.room = ""; this.id = -1; this.second = 0; this.count = 0;
    this.since = this.heard = Date.now();
    this.closed = false;
    socket.addEventListener("message", (e) => {
      this.heard = Date.now();
      if (this.closed) return;
      if (typeof e.data !== "string" || e.data.length > MAX_MESSAGE || !allowed(this)) return this.close();
      receive(this, e.data);
    });
    socket.addEventListener("close", () => this.close());
    socket.addEventListener("error", () => this.close());
  }
  send(data) { if (!this.closed) try { this.socket.send(JSON.stringify(data)); } catch { /* its close event follows */ } }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.clients.delete(this);
    try { this.socket.close(1000); } catch { /* already closed */ }
    drop(this);
  }
}

export class Rooms {
  constructor() { this.clients = new Set(); this.timer = null; }

  async fetch(request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return new Response(`Aetherfall room server is running. Rooms: ${rooms.size}\n`);
    const address = request.headers.get("CF-Connecting-IP") ?? "";
    const same = [...this.clients].filter((c) => c.address === address).length;
    if (this.clients.size >= MAX_CLIENTS || same >= MAX_PER_ADDRESS) return new Response("Too many players\n", { status: 503 });
    const [theirs, ours] = Object.values(new WebSocketPair());
    ours.accept();
    this.clients.add(new Client(ours, address, this.clients));
    this.timer ??= setInterval(() => this.check(), 15_000);
    return new Response(null, { status: 101, webSocket: theirs });
  }

  check() {
    const now = Date.now();
    for (const c of [...this.clients]) if (now - c.heard > SILENT_MS || (!c.room && now - c.since > JOIN_WITHIN_MS)) c.close();
    sweep();
    if (!this.clients.size) { clearInterval(this.timer); this.timer = null; } // lets the object rest
  }
}

export default {
  fetch(request, env) {
    return env.ROOMS.get(env.ROOMS.idFromName("all"), { locationHint: "apac" }).fetch(request);
  },
};
