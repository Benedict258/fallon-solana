const fs=require("fs");const {createClient}=require("@supabase/supabase-js");
const env=Object.fromEntries(fs.readFileSync("/workspace/fallon-secrets/supabase.env","utf8").split("\n").filter(l=>l.includes("=")&&!l.startsWith("#")).map(l=>{const i=l.indexOf("=");return [l.slice(0,i).trim(),l.slice(i+1).trim().replace(/^['"]|['"]$/g,"")]}));
const db=createClient(env.SUPABASE_URL,env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});
(async()=>{for(const t of ["runs","approvals","sponsor_receipts","sponsor_notifications","ops_receipts","cursors","clinics","console_docs"]){const {count,error}=await db.from(t).select("*",{count:"exact",head:true});console.log(t.padEnd(22),error?("ERR "+error.message):count);}
const {data}=await db.from("fallon_schema_version").select("version");console.log("schema_version",data?.[0]?.version);})();
if (process.argv[2]==="detail") (async()=>{
  const r=await db.from("runs").select("id,state,created_at,tx_sig").order("created_at",{ascending:false}).limit(1);console.log("latest run",JSON.stringify(r.data));
  const d=await db.from("console_docs").select("kind,id");console.log("docs",JSON.stringify(d.data?.map(x=>x.kind)));
  const n=await db.from("sponsor_notifications").select("kind").limit(100);console.log("notification kinds",[...new Set(n.data?.map(x=>x.kind))].join(","));
})();
