import "./aegis-api-client.js?v=20261208-api1";
import { initializeArtworkBridge } from "./aegis-artwork-client.js?v=20261208-universal1";
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.112.3/+esm';

const supabaseUrl = "https://baaygzddafopihtxyyjq.supabase.co";
const supabaseAnonKey = 'sb_publishable_O0JPmpCSe7TDoUxotIe4aQ_4EBgEBV8';

// Pin the browser SDK so every device runs the same auth/realtime code.
// Supabase JS 2.107+ removed the navigator.locks auth mutex that could
// deadlock on suspended/mobile browser contexts.
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { fetch: globalThis.nullverseApiFetch },
    auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
    }
});

// The bridge is a no-op on local sites and on hosts where the pilot is disabled.
export const artworkPilot = await initializeArtworkBridge(supabase);
