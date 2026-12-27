// Co-op relay for Aetherfall: the same job as scripts/net/room_server.gd, for an online host. No dependencies.
// Start: node room_server.mjs   (port from the PORT environment variable, else 7788)
import http from "node:http";
import { createHash, randomInt } from "node:crypto";

const PORT = Number(process.env.PORT || 7788);
const MAX_PLAYERS = 4, MAX_ROOMS = 200, MAX_MESSAGE = 1 << 20, EMPTY_ROOM_MS = 600_000;
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const MAX_CLIENTS = 400, MAX_PER_ADDRESS = Number(process.env.PER_ADDRESS || 40), MAX_PER_SECOND = 500, JOIN_WITHIN_MS = 20_000; // against abuse
const rooms = new Map(); // code -> { v, members: [{ id, name, key, client }], host, locked, empty }

// ----- rooms -----

function newCode() {
  let code;
  do code = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  while (rooms.has(code));
  return code;
}
const isCode = (c) => c.length === 5 && [...c].every((x) => LETTERS.includes(x));

function announce(room) {
  const here = room.members.filter((m) => m.client);
  if (here.length && !here.some((m) => m.id === room.host)) room.host = here[0].id;
  const members = room.members.map((m) => ({ id: m.id, name: m.name, on: !!m.client }));
  for (const m of here) m.client.send({ op: "room", members, host: room.host });
}

function enter(c, code, d) {
  const room = rooms.get(code), key = String(d.key ?? "");
  let member = key && room.members.find((m) => m.key === key);
  const back = !!member;
  if (!member) {
    if (room.locked || room.members.length >= MAX_PLAYERS) return c.send({ op: "error", why: room.locked ? "started" : "full" });
    let id = 0;
    while (room.members.some((m) => m.id === id)) id++;
    member = { id, name: String(d.name ?? "").slice(0, 16), key, client: null };
    room.members.push(member);
    room.members.sort((a, b) => a.id - b.id);
  } else if (member.client) {
    const old = member.client;
    member.client = null;
    old.room = "";
    old.close();
    announce(room); // messages may have been lost, so this counts as leaving: someone else becomes host
  }
  member.client = c;
  c.room = code;
  c.id = member.id;
  room.empty = 0;
  c.send({ op: "joined", code, id: member.id, back });
  announce(room);
}

function handle(c, d) {
  const room = rooms.get(c.room);
  if (d.op === "create" && !room) {
    if (rooms.size >= MAX_ROOMS) return c.send({ op: "error", why: "busy" });
    let code = String(d.code ?? "").toUpperCase();
    if (!isCode(code) || rooms.has(code)) code = newCode();
    rooms.set(code, { v: String(d.v ?? ""), members: [], host: -1, locked: false, empty: 0 });
    enter(c, code, d);
  } else if (d.op === "join" && !room) {
    const code = String(d.code ?? "").toUpperCase();
    if (!rooms.has(code)) c.send({ op: "error", why: "no_room" });
    else if (rooms.get(code).v !== String(d.v ?? "")) c.send({ op: "error", why: "version" });
    else enter(c, code, d);
  } else if (d.op === "all" && room) {
    for (const m of room.members) m.client?.send({ op: "msg", from: c.id, d: d.d });
  } else if (d.op === "to" && room) {
    room.members.find((m) => m.id === Number(d.id))?.client?.send({ op: "msg", from: c.id, d: d.d });
  } else if (d.op === "lock" && room && room.host === c.id) room.locked = true;
}

function drop(c) {
  const room = rooms.get(c.room);
  if (!room) return;
  const m = room.members.find((x) => x.client === c);
  if (m) {
    m.client = null;
    if (!room.locked) room.members.splice(room.members.indexOf(m), 1);
  }
  announce(room);
  if (!room.members.some((x) => x.client)) {
    if (room.locked) room.empty = Date.now();
    else rooms.delete(c.room);
  }
}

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
    const second = Math.floor(Date.now() / 1000);
    if (second !== this.second) { this.second = second; this.count = 0; }
    if (++this.count > MAX_PER_SECOND) return this.close();
    if (opcode === 8) return this.close();
    if (opcode === 9) return void this.socket.write(frame(10, data));
    if (opcode === 10) return;
    this.parts.push(data);
    this.size += data.length;
    if (this.size > MAX_MESSAGE) return this.close();
    if (!last) return;
    const text = Buffer.concat(this.parts).toString("utf8");
    this.parts = []; this.size = 0;
    let d;
    try { d = JSON.parse(text); } catch { return; }
    if (d && typeof d === "object") handle(this, d);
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
  for (const [code, room] of rooms) if (room.empty && Date.now() - room.empty > EMPTY_ROOM_MS) rooms.delete(code);
}, 15_000);
server.listen(PORT, () => console.log("Aetherfall room server on port " + PORT));
