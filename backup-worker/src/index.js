// Revolution Fuel trade system - nightly backup of the database to Cloudflare R2.
//
// Once a night (see "crons" in wrangler.jsonc) this asks the database for a
// complete snapshot (public.backup_snapshot, protected by BACKUP_TOKEN) and
// saves it in the R2 bucket as db/YYYY-MM-DD.json. The result is reported
// back to the database (public.backup_report), so a failure shows up as an
// alert in the trade system. Nothing here is reachable from the internet:
// the Worker has no routes and answers any web request with 404.
//
// Settings:
//   SUPABASE_URL      in wrangler.jsonc - https://dxaajzdolalessivlseg.supabase.co
//   SUPABASE_ANON_KEY in wrangler.jsonc - the public key (sb_publishable_..., the same one in shared.js)
//   BACKUP_TOKEN      secret, set in the dashboard (trade-backup > Settings > Variables and Secrets),
//                     copied from the Supabase vault entry "backup_token"
//   BACKUPS           R2 bucket binding (trade-system-backups), in wrangler.jsonc

const FORMAT_PREFIX = '{"format":"revolution-fuel-trade-system-backup/1"';

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runBackup(env, controller.scheduledTime));
  },
  async fetch() {
    return new Response('Not found', { status: 404 });
  },
};

export async function runBackup(env, scheduledTime) {
  const day = new Date(scheduledTime || Date.now()).toISOString().slice(0, 10);
  const key = `db/${day}.json`;
  try {
    for (const name of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'BACKUP_TOKEN']) {
      if (!env[name]) throw new Error(`${name} is not set on the Worker`);
    }
    if (!env.BACKUPS) throw new Error('The R2 bucket binding BACKUPS is missing');
    const res = await rpc(env, 'backup_snapshot', { p_token: env.BACKUP_TOKEN });
    if (!res.ok) throw new Error(`backup_snapshot returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
    // Read it whole (R2 needs to know the size) without parsing it - parsing
    // 4+ MB of JSON would use far more CPU than the free plan allows.
    const body = await res.arrayBuffer();
    const head = new TextDecoder().decode(body.slice(0, FORMAT_PREFIX.length));
    if (head !== FORMAT_PREFIX) throw new Error(`Unexpected response from backup_snapshot: ${head.slice(0, 80)}`);
    const sha256 = toHex(await crypto.subtle.digest('SHA-256', body));
    await env.BACKUPS.put(key, body, {
      httpMetadata: { contentType: 'application/json' },
      customMetadata: { sha256, bytes: String(body.byteLength), savedAt: new Date().toISOString() },
    });
    // Read back the size R2 stored, as a check that the write landed.
    const stored = await env.BACKUPS.head(key);
    if (!stored || stored.size !== body.byteLength) throw new Error(`R2 holds ${stored ? stored.size : 'nothing'} bytes for ${key}, expected ${body.byteLength}`);
    await report(env, { p_ok: true, p_bytes: body.byteLength, p_sha256: sha256, p_object: key });
    return { ok: true, key, bytes: body.byteLength, sha256 };
  } catch (e) {
    const message = String((e && e.message) || e).slice(0, 500);
    console.error('Backup failed:', message);
    try { await report(env, { p_ok: false, p_object: key, p_message: message }); } catch (e2) { console.error('Could not report the failure:', e2); }
    return { ok: false, key, message };
  }
}

function rpc(env, fn, args) {
  return fetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    // The publishable key goes in the apikey header only: it isn't a JWT, so
    // Supabase's docs say not to send it as "Authorization: Bearer". With no
    // Authorization header the gateway runs the call as the anon role.
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(args),
  });
}

async function report(env, args) {
  const res = await rpc(env, 'backup_report', { p_token: env.BACKUP_TOKEN, ...args });
  if (!res.ok) throw new Error(`backup_report returned ${res.status}`);
}

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
