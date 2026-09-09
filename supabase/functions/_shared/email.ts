export async function sendEmail(to, subject, html) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("NULLVERSE_FROM_EMAIL");
  if (!apiKey || !from || !to) return false;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html }),
  });
  return response.ok;
}
