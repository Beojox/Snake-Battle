const push = require("./push");
const {
  randomBytes,
  createHash,
  scrypt,
  timingSafeEqual,
  createHmac,
} = require("node:crypto");
const derive = require("node:util").promisify(scrypt);
const env = process.env,
  key = env.SNAKE_PUBLIC_KEY;
const base = (env.supabase_url || env.SUPABASE_URL || "")
  .trim()
  .replace(/\/$/, "");
const limits = new Map(),
  pending = new Set();
const random = () => randomBytes(32).toString("hex");
const now = () => Date.now();
const cookie = "__Host-sb";
async function session(req) {
  const id = (req.headers.cookie || "")
    .split(/;\s*/)
    .find((x) => x.startsWith(cookie + "="))
    ?.split("=")[1];
  if (!/^[a-f0-9]{64}$/.test(id || "")) return;
  const token = createHash("sha256").update(id).digest("hex");
  const item = await db("session_get", token);
  if (item?.until > now()) return { ...item, id: token };
}
function allowed(id, max) {
  let item = limits.get(id);
  if (!item || item.until <= now()) {
    item = { until: now() + 60000, count: 0 };
    limits.set(id, item);
  }
  return ++item.count <= max;
}
setInterval(() => {
  for (const [id, x] of limits) if (x.until <= now()) limits.delete(id);
}, 60000).unref();
async function db(task, who, payload = {}) {
  if (
    !key ||
    !env.SNAKE_SERVER_KEY ||
    !env.SNAKE_PEPPER ||
    base !== "https://mucchvbetyzpevzdpxlb.supabase.co"
  )
    throw Error("config");
  const rpc = ["list","request","accept","remove"].includes(task) ? "sb_social" : task.startsWith("session_") ? "sb_session" : "sb_game";
  const r = await fetch(base + "/rest/v1/rpc/" + rpc, {
    method: "POST",
    headers: {
      apikey: key,
      "x-snake-server": env.SNAKE_SERVER_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ task, who, payload }),
    signal: AbortSignal.timeout(7000),
    redirect: "error",
  });
  if (!r.ok) throw Error("database " + r.status);
  return await r.json();
}
async function hash(handle, pin, salt) {
  const input = createHmac("sha256", env.SNAKE_PEPPER)
    .update("snake-v1:" + handle + ":" + pin)
    .digest();
  return derive(input, salt, 32, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 64 * 1024 * 1024,
  });
}
function leaderboard() { return db("leaderboard", ""); }
function duelWin(user, speed, points) { return db("duelwin", user.handle, {speed, points}); }
function record(user, speed, points, victory) {
  return db("record", user.handle, { speed, points, victory });
}
async function friends(user, task="list", peer="") {
  return db(task, user.id, {peer});
}
async function api(req, res, social) {
  const reply = (data, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  };
  const fail = (error, status = 400) => reply({ error }, status);
  try {
    if (req.url === "/api/leaderboard" && req.method === "GET") return reply(await leaderboard());
    const user = await session(req);
    if (req.url === "/api/me" && req.method === "GET") {
      if (!user) return reply({});
      const rows = await db("scores", user.handle);
      return reply({ name: user.name, rows });
    }
    if (
      req.method !== "POST" ||
      req.headers.origin !== "https://" + req.headers.host ||
      req.headers["content-type"] !== "application/json"
    )
      return fail("Ungültige Anfrage.", 403);
    let raw = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      raw += part;
      if (raw.length > (req.url === "/api/push" ? 2048 : 1024)) return fail("Eingabe zu lang.");
    }
    const data = JSON.parse(raw);
    if (req.url === "/api/push") {
      if (!user) return fail("Bitte erneut anmelden.",401);
      if (!allowed("push:"+user.handle,30)) return fail("Bitte kurz warten.",429);
      if (data.config) return reply({publicKey:push.signing().publicKey});
      if (typeof data.enabled!=="boolean" || !push.valid(data.subscription)) return fail("Ungültiges Gerät.");
      const {endpoint,keys}=data.subscription;
      await push.register(user,{endpoint,keys},data.enabled);
      return reply({ok:true});
    }
    if (req.url === "/api/friends") {
      if (!user) return fail("Bitte erneut anmelden.",401);
      const peer = String(data.peer || "").trim().toLowerCase();
      if (!["list","accept","remove","request","decline"].includes(data.task))
        return fail("Unbekannte Aktion.");
      if (data.task !== "list" && !allowed("social:"+user.handle, 20))
        return fail("Bitte kurz warten.",429);
      const result = await friends(user, data.task === "decline" ? "list" : data.task, peer);
      if (result.error) return fail(result.error);
      if (data.task==="request") push.notify(db,user,peer,"friend");
      return reply(social(user.handle,result.rows,data.task,peer,data.code));
    }
    const setCookie = (value, ttl) =>
      res.setHeader(
        "Set-Cookie",
        cookie +
          "=" +
          value +
          "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
          ttl,
      );
    if (req.url === "/api/logout") {
      if (user) { await db("session_delete", user.id); push.forget(user.id); }
      setCookie("", 0);
      return reply({});
    }
    if (req.url === "/api/score") {
      if (!user || user.name !== data.name)
        return fail("Bitte erneut anmelden.", 401);
      if (
        ![230, 145, 85].includes(data.speed) ||
        !Number.isInteger(data.points) ||
        data.points < 10 ||
        data.points > 397 * 10 + Math.floor(397 / 5) * 30 ||
        data.points % 10 ||
        !allowed(user.id, 20)
      )
        return fail("Ungültiges Ergebnis.");
      await record(user, data.speed, data.points, 0);
      return reply({});
    }
    const register = req.url === "/api/register";
    if (!register && req.url !== "/api/login")
      return fail("Ungültige Anfrage.");
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (
      !/^[a-zA-Z0-9ÄÖÜäöüß_-]{3,18}$/.test(name) ||
      typeof data.pin !== "string" ||
      !/^\d{4}$/.test(data.pin)
    )
      return fail(
        "Name mit 3–18 Buchstaben, Ziffern, _ oder - und vierstellige PIN eingeben.",
      );
    const handle = name.toLowerCase(),
      ip =
        req.headers["x-forwarded-for"]?.split(",").at(-1).trim() ||
        req.socket.remoteAddress;
    if (
      !allowed("ip:" + ip, 24) ||
      !allowed("name:" + handle, 10) ||
      pending.has(handle) ||
      pending.size >= 3
    )
      return fail("Bitte kurz warten.", 429);
    pending.add(handle);
    try {
      const [row] = await db("lookup", handle);
      if (register && row) return fail("Name bereits vergeben.");
      if (row && Date.parse(row.locked_until) > now())
        return fail("Zu viele Versuche. Bitte später erneut probieren.", 429);
      const [salt, check] = row ? row.verifier.split(":") : [random()];
      const digest = await hash(handle, data.pin, salt);
      if (register)
        await db("register", handle, {
          handle,
          nickname: name,
          verifier: salt + ":" + digest.toString("hex"),
        });
      else if (!row || !timingSafeEqual(digest, Buffer.from(check, "hex"))) {
        if (row) {
          const failed = (row.locked_until ? 0 : row.failed) + 1;
          await db("attempt", handle, {
            failed,
            locked_until:
              failed >= 5 ? new Date(now() + 900000).toISOString() : null,
          });
        }
        return fail("Name oder PIN stimmt nicht.", 401);
      } else if (row.failed)
        await db("attempt", handle, { failed: 0, locked_until: null });
      const id = random();
      await db("session_create", handle, {
        token: createHash("sha256").update(id).digest("hex"),
        old: user?.id,
      });
      setCookie(id, 86400);
      reply({ ok: true });
    } finally {
      pending.delete(handle);
    }
  } catch {
    fail("Spielkonto derzeit nicht erreichbar.", 503);
  }
}
module.exports = { notifyDuel:(user,peer)=>push.notify(db,user,peer,"duel"), friends, session, api, record, duelWin };

if (env.RENDER === "true") {
  Promise.all([db("lookup", "!probe"), db("scores", "!probe")]).then(
    () => console.log("Snake account database connected"),
    (err) =>
      console.error(
        "Snake account database unavailable",
        /^(config|database [0-9]+)$/.test(err.message)
          ? err.message
          : "connection error",
      ),
  );
}
