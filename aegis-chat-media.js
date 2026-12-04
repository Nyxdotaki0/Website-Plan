// Aegis 1.1: use stored legacy URLs as object references, never as download URLs.
// Browser SDK sends the signed-in user's credentials; Storage enforces RLS.
const projectOrigin = 'https://baaygzddafopihtxyyjq.supabase.co';
const prefix = '/storage/v1/object/public/chat-images/';
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const pathPattern = new RegExp(`^${uuid}/${uuid}/[a-zA-Z0-9_-]+-chat\\.webp$`);
export function chatAttachmentPath(reference, senderId, conversationId) {
  try {
    const url = new URL(reference);
    if (url.origin !== projectOrigin || url.username || url.password || !url.pathname.startsWith(prefix)) return null;
    const path = url.pathname.slice(prefix.length);
    if (!pathPattern.test(path)) return null;
    const [sender, conversation] = path.split('/');
    if (sender !== senderId || conversation !== conversationId) return null;
    return path;
  } catch { return null; }
}
export async function downloadChatAttachment(client, path, fetcher=fetch) {
  if (!pathPattern.test(path)) throw new Error('Invalid attachment reference');
  // Request the authenticated object endpoint even while the old public bucket is staged.
  // No credentials in the URL; do not use cached responses or follow redirects.
  const {data,error} = await client.auth.getSession();
  const token = data?.session?.access_token;
  if (error || !token) throw new Error('Sign in to view this attachment');
  const response = await fetcher(`${projectOrigin}/storage/v1/object/authenticated/chat-images/${path}`, {
    method:'GET', cache:'no-store', redirect:'error', credentials:'omit',
    headers:{Authorization:`Bearer ${token}`, apikey:'sb_publishable_O0JPmpCSe7TDoUxotIe4aQ_4EBgEBV8'}
  });
  if (!response.ok) throw new Error('Attachment unavailable');
  const contentLength=Number(response.headers.get('content-length') || 0);
  if (contentLength > 12*1024*1024) throw new Error('Attachment too large');
  const blob = await response.blob();
  // Normally WebP; also recognize legacy raster fallbacks, never SVG or HTML.
  const header = new Uint8Array(await blob.slice(0,12).arrayBuffer());
  const isWebp=header.length===12 && String.fromCharCode(...header.slice(0,4))==='RIFF' && String.fromCharCode(...header.slice(8,12))==='WEBP';
  const isPng=header.length>=8 && [137,80,78,71,13,10,26,10].every((b,i)=>header[i]===b);
  const isJpeg=header.length>=3 && header[0]===255 && header[1]===216 && header[2]===255;
  const type=isWebp?'image/webp':isPng?'image/png':isJpeg?'image/jpeg':null;
  if (!type || blob.size > 12*1024*1024) throw new Error('Unsupported attachment');
  return new Blob([blob],{type});
}
