// Isolated database and HTTP fixtures. This suite never uses production credentials.
const assert=require('node:assert/strict'),uuid=require('node:crypto').randomUUID;
const assistant=require('../js/spacenet/assistant');
const fs=require('node:fs'),{PGlite}=require('@electric-sql/pglite');
const ids=Object.fromEntries(['owner','dev','other','admin','outsider'].map((a,i)=>[a,'10000000-0000-0000-0000-00000000000'+i]));
async function fixture(){
 const db=new PGlite();
 await db.exec(`create schema auth;create role anon;create role authenticated;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb);
 create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.test_user',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('session_id',auth.uid())$$;
 insert into auth.users select val::uuid,key||'@fixture.test',now(),case when key='admin' then '{"roles":["admin"]}'::jsonb else '{}'::jsonb end from jsonb_each_text('${JSON.stringify(ids)}') as u(key,val);
 update auth.users set email='notisastranov@gmail.com' where id='${ids.owner}';
 insert into auth.sessions select id,id,null from auth.users;
 create schema cron;
 create function cron.schedule(text,text,text) returns text language sql as $$select $2$$;
 create table public.sn_order_statements(order_id uuid,decision text,created timestamptz default clock_timestamp());
 create table public.sn_order_holds(id uuid primary key,state text,created timestamptz default clock_timestamp(),goods numeric,delivery numeric,total numeric);
 create table public.sn_marketplace_movements(order_id uuid,user_id uuid,kind text,amount numeric,created_at timestamptz default clock_timestamp());
 create table public.invoices(id text,buyer_id uuid,status text,platform_fee double precision,currency text);
 create table public.balance_ledger(user_id uuid primary key,balance double precision,updated_at timestamptz);`);
 const dir=__dirname+'/../supabase/migrations/';
 await db.exec(fs.readFileSync(dir+'20261129161741_sn_map_workspace.sql','utf8').match(/create function public.sn_map_admin[\s\S]*?\$\$;/)[0]);
 await db.exec(fs.readFileSync(dir+fs.readdirSync(dir).find(f=>f.includes('sn_csi_workspace')),'utf8'));
 const sql=async(q,args)=> (await db.query(q,args)).rows;
 const one=async(...args)=>Object.values((await sql(...args))[0])[0];
 const rpc=async(account,action,payload={})=>{
   await db.query("select set_config('app.test_user',$1,false)",[ids[account]]);
   await db.exec('set role authenticated');
   try{return await one('select public.sn_csi_workspace($1)',[JSON.stringify({action,...payload})]);}
   finally{await db.exec('reset role')}
 };
 return {db,sql,one,rpc,ids};
};

