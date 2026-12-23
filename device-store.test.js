const assert=require("node:assert/strict");
const crypto=require("node:crypto");
process.env.SNAKE_PUSH_STORAGE_KEY=crypto.randomBytes(32).toString("hex");
process.env.SNAKE_PUSH_STORAGE="private";
let boxes=[];
global.fetch=async(url,request)=>{
 const {op,box}=JSON.parse(request.body);
 if(op==="save")boxes=[box];
 if(op==="off")boxes=[];
 return Response.json({ok:true,boxes});
};
(async()=>{
 const user={id:"test-session",handle:"test"};
 const sub={endpoint:"https://web.push.apple.com/fake",keys:{auth:"test"}};
 const path=require.resolve("./device-store");
 await require(path).register(user,sub,true);
 assert(!boxes[0].includes("apple"));
 delete require.cache[path];
 const store=require(path);
 assert.deepEqual(await store.targets(user,"test","friend"),[{id:user.id,sub}]);
 assert.deepEqual(await store.targets(user,"other","friend"),[]);
 boxes[0]=(boxes[0][0]==="A"?"B":"A")+boxes[0].slice(1);
 assert.deepEqual(await store.targets(user,"test","friend"),[]);
 await store.register(user,sub,false);
 assert.equal(boxes.length,0);
 console.log("encrypted mock store, reload, wrong user, tampering, opt-out passed");
})();
