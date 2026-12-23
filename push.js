const store=require("./device-store");
if(store.enabled && process.env.RENDER==="true")
  store.health().then(()=>console.log("Snake private push storage connected"),
    ()=>console.warn("Snake private push storage unavailable"));
const webpush = require("web-push");
const subject = "https://snake-battle-hz74.onrender.com";
const providers = new Set(["web.push.apple.com","fcm.googleapis.com","updates.push.services.mozilla.com"]);
function valid(sub) {
  try {
    const url = new URL(sub.endpoint);
    return typeof sub.endpoint==="string" && sub.endpoint.length<=950 &&
      url.protocol==="https:" && !url.port && !url.username && !url.password &&
      !url.hash && providers.has(url.hostname) &&
      /^[\w-]{87}$/.test(sub.keys.p256dh) && /^[\w-]{22}$/.test(sub.keys.auth);
  } catch { return false; }
}
function signing() {
  const {SNAKE_VAPID_PUBLIC:publicKey,SNAKE_VAPID_PRIVATE:privateKey}=process.env;
  if(!publicKey||!privateKey) throw Error("Push not configured");
  return {publicKey,privateKey};
}
const recent = new Map();
setInterval(()=>{ for(const [k,v] of recent) if(v<Date.now()) recent.delete(k); },60000).unref();
async function notify(db, user, peer, kind) {
  const sender=user.name;
  const id = [sender,peer,kind].join(":");
  if(recent.get(id)>Date.now()) return;
  recent.set(id,Date.now()+30000);
  try {
    const targets = store.enabled ? await store.targets(user,peer,kind) : [...devices.values()].filter(d=>d.handle===peer && d.until>Date.now());
    if(!targets.length) return;
    const vapidDetails = {subject,...signing()};
    const ttl = kind==="duel" ? 240 : 3600;
    await Promise.all(targets.map(async device=>{
      const active=await db("session_get",device.id);
      if(active?.handle!==peer || (!store.enabled && devices.get(device.sub.endpoint)!==device)) return;
      const sub=device.sub;
      if(!valid(sub)) return;
      try {
        await webpush.sendNotification(sub,JSON.stringify({kind,sender,expires:Date.now()+ttl*1000}),
          {vapidDetails,TTL:ttl,urgency:"high",timeout:8000});
      } catch(e) {
        if([404,410].includes(e.statusCode)) devices.delete(sub.endpoint);
        else console.warn("Push delivery failed",Number(e.statusCode)||0);
      }
    }));
  } catch { console.warn("Push service unavailable"); }
}
const devices=new Map();
function forget(id){
  for(const [key,d] of devices) if(d.id===id) devices.delete(key);
}
function register(user,sub,enabled){
  if(store.enabled) return store.register(user,sub,enabled);
  if(!enabled){
    if(devices.get(sub.endpoint)?.id===user.id) devices.delete(sub.endpoint);
    return;
  }
  forget(user.id);
  if(devices.size>=10000) throw Error("Push capacity");
  devices.set(sub.endpoint,{handle:user.handle,id:user.id,until:user.until,sub});
}
setInterval(()=>{
  for(const [key,d] of devices) if(d.until<=Date.now()) devices.delete(key);
},60000).unref();
module.exports={signing,valid,notify,register,forget};

