import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const sql=read('scripts/content26.sql');
test('content release: visitor layout read uses the RPC and no legacy fallback',()=>{
 const item=read('creator-gallery-item.html');
 assert.match(item,/get_public_creator_gallery_item_layout/);
 assert.doesNotMatch(item,/from\("public_creator_gallery_item_layouts"\)/);
 assert.match(sql,/layouts.owner_id=gallery_item.owner_id and nv_access_26.art\(gallery_item.id,true\)/);
});
test('content release: helper predicates cover feeds and folders',()=>{
 for(const term of ['nv_access_26.work(w.id)','nv_access_26.art(g.id)','nv_access_26.folder(g.folder_id,g.owner_id)','fid=any(seen)','nv_guard26_literature_chapters'])assert.ok(sql.includes(term));
});
test('content release: visitor queries use limited cards',()=>{
 assert.ok(read('nullverse-data.js').includes('nv_safe_gallery_cards'));
 assert.ok(read('profile.html').includes('nv_safe_gallery_cards'));
 assert.ok(!read('gallery.js').includes('rpc("nv_random_gallery_owner"'));
});
