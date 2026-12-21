const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const { randomInt } = require("node:crypto");
const rooms = new Map();

const server = http.createServer((req, res) => {
  const file = path.join(__dirname, "index.html");
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Spiel noch nicht hochgeladen");
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 512 });

function send(ws, data) {
  if (ws.readyState === 1) ws.send(JSON.stringify(data));
}

function makeRoom(host, pace) {
  const players = [host];
  let state, queues, loop;
  const sync = () =>
    players.forEach((p) =>
      send(p, { state, names: players.map((player) => player.nickname) }),
    );
  function init() {
    queues = [[], []];
    state = {
      r: (state?.r || 0) + 1,
      p: pace,
      s: [
        [105, 104, 103],
        [294, 295, 296],
      ],
      d: [0, 2],
      f: 189,
      a: [false, false],
      phase: "wait",
      wins: state?.wins || [0, 0],
    };
  }
  function confirmReady(i) {
    if (!["wait", "end"].includes(state.phase)) return;
    state.a[i] = true;
    if (state.a.every(Boolean)) {
      init();
      state.phase = "count";
      state.count = 3;
      loop = setInterval(() => {
        if (--state.count === 0) {
          clearInterval(loop);
          state.phase = "play";
          loop = setInterval(step, state.p);
        }
        sync();
      }, 1000);
    }
    sync();
  }
  function turn(i, d) {
    const q = queues[i],
      prev = q.at(-1) ?? state.d[i];
    if (state.phase === "play" && q.length < 2 && prev % 2 !== d % 2) q.push(d);
  }
  function step() {
    const { s, d, f } = state;
    const heads = s.map(([h], i) => {
      d[i] = queues[i].shift() ?? d[i];
      return (
        (((h % 20) + [1, 0, -1, 0][d[i]] + 20) % 20) +
        20 * ((Math.floor(h / 20) + [0, 1, 0, -1][d[i]] + 20) % 20)
      );
    });
    const bodies = s.map((a, i) => (heads[i] === f ? a : a.slice(0, -1)));
    const dead = heads.map(
      (h) => heads[0] === heads[1] || bodies.some((a) => a.includes(h)),
    );
    if (!dead.some(Boolean)) {
      state.s = bodies.map((a, i) => [heads[i], ...a]);
      if (heads.includes(f)) {
        const used = new Set(state.s.flat()),
          free = Array.from({ length: 400 }, (_, i) => i).filter(
            (i) => !used.has(i),
          );
        if (free.length) state.f = free[randomInt(free.length)];
        else {
          state.f = -1;
          dead.fill(true);
        }
      }
    }
    if (dead.some(Boolean)) {
      clearInterval(loop);
      state.phase = "end";
      state.w = dead[0] === dead[1] ? 2 : dead[0] ? 1 : 0;
      if (state.w < 2) state.wins[state.w]++;
    }
    sync();
  }

  init();
  return {
    players,
    sync,
    close() {
      clearInterval(loop);
    },
    input(i, msg) {
      if (msg.round !== state.r || players.length !== 2) return;
      if (msg.ready === true && !state.a[i]) confirmReady(i);
      else if (Number.isInteger(msg.dir) && msg.dir >= 0 && msg.dir <= 3)
        turn(i, msg.dir);
    },
  };
}

wss.on("connection", (ws) => {
  let room, code, player;
  ws.alive = true;
  ws.on("pong", () => (ws.alive = true));
  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    if (room) return room.input(player, msg);
    const name =
      typeof msg.name === "string" ? msg.name.trim().replace(/\s+/g, " ") : "";
    if (
      !name ||
      name.length > 18 ||
      /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(name)
    )
      return send(ws, {
        error: "Bitte einen gültigen Namen eingeben (max. 18 Zeichen).",
      });
    ws.nickname = name;
    if (msg.type === "create") {
      if (rooms.size >= 10000) return send(ws, { error: "Server voll." });
      do {
        code = String(randomInt(100000, 1000000));
      } while (rooms.has(code));
      room = makeRoom(ws, [85, 145, 230].includes(msg.pace) ? msg.pace : 145);
      rooms.set(code, room);
      player = 0;
    } else if (msg.type === "join") {
      code = msg.code;
      const found = rooms.get(code);
      if (!found || found.players.length !== 1)
        return send(ws, { error: "Raum voll oder Code ungültig." });
      room = found;
      player = 1;
      room.players.push(ws);
    } else return;
    send(ws, { code, player });
    if (player === 1) room.sync();
  });
  ws.on("close", () => {
    if (!room || rooms.get(code) !== room) return;
    rooms.delete(code);
    room.close();
    for (const other of room.players)
      if (other !== ws) {
        send(other, { error: "Mitspieler hat den Raum verlassen." });
        other.close();
      }
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) ws.terminate();
    else {
      ws.alive = false;
      ws.ping();
    }
  }
}, 15000).unref();

server.listen(PORT, "0.0.0.0", () =>
  console.log("Snake Battle läuft auf Port " + PORT),
);
