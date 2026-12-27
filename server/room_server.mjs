// Co-op relay for Aetherfall as a Node.js program. No dependencies; the rooms themselves are in rooms.mjs.
// Start: node room_server.mjs   (port from the PORT environment variable, else 7788)
import http from "node:http";
import { createHash } from "node:crypto";
import { MAX_CLIENTS, MAX_MESSAGE, JOIN_WITHIN_MS, allowed, drop, receive, rooms, sweep } from "./rooms.mjs";

const PORT = Number(process.env.PORT || 7788);
const MAX_PER_ADDRESS = Number(process.env.PER_ADDRESS || 40);

// ----- WebSocket (RFC 6455, text messages only) -----

function frame(opcode, payload) {
  const n = payload.length;
  let head;
  if (n < 126) head = Buffer.from([0x80 | opcode, n]);
  else if (n < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(n, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([head, payload]);
}

class Client {
  constructor(socket, address) {
    this.address = address; this.since = Date.now(); this.second = 0; this.count = 0;
    this.socket = socket; this.room = ""; this.id = -1; this.alive = true; this.closed = false;
    this.buffer = Buffer.alloc(0); this.parts = []; this.size = 0;
    socket.setNoDelay(true);
    socket.on("data", (b) => this.read(b));
    socket.on("close", () => this.end());
    socket.on("error", () => this.end());
  }
  send(data) { if (!this.closed) this.socket.write(frame(1, Buffer.from(JSON.stringify(data)))); }
  close() { if (!this.closed) this.socket.end(frame(8, Buffer.from([0x03, 0xe8]))); this.end(); }
  end() { if (this.closed) return; this.closed = true; clients.delete(this); this.socket.destroySoon(); drop(this); }
  read(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (!this.closed) {
      const b = this.buffer;
      if (b.length < 2) return;
      let n = b[1] & 0x7f, at = 2;
      if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (b.length < 10) return; n = Number(b.readBigUInt64BE(2)); at = 10; }
      if (!(b[1] & 0x80) || n > MAX_MESSAGE) return this.close(); // clients must mask
      if (b.length < at + 4 + n) return;
      const mask = b.subarray(at, at + 4), data = Buffer.from(b.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      this.buffer = b.subarray(at + 4 + n);
      this.message(b[0] & 0x0f, !!(b[0] & 0x80), data);
    }
  }
  message(opcode, last, data) {
    this.alive = true;
    if (!allowed(this)) return this.close();
    if (opcode === 8) return this.close();
    if (opcode === 9) return void this.socket.write(frame(10, data));
    if (opcode === 10) return;
    this.parts.push(data);
    this.size += data.length;
    if (this.size > MAX_MESSAGE) return this.close();
    if (!last) return;
    const text = Buffer.concat(this.parts).toString("utf8");
    this.parts = []; this.size = 0;
    receive(this, text);
  }
}

const clients = new Set();
const server = http.createServer((_req, res) => res.end(`Aetherfall room server is running. Rooms: ${rooms.size}\n`));
server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  // behind a hosting proxy the player's address is in this header
  const address = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress).split(",")[0].trim();
  const same = [...clients].filter((c) => c.address === address).length;
  if (!key || clients.size >= MAX_CLIENTS || same >= MAX_PER_ADDRESS) return socket.destroy();
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
  clients.add(new Client(socket, address));
});
setInterval(() => {
  for (const c of clients) {
    if (!c.alive || (!c.room && Date.now() - c.since > JOIN_WITHIN_MS)) { c.end(); continue; }
    c.alive = false;
    c.socket.write(frame(9, Buffer.alloc(0)));
  }
  sweep();
}, 15_000);
server.listen(PORT, () => console.log("Aetherfall room server on port " + PORT));
