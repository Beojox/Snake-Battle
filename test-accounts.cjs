const assert=require("node:assert/strict")
process.env.supabase_url="https://test.supabase.co"
process.env.supabase_secret_key="local-test-key"
let row,points=0,wins=0
global.fetch=async (url,options)=>{
 const obj=options.body&&JSON.parse(options.body)
 let answer
 if(url.includes('rpc/')){points=Math.max(points,obj.points);wins+=obj.victory}
 else if(url.includes('sb_scores'))answer=[{pace:145,solo:points,wins}]
 else if(options.method==='GET')answer=row?[row]:[]
 else row={failed:0,locked_until:null,...row,...obj}
 return new Response(JSON.stringify(answer))
}
const {api,record}=require('./accounts')
let cookie=''
async function call(action,data){
 let status,output
 const req={method:data?'POST':'GET',headers:{cookie,origin:'https://test',host:'test','content-type':'application/json'},url:'/api/'+action,socket:{remoteAddress:'local'},setEncoding(){},async *[Symbol.asyncIterator](){yield JSON.stringify(data)}}
 await api(req,{writeHead(s){status=s},setHeader(k,v){cookie=v.split(';')[0]},end(v){output=JSON.parse(v)}})
 return [status,output]
}
;(async()=>{
 const data={name:'SpieleTest',pin:'0123'}
 assert.equal((await call('register',{...data,pin:'123'}))[0],400)
 assert.equal((await call('register',data))[0],200)
 assert(!row.pin&&row.verifier.length>64)
 assert.equal((await call('score',{name:data.name,speed:145,points:20}))[0],200)
 await record({handle:'spieletest'},145,0,1)
 await call('logout',{})
 assert.equal((await call('me'))[1].name,undefined)
 assert.equal((await call('login',data))[0],200)
 assert.deepEqual((await call('me'))[1].rows,[{pace:145,solo:20,wins:1}])
 await call('logout',{})
 for(let i=0;i<5;i++)assert.equal((await call('login',{...data,pin:'1234'}))[0],401)
 assert.equal((await call('login',data))[0],429)
 console.log('PIN, session, scores and cooldown OK (mock DB)')
})()
