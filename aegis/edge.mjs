import { DurableObject } from 'cloudflare:workers';
import worker, {countWindow} from './worker.mjs';
export default worker;

// A dedicated SQLite-backed object for each pseudonymous host/IP/class key.
export class AegisCounter extends DurableObject {
  async fetch(request) {
    const kind = new URL(request.url).pathname;
    if (request.method !== 'POST' || !['/page','/media'].includes(kind)) return new Response(null,{status:404});
    const storage = this.ctx.storage;
    const now = Date.now();
    const result = await storage.transaction(async () => {
      const previous = await storage.get('hits') || [];
      const next = countWindow(previous, Date.now(), kind === '/page' ? 90 : 300);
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
      const hits = await storage.get('hits') || [];
      const last = hits.length ? hits[hits.length-1] : 0;
      if (last + 60000 <= Date.now()) await storage.deleteAll();
      else await storage.setAlarm(last + 60000);
    });
  }
}
