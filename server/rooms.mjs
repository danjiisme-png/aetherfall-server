// The rooms of the co-op relay: the same rules as scripts/net/room_server.gd. Used by room_server.mjs (Node.js) and
// worker.mjs (Cloudflare). A client is any object with send(object), close(), room ("" at first) and id.
const MAX_PLAYERS = 4, MAX_ROOMS = 200, EMPTY_ROOM_MS = 600_000;
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const MAX_MESSAGE = 1 << 20, MAX_CLIENTS = 400, MAX_PER_SECOND = 500, JOIN_WITHIN_MS = 20_000; // against abuse
export const rooms = new Map(); // code -> { v, members: [{ id, name, key, client }], host, locked, empty }

function newCode() {
  let code;
  do code = Array.from({ length: 5 }, () => LETTERS[crypto.getRandomValues(new Uint32Array(1))[0] % LETTERS.length]).join("");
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

export function handle(c, d) {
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
  } else if (d.op === "lock" && room && room.host === c.id) {
    room.locked = d.on !== false;
    if (!room.locked) { // a new round: the places of players who left are free again
      room.members = room.members.filter((m) => m.client);
      announce(room);
    }
  }
}

export function drop(c) {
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

/** Counts a message. False: this client sends far too many. */
export function allowed(c) {
  const second = Math.floor(Date.now() / 1000);
  if (second !== c.second) { c.second = second; c.count = 0; }
  return ++c.count <= MAX_PER_SECOND;
}

/** One text message of a client; anything unreadable is ignored. */
export function receive(c, text) {
  let d;
  try { d = JSON.parse(text); } catch { return; }
  if (d && typeof d === "object") handle(c, d);
}

export function sweep() {
  for (const [code, room] of rooms) if (room.empty && Date.now() - room.empty > EMPTY_ROOM_MS) rooms.delete(code);
}
