// Explicit Supabase SDK fetch adapter; only the project's REST traffic is routed.
(function(root){
 const upstream='https://baaygzddafopihtxyyjq.supabase.co';
 const hosts=new Set(['nullverse.dev','aegis-preview.nullverse.dev']);
 root.nullverseApiFetch=function(input,init){
  const raw=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  const url=new URL(raw,root.location.origin);
  if(!hosts.has(root.location.hostname)||url.origin!==upstream||!url.pathname.startsWith('/rest/v1/'))return root.fetch(input,init);
  const target=root.location.origin+'/aegis-api'+url.pathname+url.search;
  if(input instanceof Request)return root.fetch(new Request(target,new Request(input,init)));
  return root.fetch(target,init);
 };
})(globalThis);