(async()=>{
 const {one,db,rpc,ids,sql}=await fixture();
 const deny=p=>assert.rejects(p,e=>e.code==='42501');
 const dev=(a,o)=>rpc('dev',a,o),owner=(a,o)=>rpc('owner',a,o);
 assert.equal((await owner('dev_home')).owner,true);
 await db.exec('set role authenticated');
 await deny(sql('select * from sn_csi.requests'));await deny(one('select sn_csi.take()'));await deny(one('select sn_csi.midnight()'));
 await db.exec('set role anon');await deny(one("select public.sn_csi_workspace('{}')"));await db.exec('reset role');
 await sql("update auth.sessions set not_after=now()-interval '1 minute' where id=$1",[ids.outsider]);
 await deny(rpc('outsider','dev_home'));
 const msg={message:'Fix alignment of the example',id:uuid()};
 assert.equal((await owner('csi_send',{...msg,message:'password=fixture'})).error,'sensitive');
 await deny(dev('csi_send',msg));await deny(dev('csi_status'));await deny(dev('csi_learn',{phrase:'show my income',intent:'wallet'}));
 assert.equal((await owner('csi_learn',{phrase:'show my income',intent:'wallet'})).ok,true);
 assert.equal((await dev('csi_examples')).examples.find(e=>e.phrase==='show my income').intent,'wallet');
 assert.equal((await owner('csi_forget',{phrase:'show my income'})).examples.some(e=>e.phrase==='show my income'),false);
 assert.equal((await owner('csi_send',msg)).ticket,msg.id);
 assert.equal((await owner('csi_send',{...msg,id:uuid()})).ticket,msg.id);
 assert.equal((await rpc('admin','csi_status')).items.length,0);
 const work=await one('select sn_csi.take()');
 assert.equal(work.id,msg.id);assert.equal(await one('select sn_csi.take()'),null);
 assert.equal(await one("select sn_csi.finish($1,$2,'review','example')",[work.id,uuid()]),false);
 assert.equal(await one("select sn_csi.finish($1,$2,'review','example')",[work.id,work.run]),true);
 assert.equal((await owner('csi_status')).items[0].state,'review');
 const ticket=(await rpc('admin','csi_send',{...msg,id:uuid()})).ticket;
 assert.equal((await rpc('admin','csi_cancel',{ref:ticket.slice(0,8)})).items[0].state,'cancelled');
 assert.equal(await one('select sn_csi.take()'),null);
 const sale=async(state,base=100)=>{
  const id=uuid();
  await sql("insert into public.sn_order_holds(id,state,goods,delivery,total) values($1,$2,$3,0,$3::numeric+round($3::numeric*.03,2))",[id,state,base]);
  await sql("insert into public.sn_order_statements(order_id,decision) values($1,$2)",[id,state]);
  return id;
 };
 const batch=()=>one('select sn_csi.midnight()');
 const credit=()=>one('select coalesce(sum(balance),0) from balance_ledger where user_id=$1',[ids.dev]);
 const past=async()=>db.exec("update sn_csi.work set approved=approved-interval '1 day' where approved is not null;update sn_order_holds set created=created-interval '1 day';update sn_order_statements set created=created-interval '1 day';update sn_marketplace_movements set created_at=created_at-interval '1 day'");
 await sale('delivered');
 await dev('dev_join',{login:'atlas'});await rpc('other','dev_join',{login:'second'});
 async function submit(ac,pr){return (await rpc(ac,'dev_submit',{pr,summary:'Fix validated prepaid sale'})).work.find(x=>x.pr===pr).id}
 const id=await submit('dev',4);
 const data={id,stream:'prepaid'};
 assert.equal((await rpc('other','dev_home')).work.length,0);
 assert.equal((await owner('dev_verify',{id})).login,'atlas');
 await deny(dev('dev_approve',data));await deny(rpc('admin','dev_approve',data));
 await testApi(rpc,id);
 await owner('dev_approve',data);
 await sale('delivered');await sale('refund');await sale('held');await sale('disputed');
 assert.equal((await dev('dev_home')).earned,1);
 assert.equal(await batch(),0);
 assert.equal(await credit(),0);
 await past();
 assert.equal(await batch(),1);
 assert.equal(await credit(),1);
 assert.equal(await batch(),0);
 assert.equal((await dev('dev_home')).credited,1);
 await owner('dev_approve',{...data,id:await submit('dev',5)});
 await owner('dev_approve',{...data,id:await submit('other',6)});
 await sale('delivered',101);
 assert.equal((await dev('dev_home')).earned,1.505);
 assert.equal((await rpc('other','dev_home')).earned,0.505);
 await past();
 assert.equal(await batch(),2);
 assert.equal(await credit(),1.50);
 assert.equal((await dev('dev_home')).pending,0.005);
 assert.equal(await batch(),0);
 await sale('delivered',1);
 await past();
 assert.equal(await batch(),2);
 assert.equal(await credit(),1.51);
 await owner('dev_approve',{stream:'collection',id:await submit('dev',7)});
 let cod=uuid();
 await sql("insert into public.invoices values('INV-'||$1,$2,'issued',3,'AVC')",[cod,ids.owner]);
 for(const [k,v] of [['delivery_collection',-103],['vendor_payout',90],['driver_payout',10]]){
   assert.equal((await dev('dev_home')).earned,1.51);
   await sql("insert into public.sn_marketplace_movements(order_id,user_id,kind,amount) values ($1,$2,$3,$4)",[cod,ids.owner,k,v]);
 }
 assert.equal((await dev('dev_home')).pending,1);
 assert.equal(await batch(),0);
 await past();
 assert.equal(await batch(),1);
 assert.equal((await dev('dev_home')).credited,2.51);
 for(const x of (await dev('dev_home')).work)await owner('dev_retire',{id:x.id});
 await sale('delivered');
 assert.equal((await dev('dev_home')).earned,2.51);
 assert.equal((await rpc('other','dev_home')).earned,1.51);
 assert.equal(await one("select count(*) from sn_csi.rewards"),6);
 for(const [date,utc] of [['2026-03-29',22],['2026-03-30',21],['2026-10-25',21],['2026-10-26',22]]) {
   assert.equal(await one("select extract(hour from $1::date::timestamp at time zone 'Europe/Athens' at time zone 'UTC')::integer",[date]),utc);
 }
 console.log('PASS isolated access, active sessions, admin queue, replay, cancel, worker claims, collective examples, approvals, both fee streams, no backdating, refunds excluded, one pool, sub-cent carry, midnight, DST, replay, retirement');
 await db.close();
})().catch(e=>{console.error(e.message,e.stack,e.where,e.detail,e.query?.slice(e.position-95,+e.position+80));process.exit(1)});

