const crypto=require("node:crypto");
const enabled=process.env.SNAKE_PUSH_STORAGE==="private";
const url="https://mucchvbetyzpevzdpxlb.supabase.co/functions/v1/snake-devices";
async function call(data) {
  const response=await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
    headers:{"Content-Type":"application/json","x-device-access":process.env.SNAKE_PUSH_ACCESS},
    body:JSON.stringify(data)});
  if(!response.ok) throw Error("Push store "+response.status);
  const result=await response.json();
  if(!result.ok) throw Error("Invalid push store response");
  return result;
}
const key=()=>Buffer.from(process.env.SNAKE_PUSH_STORAGE_KEY,"hex");
function encrypt(user,sub){
  const nonce=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv("aes-256-gcm",key(),nonce);
  cipher.setAAD(Buffer.from(user.handle));
  const body=Buffer.concat([cipher.update(JSON.stringify({id:user.id,sub})),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),body]).toString("base64");
}
function decrypt(peer,box){
  const raw=Buffer.from(box,"base64");
  const cipher=crypto.createDecipheriv("aes-256-gcm",key(),raw.subarray(0,12));
  cipher.setAAD(Buffer.from(peer));
  cipher.setAuthTag(raw.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(raw.subarray(28)),cipher.final()]).toString());
}
async function register(user,sub,on){
  const device=crypto.createHash("sha256").update(sub.endpoint).digest("hex");
  await call({op:on?"save":"off",id:user.id,device,box:on?encrypt(user,sub):undefined});
}
async function targets(user,peer,kind){
  const {boxes}=await call({op:"targets",id:user.id,peer,kind});
  return boxes.flatMap(box=>{
    try{return [decrypt(peer,box)]}catch{return []}
  });
}
async function health(){
  if(key().length!==32)throw Error("Storage key missing");
  await call({op:"health"});
}
module.exports={enabled,register,targets,health};
