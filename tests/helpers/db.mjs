/* Test helper: run SQL against the test database.
   CI (local Supabase):  DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
   Otherwise:            SUPABASE_PROJECT_REF=<ref> and a Supabase access token
                         (SUPABASE_ACCESS_TOKEN, or injected by a proxy). */
import { execFileSync } from "node:child_process";

let client = null;

export async function sql(query) {
  if (process.env.DATABASE_URL) {
    if (!client) {
      const pg = (await import("pg")).default;
      client = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await client.connect();
    }
    const res = await client.query(query);
    const last = Array.isArray(res) ? res[res.length - 1] : res;
    return last.rows || [];
  }
  const ref = process.env.SUPABASE_PROJECT_REF;
  if (!ref) throw new Error("Set DATABASE_URL or SUPABASE_PROJECT_REF to run database tests.");
  const out = execFileSync("curl", [
    "-s", "-m", "60", "-X", "POST",
    `https://api.supabase.com/v1/projects/${ref}/database/query`,
    "-H", "Content-Type: application/json",
    "-H", `Authorization: Bearer ${process.env.SUPABASE_ACCESS_TOKEN || "proxy-injected"}`,
    "--data-binary", JSON.stringify({ query })
  ]).toString();
  const data = JSON.parse(out);
  if (!Array.isArray(data)) throw new Error(data.message || out);
  return data;
}

export async function close() { if (client) { await client.end(); client = null; } }

/* Test accounts always use @fetchmymatch.test addresses. */
export const TEST_DOMAIN = "fetchmymatch.test";

export async function cleanup() {
  await sql(`delete from public.chat_reports where reporter_id in (select id from auth.users where email like '%@${TEST_DOMAIN}')
                or reported_user_id in (select id from auth.users where email like '%@${TEST_DOMAIN}');
             delete from public.hangouts where title like 'E2E %';
             delete from public.clubs where name like 'E2E %';
             delete from auth.users where email like '%@${TEST_DOMAIN}';`);
}

/* Create a confirmed account directly in the database (no email is sent). */
export function userSql(id, email, password, name) {
  return `
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', '${id}', 'authenticated', 'authenticated', '${email}',
      extensions.crypt('${password}', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{"display_name":"${name}"}', now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), '${id}', '${id}',
      json_build_object('sub', '${id}', 'email', '${email}', 'email_verified', true), 'email', now(), now(), now());`;
}

/* Run a statement as a signed-in user (for setting up likes, etc.). */
export function asUser(id, statement) {
  return `do $x$ begin
    perform set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true);
    set local role authenticated;
    ${statement};
    reset role;
  end $x$;`;
}