async function testApi(rpc,id) {
 const commerce=require('../lib/http/commerce');
 const originalFetch=global.fetch;
 const request=async (action,token='owner')=>{
   const req={method:'POST',url:'/api/commerce',headers:{authorization:token?'Bearer '+token:''},body:{action,id,stream:'prepaid'}};
   const res={setHeader(){},status(code){this.code=code;return this;},json(data){return {code:this.code,data}}};
   return commerce(req,res);
 };
 process.env.SUPABASE_ANON_KEY='only-an-in-memory-session-fixture';
 const proof=(await rpc('dev','dev_home')).proof;
 let pr={number:4,merged:false,base:{ref:'main',repo:{full_name:'notisastranov/astranov.eu'}},user:{login:'atlas'},body:'SpaceNet-'+proof};
 let approved=0,githubReads=0;
 global.fetch=async (url,options)=>{
   if (url.startsWith('https://api.github.com/')) {
     githubReads++;
     assert.equal(options.headers.Authorization,undefined);
     assert.equal(url,'https://api.github.com/repos/notisastranov/astranov.eu/pulls/4');
     return Response.json(pr);
   }
   assert.ok(url.endsWith('/rest/v1/rpc/sn_csi_workspace'));
   const {data}=JSON.parse(options.body);
   if (data.action==='dev_approve') {approved++;return Response.json({ok:true});}
   try {return Response.json(await rpc(options.headers.Authorization.split(' ')[1],data.action,data));}
   catch {return Response.json({},{status:403});}
 };
 try {
  assert.equal((await request('dev_home','')).code,401);
  assert.equal((await request('dev_verify','dev')).code,400);
  assert.equal((await request('dev_approve','dev')).code,403);
  assert.equal(githubReads,0);
  assert.equal((await request('dev_approve')).code,409);
  pr.merged=true;pr.user.login='other';
  assert.equal((await request('dev_approve')).code,409);
  pr.user.login='atlas';pr.body='';
  assert.equal((await request('dev_approve')).code,409);
  assert.equal(approved,0);
  pr.body='SpaceNet-'+proof;
  assert.equal((await request('dev_approve')).code,200);
  assert.equal(approved,1);
 } finally {global.fetch=originalFetch;}
 assert.equal(assistant.command('fix a booking'),null);
 assert.equal(assistant.command('CSI fix the booking').kind,'send');
 assert.equal(assistant.command('CSI status').kind,'status');
 assert.equal(assistant.classify('open dispatch center please',[{intent:'tasks',phrase:'open dispatch center'}]),'tasks');
 assert.equal(assistant.classify('unrecognized',[{intent:'send',phrase:'unrecognized'}]),'');
}
