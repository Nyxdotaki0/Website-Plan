import { DurableObject } from 'cloudflare:workers';
import worker, {countWindow,countDistinctWindow} from './worker.mjs';
export default worker;

// A dedicated SQLite-backed object for each pseudonymous host/IP/class key.
export class AegisCounter extends DurableObject {
  async fetch(request) {
    const kind = new URL(request.url).pathname;
    if (request.method !== 'POST' || !['/page','/media','/unique','/api'].includes(kind)) return new Response(null,{status:404});
    const storage = this.ctx.storage;
    const now = Date.now();
    if(kind==='/unique'){
      const asset=await request.text();if(!/^[0-9a-f]{64}$/.test(asset))return new Response(null,{status:400});
      const result=await storage.transaction(async()=>{
        const next=countDistinctWindow(await storage.get('distinct')||{},Date.now(),asset);
        if(next.success)await storage.put('distinct',next.active);
        return next;
      });
      if(result.success&&(await storage.getAlarm())===null)await storage.setAlarm(now+300000);
      return Response.json({success:result.success});
    }
    const result = await storage.transaction(async () => {
      const previous = await storage.get('hits') || [];
      const next = countWindow(previous, Date.now(), kind === '/page' ? 90 : kind === '/api' ? 240 : 300);
      if (next.success) await storage.put('hits',next.active);
      return next;
    });
    // Schedule cleanup once per active period, not once per request.
    if (result.success && (await storage.getAlarm()) === null) {
      await storage.setAlarm(now + 60000);
    }
    return Response.json({success:result.success});
  }
  async alarm() {
    const storage = this.ctx.storage;
    // Serialize cleanup with incoming requests to avoid clearing a live window.
    await this.ctx.blockConcurrencyWhile(async () => {
      const distinct=await storage.get('distinct');
      if(distinct){const last=Math.max(0,...Object.values(distinct));if(last+300000<=Date.now())await storage.deleteAll();else await storage.setAlarm(last+300000);return;}
      const hits = await storage.get('hits') || [];
      const last = hits.length ? hits[hits.length-1] : 0;
      if (last + 60000 <= Date.now()) await storage.deleteAll();
      else await storage.setAlarm(last + 60000);
    });
  }
}
