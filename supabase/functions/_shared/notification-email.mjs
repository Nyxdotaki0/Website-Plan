export const SITE='https://nullverse.dev';
export const REPLY='nullverse.business@gmail.com';
export const escapeHtml=(s)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=(v)=>{const d=new Date(v);return v&&Number.isFinite(+d)?d.toUTCString():null;};
export function renderEmail(kind, details={}) {
 const ref=details.reference?`Reference: ${String(details.reference).slice(0,150)}`:'';
 const expiry=date(details.expires);
 const entries={
  account_restricted:['Account restriction','Some account privileges have been restricted.','safety'],
  account_suspended:[expiry?'Temporary account suspension':'Account suspension',expiry?'Your account has been temporarily suspended (timed out).':'Your account has been suspended.','safety'],
  account_banned:['Account ban','Your Nullverse account has been banned.','safety'],
  account_active:['Account access restored','Your account moderation status is now active.','safety'],
  appeal_under_review:['Appeal under review','Your moderation appeal is being reviewed.','safety'],
  appeal_resolved:['Appeal approved','Your moderation appeal has been approved.','safety'],
  appeal_rejected:['Appeal decision','Your moderation appeal was not approved.','safety'],
  content_hidden:['Content hidden','A creation you posted has been hidden by moderation. Contact Nullverse if you need clarification or want to discuss a review.','safety'],
  content_restored:['Content restored','Content previously hidden by moderation has been restored.','safety'],
  content_removed:['Content removed','Content you posted has been removed by moderation. Contact Nullverse if you need clarification.','safety'],
  report_reviewed:['Report reviewed','Our team has finished reviewing your report. To protect everyone’s privacy, individual moderation details are not included.','safety'],
  support_received:['Support request received','We received your request. Keep your reference number for follow-up.','support'],
  support_under_review:['Support request under review','Our team is reviewing your request.','support'],
  support_waiting_on_user:['Support follow-up requested','Our team needs to hear from you. Reply with your reference number for assistance.','support'],
  support_resolved:['Support request resolved','Your request has been marked resolved. Reply with your reference number if you still need help.','support'],
  support_closed:['Support request closed','Your request has been closed. Reply with your reference number if you still need help.','support'],
  deletion_scheduled:['Account deletion scheduled','Your account is in its 30-day deletion grace period. Sign in before the scheduled date to cancel. If you did not request this, contact us immediately.','accounts'],
  deletion_cancelled:['Account deletion cancelled','Your scheduled account deletion has been cancelled. If you did not request this, contact us.','accounts'],
  deletion_completed:['Account deletion completed','Your Nullverse account deletion has completed.','accounts'],
  billing_purchase:['Premium membership activated','Your verified Premium purchase has been recorded. Review your membership details in Account Settings.','accounts'],
  billing_renewal:['Premium membership renewed','Your verified subscription renewal has been recorded. Review the new membership period in Account Settings.','accounts'],
  billing_cancelled:['Premium renewal canceled','Automatic renewal has been canceled. Any remaining eligible paid access will continue through the recorded end date.','accounts'],
  billing_payment_failed:['Premium renewal issue','Your subscription renewal could not be completed. Review your membership details or contact support.','accounts'],
  billing_expired:['Premium membership ended','Your paid membership period has ended. Your saved Premium designs remain stored, and any independent Premium grant is unaffected.','accounts'],
  billing_refunded:['Premium refund recorded','A verified refund was recorded for your Premium membership. Review your membership details or contact support.','accounts'],
  billing_disputed:['Premium payment under review','A payment dispute was recorded for your Premium membership. Review your membership details or contact support.','accounts']
 };
 if (!Object.hasOwn(entries,kind)) throw new Error('Unknown email kind');
 const [heading,body,group]=entries[kind];
 const lines=[body];
 if(['account_restricted','account_suspended','account_banned'].includes(kind)) {
  if(details.reason) lines.push(`Reason: ${String(details.reason).slice(0,2000)}`);
  if(expiry) lines.push(`Scheduled end: ${expiry}`);
  lines.push('If you believe this decision is incorrect, contact Nullverse support to discuss review options.');
 }
 if(kind==='deletion_scheduled'&&expiry) lines.push(`Scheduled deletion: ${expiry}`);
 if(kind.startsWith('billing_') && expiry) lines.push(`Recorded paid-through date: ${expiry}`);
 if(ref) lines.push(ref);
 const url=kind.startsWith('billing_')?`${SITE}/account-settings.html#membership`:kind==='deletion_scheduled'?`${SITE}/login.html`:`${SITE}/contact.html`;
 const action=kind.startsWith('billing_')?'View membership':kind==='deletion_scheduled'?'Sign in to Nullverse':'Contact Nullverse';
 const html=`<!doctype html><html lang="en"><body style="margin:0;background:#0e0e14;color:#eee;font-family:Arial,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0e0e14"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" style="max-width:560px;background:#181821;border:1px solid #353545;border-radius:12px" cellpadding="0" cellspacing="0"><tr><td style="padding:28px;color:#eee"><img src="${SITE}/Nullverse-3.png" alt="Nullverse" width="145" style="max-width:145px;height:auto;display:block"><p style="color:#b8a9eb;font-size:12px;letter-spacing:2px">NULLVERSE · ${group.toUpperCase()}</p><h1 style="font-size:25px;line-height:1.3;color:#fff">${escapeHtml(heading)}</h1>${lines.map(x=>`<p style="font-size:16px;line-height:1.6;color:#dedee9;overflow-wrap:anywhere">${escapeHtml(x).replace(/\r?\n/g,'<br>')}</p>`).join('')}<p style="padding:12px 0"><a href="${url}" style="background:#c6b7f2;color:#171321;text-decoration:none;font-weight:bold;padding:12px 18px;border-radius:6px;display:inline-block">${action}</a></p><p style="font-size:12px;color:#b6b6c5;line-height:1.6">This is a transactional message from Nullverse. For help, reply to this message or contact ${REPLY}.<br><a href="${SITE}/privacy.html" style="color:#c6b7f2">Privacy</a> · <a href="${SITE}/community-guidelines.html" style="color:#c6b7f2">Community Guidelines</a></p></td></tr></table></td></tr></table></body></html>`;
 return {subject:`Nullverse | ${heading}`,html,text:[heading,...lines,`${action}: ${url}`,`Support: ${REPLY}`].join('\n\n'),from:`Nullverse ${group==='safety'?'Trust & Safety':group==='support'?'Support':'Accounts'} <${group}@mail.nullverse.dev>`,reply_to:REPLY};
}
export function retryable(status,code='') {return status===408||status===425||status===429||status>=500||(status===409&&code==='concurrent_idempotent_requests');}
export function retryDelay(attempts,status){return Math.min(3600,Math.max(status===429?900:60,60*2**Math.min(attempts-1,6)));}
