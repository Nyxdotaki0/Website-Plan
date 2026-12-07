import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const chat=fs.readFileSync(new URL('../chat.html',import.meta.url),'utf8');
const inbox=fs.readFileSync(new URL('../messages.html',import.meta.url),'utf8');
const sql=fs.readFileSync(new URL('../supabase/migrations/202612070005_chat_message_actions.sql',import.meta.url),'utf8');
const renderer=chat.slice(chat.indexOf('        function renderMessage(message,'),chat.indexOf('        function toggleMessageMenu('));
const actions=chat.slice(chat.indexOf('        function openMessageEdit('),chat.indexOf('        function openMessageReport('));
const esc=chat.slice(chat.indexOf('        function escapeHtml('),chat.indexOf('    </script>',chat.indexOf('        function escapeHtml(')));
const row={id:'message1',sender_id:'me',conversation_id:'conversation1',created_at:'2026-12-07T10:00:00Z',body:'new text',nv_previous_body:'old <script>alert(1)</script>',nv_edited_at:'2026-12-07T10:01:00Z',deleted_at:null};
function harness(message=row, overrides={}) {
 const calls=[]; const alerts=[];
 const context=vm.createContext({currentUser:{id:'me'},otherUser:{display_name:'Friend'},canSendMessages:true,
  otherMemberLastRead:'2026-12-07T10:02:00Z',formatMessageTime:()=> '10:00 AM',conversationId:'conversation1',
  loadedMessages:new Map([[message.id,message]]),messageActionBusy:false,pendingEdit:null,
  editInput:{value:'',focus(){}},editStatus:{textContent:''},editSave:{},editDialog:{open:false,showModal(){this.open=true},close(){this.open=false}},
  confirm:()=>true,alert:m=>alerts.push(m),chatAttachmentPath:()=>null,loadMessages:async()=>calls.push(['reload']),
  supabase:{rpc:async(n,a)=>{calls.push([n,a]);return {data:n==='nv_delete_chat_message'?{deleted:true}:true,error:null}}},...overrides});
 vm.runInContext(esc+renderer+actions,context);
 return {context,calls,alerts};
}
test('edited sender bubble includes current text, escaped previous text, Edited beside Read',()=>{
 const {context:c}=harness(); const html=c.renderMessage(row,row.id);
 assert.match(html,/Read<\/span><span aria-hidden="true">·<\/span><button class="chat-edited-label"/);
 assert.match(html,/Previous version/); assert.match(html,/old &lt;script&gt;alert\(1\)&lt;\/script&gt;/); assert(!html.includes('<script>')); assert.match(html,/new text/);
 assert.match(html,/data-message-action="edit"/); assert.match(html,/data-message-action="delete"/);
});
test('recipient sees history and Report, but cannot edit or delete',()=>{
 const {context:c}=harness({...row,sender_id:'friend'});const html=c.renderMessage({...row,sender_id:'friend'},row.id);
 assert.match(html,/Edited/);assert.match(html,/data-message-action="report"/);assert(!html.includes('data-message-action="edit"'));assert(!html.includes('data-message-action="delete"'));
 c.openMessageEdit(row.id); assert.equal(c.editDialog.open,false);
});
test('deleted bubble renders only the placeholder, even if a legacy row contains an old payload',()=>{
 const {context:c}=harness();const html=c.renderMessage({...row,deleted_at:'2026-12-07',image_url:'secret-image'},row.id);
 assert.match(html,/This message has been deleted\./);for(const v of ['new text','old &lt;script','secret-image','data-message-action','chat-edited-label','data-message-image-id','data-chat-read-receipt'])assert(!html.includes(v),v);
});
test('edit saves through scoped RPC and supplies expected revision',async()=>{
 const {context:c,calls}=harness();c.openMessageEdit(row.id);assert.equal(c.editInput.value,'new text');c.editInput.value=' changed ';
 await c.saveMessageEdit({preventDefault(){}});assert.equal(calls[0][0],'nv_edit_chat_message');assert.equal(calls[0][1].p_message_id,row.id);assert.equal(calls[0][1].p_expected_edited_at,row.nv_edited_at);assert.equal(calls[0][1].p_conversation_id,row.conversation_id);assert.equal(calls[0][1].p_body,'changed');assert.equal(c.editDialog.open,false);
});
test('failed edit stays open with an error and no reload',async()=>{
 const {context:c,calls}=harness(row,{supabase:{rpc:async()=>({error:{message:'Message changed. Reopen it and try again.'}})}});
 c.openMessageEdit(row.id);await c.saveMessageEdit({preventDefault(){}});assert.equal(c.editDialog.open,true);assert.match(c.editStatus.textContent,/Message changed/);assert.equal(calls.length,0);assert.equal(c.editSave.disabled,false);
});
test('delete calls authorized RPC; no direct table delete; another sender cannot delete',async()=>{
 const {context:c,calls}=harness();await c.deleteMessage(row.id);assert.equal(calls[0][0],'nv_delete_chat_message');assert.equal(calls[0][1].p_message_id,row.id);assert.equal(calls[1][0],'reload');
 const other=harness({...row,sender_id:'friend'});await other.context.deleteMessage(row.id);assert.equal(other.calls.length,0);
 assert(!actions.includes('.from("messages").delete()'));
});
test('delete requires affirmative server response and does not claim success on a no-op',async()=>{
 const {context:c,calls,alerts}=harness(row,{supabase:{rpc:async()=>({data:{deleted:false},error:null})}});await c.deleteMessage(row.id);assert.equal(calls.length,0);assert.match(alerts[0],/not deleted/);
});
test('inbox keeps deleted placeholders and does not count them as unread',()=>{
 assert.match(inbox,/!message\.deleted_at && message\.sender_id/);assert.match(inbox,/latest\?\.deleted_at \? "This message has been deleted\."/);assert(!inbox.includes('.is("deleted_at", null)'));
});
test('migration scopes actions and restricts direct mutations, anonymous reads and history spoofing',()=>{
 assert.match(sql,/m\.sender_id=v_uid and m\.deleted_at is null and m\.moderation_status='visible' for update/g);
 assert.equal([...sql.matchAll(/m\.sender_id=v_uid and m\.deleted_at is null and m\.moderation_status='visible' for update/g)].length,2);
 assert.match(sql,/nv_previous_body=v_message\.body,body=v_body,nv_edited_at=clock_timestamp\(\)/);
 assert.match(sql,/image_url=null,message_type='text',nv_previous_body=null,nv_edited_at=null/);
 assert.match(sql,/nv_chat_no_anonymous_read.*restrictive for select to anon using \(false\)/);
 assert.match(sql,/nv_chat_staff_hard_delete_guard.*restrictive for delete to authenticated/);
 assert.match(sql,/current_user in \('anon','authenticated'\)/);
 assert.match(sql,/nv_edited_at is distinct from p_expected_edited_at/);
 assert.match(sql,/nv_chat_tombstone_read.*for select to authenticated/);
 assert.match(sql,/revoke all on function public\.nv_edit_chat_message.*from public,anon,authenticated/);
 assert.match(sql,/revoke all on function public\.nv_delete_chat_message.*from public,anon,authenticated/);
 assert(!/update\s+storage\.buckets/i.test(sql));
});
