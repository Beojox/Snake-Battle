const accounts = require("./accounts");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const { randomUUID, randomInt } = require("node:crypto");
const rooms = new Map();

const assets = new Map(Object.entries(require("./icons.json")).map(
  ([url, data]) => [url, ["image/png", Buffer.from(data, "base64")]],
));
for(const filename of ["sw.js","push-client.js"])
  assets.set("/"+filename,["application/javascript",fs.readFileSync(path.join(__dirname,filename))]);
assets.set("/manifest.webmanifest", [
  "application/manifest+json", fs.readFileSync(path.join(__dirname, "manifest.webmanifest")),
]);
const server = http.createServer((req, res) => {
  const asset = assets.get(req.url.split("?")[0]);
  if (asset) {
    res.writeHead(200, {
      "Content-Type": asset[0],
      "Content-Length": asset[1].length,
      "Cache-Control": "no-cache",
    });
    return res.end(asset[1]);
  }
  if (req.url.startsWith("/api/")) return accounts.api(req, res, social);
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
    // Mirror the two targets so each player starts nine moves away.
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
      f: [lastOpening, 399 - lastOpening],
      gold: -1,
      points: [0, 0],
      growth: [0, 0],
      untilGold: 5,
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
          // Keep stored leaderboard IDs independent of movement timing.
          const stepMs = { 230: 320, 145: 230, 85: 145 }[state.p];
          loop = setInterval(step, stepMs);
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
    const gain = heads.map((h, i) => h === state.gold ? 3 : h === f[i] ? 1 : 0);
    const bodies = s.map((a, i) =>
      gain[i] || state.growth[i] ? a : a.slice(0, -1),
    );
    const dead = heads.map(
      (h) => heads[0] === heads[1] || bodies.some((a) => a.includes(h)),
    );
    if (!dead.some(Boolean)) {
      state.s = bodies.map((a, i) => [heads[i], ...a]);
      if (gain.some(Boolean)) {
        const used = new Set(state.s.flat());
        const free = Array.from({ length: 400 }, (_, i) => i)
          .filter(n => !used.has(n) && !f.includes(n) && n !== state.gold);
        const pick = () => free.length ? free.splice(randomInt(free.length), 1)[0] : -1;
        if (gain.includes(3)) {
          state.gold = -1;
          state.untilGold = 5;
        }
        for (const [i, amount] of gain.entries()) {
          state.points[i] += amount * 10;
          if (amount === 1) {
            f[i] = pick();
            if (state.gold < 0) state.untilGold--;
          }
        }
        if (state.gold < 0 && state.untilGold <= 0 && free.length > 2)
          state.gold = pick();
        if (f.includes(-1)) dead.fill(true);
      }
      // Award the full bonus immediately, grow one cell per step.
      state.growth = gain.map((amount, i) => Math.max(0, state.growth[i] + amount - 1));
    }
    if (dead.some(Boolean)) {
      clearInterval(loop);
      state.phase = "end";
      if (dead[0] && dead[1]) {
        const lead = state.points[0] - state.points[1];
        state.w = lead === 0 ? 2 : lead > 0 ? 0 : 1;
      } else {
        state.w = dead[0] ? 1 : 0;
      }
      if (state.w < 2) {
        state.wins[state.w]++;
        const winner = players[state.w];
        if (winner.user)
          accounts
            .duelWin(winner.user, pace, state.points[state.w])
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

function social(me, rows, task, peer, code) {
  const invites = [];
  for (const [id, r] of rooms) {
    if (!r.invitee || r.players.length !== 1) continue;
    const host = r.players[0].user.handle;
    if (task === "remove" && ((me === host && r.invitee === peer) ||
        (me === r.invitee && host === peer))) {
      discard(id,r,"Einladung beendet.");
      continue;
    }
    if (r.invitee !== me || !rows.some(p=>p.status==="friend" && p.name.toLowerCase()===host)) continue;
    if (task==="decline" && peer===host && id===code) {
      discard(id,r,"Einladung abgelehnt.");
    } else if (r.players[0].readyState===1) {
      invites.push({name:r.players[0].user.name,code:id,pace:r.invitePace});
    }
  }
  return {rows, invites};
}
function discard(code, room, reason) {
  if (rooms.get(code) !== room) return;
  clearTimeout(room.inviteTimer);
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

  let room, code, player, checking=false;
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
    if (checking) return;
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
      const invitee = String(msg.invitee||"").trim().toLowerCase();
      if (invitee) {
        checking=true;
        try {
          if (!ws.user || !(await accounts.friends(ws.user)).rows.some(
            p=>p.status==="friend" && p.name.toLowerCase()===invitee))
            return send(ws,{error:"Nur bestätigte Freunde können eingeladen werden."});
        } catch { return send(ws,{error:"Freundesliste nicht erreichbar."}); }
        finally { checking=false; }
        if(ws.readyState!==1) return;
        for (const r of rooms.values())
          if(r.invitee && r.players.length===1 && r.players[0].user.handle===ws.user.handle)
            return send(ws,{error:"Du hast schon eine offene Einladung."});
      }
      if (rooms.size >= 10000) return send(ws, { error: "Server voll." });
      do {
        code = String(randomInt(100000, 1000000));
      } while (rooms.has(code));
      room = makeRoom(ws, [85, 145, 230].includes(msg.pace) ? msg.pace : 145);
      if (invitee) {
        const created = room;
        room.invitee=invitee;
        room.invitePace=[85,145,230].includes(msg.pace)?msg.pace:145;
        room.inviteTimer=setTimeout(()=>{
          if(created.players.length===1) discard(code,created,"Einladung abgelaufen.");
        }, 300000);
      }
      rooms.set(code, room);
      if(invitee) accounts.notifyDuel(ws.user,invitee);
      player = 0;
    } else if (msg.type === "join") {
      code = msg.code;
      const found = rooms.get(code);
      if (
        !found ||
        found.players.length !== 1 ||
        (found.invitee && found.invitee !== ws.user?.handle) ||
        (ws.user && found.players[0].user?.handle === ws.user.handle)
      )
        return send(ws, { error: "Raum voll oder Code ungültig." });
      room = found;
      player = 1;
      clearTimeout(room.inviteTimer);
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
