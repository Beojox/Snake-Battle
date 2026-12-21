const accounts = require("./accounts");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const { randomUUID, randomInt } = require("node:crypto");
const rooms = new Map();

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/api/")) return accounts.api(req, res);
  const file = path.join(__dirname, "index.html");
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Spiel noch nicht hochgeladen");
    }
    res.writeHead(200, {
      "Cache-Control": "no-store",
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
  const missing = () => players.some((p) => p.expiry || p.readyState !== 1);
  function pause() {
    clearInterval(loop);
    if (state.phase === "play" || state.phase === "count")
      state.phase = "paused";
    state.a = [false, false];
    queues = [[], []];
  }
  const sync = () =>
    players.forEach((p) =>
      send(p, {
        state,
        missing: missing(),
        names: players.map((player) => player.nickname),
      }),
    );
  let lastOpening;
  function init() {
    // Both heads can reach each opening in nine moves with one turn.
    const openings = Array.from({ length: 8 }, (_, i) => {
      const x = 6 + i;
      return (19 - x) * 20 + x;
    }).filter(cell => cell !== lastOpening);
    lastOpening = openings[randomInt(openings.length)];
    queues = [[], []];
    state = {
      r: (state?.r || 0) + 1,
      p: pace,
      s: [
        [105, 104, 103],
        [294, 295, 296],
      ],
      d: [0, 2],
      f: lastOpening,
      a: [false, false],
      phase: "wait",
      wins: state?.wins || [0, 0],
    };
  }
  function confirmReady(i) {
    if (!["wait", "end", "paused"].includes(state.phase)) return;
    state.a[i] = true;
    if (state.a.every(Boolean)) {
      if (state.phase === "paused") {
        state.a = [false, false];
        state.r++;
      } else init();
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
      if (dead[0] && dead[1]) {
        // Each segment beyond the starting three is worth ten points.
        const lead = state.s[0].length - state.s[1].length;
        state.w = lead === 0 ? 2 : lead > 0 ? 0 : 1;
      } else {
        state.w = dead[0] ? 1 : 0;
      }
      if (state.w < 2) {
        state.wins[state.w]++;
        const winner = players[state.w];
        if (winner.user)
          accounts
            .duelWin(winner.user, pace, Math.max(0, (state.s[state.w].length - 3) * 10))
            .then(() => send(winner, { saved: true }))
            .catch(() => send(winner, { unsaved: true }));
      }
    }
    sync();
  }

  init();
  return {
    players,
    sync,
    pause,
    close() {
      clearInterval(loop);
    },
    input(i, msg) {
      if (missing() || msg.round !== state.r || players.length !== 2) return;
      if (msg.ready === true && !state.a[i]) confirmReady(i);
      else if (Number.isInteger(msg.dir) && msg.dir >= 0 && msg.dir <= 3)
        turn(i, msg.dir);
    },
  };
}

function discard(code, room, reason) {
  if (rooms.get(code) !== room) return;
  rooms.delete(code);
  room.close();
  for (const p of room.players) {
    clearTimeout(p.expiry);
    send(p, { error: reason });
    p.close();
  }
}
wss.on("connection", (ws, req) => {
  if (
    req.headers.origin !== "https://" + req.headers.host &&
    req.headers.origin !== "http://127.0.0.1:" + PORT
  )
    return ws.close();
  const identity = accounts.session(req).catch(() => {
    ws.close(1011, "Konto nicht erreichbar");
    return null;
  });

  let room, code, player;
  ws.alive = true;
  ws.on("pong", () => (ws.alive = true));
  ws.on("message", async (raw) => {
    ws.user = await identity;
    if (ws.readyState !== 1) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    if (room) {
      if (room.players[player] !== ws || rooms.get(code) !== room) return;
      if (msg.type === "leave")
        return discard(code, room, "Mitspieler hat den Raum verlassen.");
      if (msg.type === "ping") return send(ws, { pong: true });
      return room.input(player, msg);
    }
    if (msg.type === "resume") {
      const found = rooms.get(msg.code);
      const old = found?.players[msg.player];
      if (
        ![0, 1].includes(msg.player) ||
        !old ||
        !msg.token ||
        old.token !== msg.token ||
        old.user?.handle !== ws.user?.handle
      )
        return send(ws, {
          error: "Raum abgelaufen. Bitte einen neuen Raum erstellen.",
        });
      code = msg.code;
      room = found;
      player = msg.player;
      clearTimeout(old.expiry);
      ws.nickname = old.nickname;
      ws.token = old.token;
      room.players[player] = ws;
      send(old, { error: "Raum in einem anderen Tab geöffnet." });
      old.close();
      send(ws, { code, player, token: ws.token, name: ws.nickname });
      if (room.players.length === 2) room.sync();
      return;
    }
    ws.token = randomUUID();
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
    ws.nickname = ws.user?.name || name;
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
      if (
        !found ||
        found.players.length !== 1 ||
        (ws.user && found.players[0].user?.handle === ws.user.handle)
      )
        return send(ws, { error: "Raum voll oder Code ungültig." });
      room = found;
      player = 1;
      room.players.push(ws);
    } else return;
    send(ws, { code, player, token: ws.token, name: ws.nickname });
    if (player === 1) room.sync();
  });
  ws.on("close", () => {
    if (!room || rooms.get(code) !== room || room.players[player] !== ws)
      return;
    ws.expiry = setTimeout(
      () => discard(code, room, "Raum nach Verbindungsabbruch abgelaufen."),
      180000,
    );
    room.pause();
    if (room.players.length === 2) room.sync();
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
