
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const N = 18;
const rooms = new Map();

const server = http.createServer((req, res) => {
  const file = path.join(__dirname, "index.html");
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Spiel noch nicht hochgeladen");
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8"
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });

function send(ws, data) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(data));
  }
}

function broadcast(room, data) {
  room.players.forEach(p => send(p, data));
}

function apple(room) {
  const free = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (!room.snakes.some(s =>
        s.body.some(p => p.x === x && p.y === y)
      )) {
        free.push({ x, y });
      }
    }
  }
  return free.length
    ? free[Math.floor(Math.random() * free.length)]
    : null;
}

function state(room) {
  broadcast(room, {
    type: "state",
    snakes: room.snakes.map(s => ({
      body: s.body,
      alive: s.alive,
      score: s.score
    })),
    apple: room.apple
  });
}

function start(room) {
  clearInterval(room.timer);

  room.snakes = [
    {
      body: [{x:4,y:5},{x:3,y:5},{x:2,y:5}],
      dir: {x:1,y:0},
      next: {x:1,y:0},
      alive: true,
      score: 0
    },
    {
      body: [{x:13,y:12},{x:14,y:12},{x:15,y:12}],
      dir: {x:-1,y:0},
      next: {x:-1,y:0},
      alive: true,
      score: 0
    }
  ];

  room.apple = apple(room);
  broadcast(room, { type: "start" });
  state(room);
  room.timer = setInterval(() => tick(room), 160);
}

function tick(room) {
  const old = room.snakes.map(s =>
    s.body.map(p => ({ ...p }))
  );

  const heads = room.snakes.map(s => {
    s.dir = s.next;
    return {
      x: (s.body[0].x + s.dir.x + N) % N,
      y: (s.body[0].y + s.dir.y + N) % N
    };
  });

  const eats = heads.map(h =>
    room.apple &&
    h.x === room.apple.x &&
    h.y === room.apple.y
  );

  room.snakes.forEach((s, i) => {
    if (!s.alive) return;

    const h = heads[i];
    const collision = old.some((body, j) => {
      const occupied = j === i && !eats[i]
        ? body.slice(0, -1)
        : body;
      return occupied.some(p =>
        p.x === h.x && p.y === h.y
      );
    });

    if (
      collision ||
      (heads[1-i].x === h.x &&
       heads[1-i].y === h.y)
    ) {
      s.alive = false;
    }
  });

  room.snakes.forEach((s, i) => {
    if (!s.alive) return;

    s.body.unshift(heads[i]);
    if (eats[i]) {
      s.score += 10;
    } else {
      s.body.pop();
    }
  });

  if (eats.some(Boolean)) {
    room.apple = apple(room);
  }

  state(room);

  if (room.snakes.some(s => !s.alive) || !room.apple) {
    clearInterval(room.timer);
    room.timer = null;

    broadcast(room, {
      type: "over",
      winner:
        room.snakes[0].alive === room.snakes[1].alive
          ? -1
          : room.snakes[0].alive ? 0 : 1
    });
  }
}

wss.on("connection", ws => {
  ws.on("message", raw => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === "create") {
      let code;
      do {
        code = String(
          Math.floor(1000 + Math.random() * 9000)
        );
      } while (rooms.has(code));

      const room = {
        players: [ws],
        snakes: [],
        apple: null,
        timer: null
      };

      rooms.set(code, room);
      ws.room = code;
      ws.player = 0;

      send(ws, {
        type: "joined",
        code,
        player: 0
      });
    }

    if (msg.type === "join") {
      const code = String(msg.code || "");
      const room = rooms.get(code);

      if (!room || room.players.length !== 1) {
        return send(ws, {
          type: "error",
          message: "Raum nicht verfügbar"
        });
      }

      room.players.push(ws);
      ws.room = code;
      ws.player = 1;

      send(ws, {
        type: "joined",
        code,
        player: 1
      });

      broadcast(room, { type: "ready" });
      start(room);
    }

    if (msg.type === "dir") {
      const room = rooms.get(ws.room);
      if (!room || !room.timer) return;

      const s = room.snakes[ws.player];
      if (!s || !s.alive) return;

      const x = Number(msg.x);
      const y = Number(msg.y);

      if (Math.abs(x) + Math.abs(y) !== 1) return;
      if (x === -s.dir.x && y === -s.dir.y) return;

      s.next = { x, y };
    }

    if (msg.type === "restart") {
      const room = rooms.get(ws.room);
      if (
        room &&
        room.players.length === 2 &&
        !room.timer
      ) {
        start(room);
      }
    }
  });

  ws.on("close", () => {
    const room = rooms.get(ws.room);
    if (!room) return;

    clearInterval(room.timer);

    broadcast(room, {
      type: "error",
      message: "Mitspieler hat den Raum verlassen"
    });

    room.players.forEach(p => {
      if (p !== ws) p.close();
    });

    rooms.delete(ws.room);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Snake Battle läuft auf Port " + PORT);
});
