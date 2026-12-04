import { serviceClient } from "../_shared/common.ts";
const valid = new Set(["ai_agent","page_rate","media_rate"]);
const reply = (status: number) => new Response(null,{status,headers:{"Cache-Control":"no-store"}});
async function equal(a:string,b:string) {
  const enc=new TextEncoder();
  const [x,y]=await Promise.all([crypto.subtle.digest("SHA-256",enc.encode(a)),crypto.subtle.digest("SHA-256",enc.encode(b))]);
  const aa=new Uint8Array(x), bb=new Uint8Array(y); let diff=0;
  for(let i=0;i<aa.length;i++) diff|=aa[i]^bb[i];
  return diff===0;
}
Deno.serve(async req=>{
  if(req.method!=="POST") return reply(405);
  const expected=Deno.env.get("AEGIS_EVENT_SECRET")||"";
  const supplied=req.headers.get("x-aegis-secret")||"";
  if(expected.length<32 || supplied.length>256 || !(await equal(supplied,expected))) return reply(403);
  try {
    const reader=req.body?.getReader(); if(!reader) return reply(400);
    let size=0; const chunks:Uint8Array[]=[];
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>256){await reader.cancel();return reply(413);}chunks.push(value);}
    const body=new Uint8Array(size); let offset=0;for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.length;}
    const parsed=JSON.parse(new TextDecoder().decode(body));
    if(!valid.has(parsed?.kind)) return reply(400);
    const {error}=await serviceClient().rpc("aegis_record_event",{p_kind:parsed.kind});
    if(error){console.error("Aegis event write failed",error.code);return reply(503);}
    return reply(204);
  } catch {return reply(400);}
});
