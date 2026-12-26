import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const root=new URL('../',import.meta.url);
const read=f=>readFileSync(new URL(f,root),'utf8');
const views=read('scripts/privacy-01-views.sql');
const lock=read('scripts/privacy-02-lock.sql');
test('creator cards only expose explicitly selected display fields',()=>{
 const card=views.split('view public.nv_creator_cards')[1].split(';')[0];
 assert.doesNotMatch(card,/birth_date|phone|moderation_|age_role|account_deletion|blocked_content|p\.\*|location/);
 for(const key of ['profile_visibility','discoverable','user_blocks','follows','security_barrier=true'])assert.ok(card.includes(key));
});
test('owner and staff checks are separate',()=>{
 assert.match(views,/where p.id=\(select auth.uid\(\)\)/);
 assert.match(views,/is_nullverse_staff_aal2\(auth.uid\(\)\)/);
 assert.match(lock,/revoke select on public.profiles/);
 assert.match(lock,/as restrictive for select/);
});
test('browser does not select raw profile rows or upsert profile on error',()=>{
 for(const f of readdirSync(root).filter(f=>/\.(html|js)$/.test(f))){
  assert.doesNotMatch(read(f),/\.from\(["']profiles["']\)\s*\.(select|upsert|insert)\(/,f);
 }
 assert.ok(read('login.html').includes('nv_my_profile'));
 assert.ok(read('profile.html').includes('nv_creator_cards'));
 assert.ok(read('admin.js').includes('nv_staff_profiles'));
});
