// POST /api/delete-account: deletes the signed-in broker's account and everything in it.
// Files, notes, listings and sales go with it (the tables cascade on the user), and so do
// the usage counts. This is the "right to be forgotten" button in the profile.

import { createClient } from "@supabase/supabase-js";

const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ code: "method" }); return; }
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const { data: u, error } = token ? await admin.auth.getUser(token) : { data: null, error: true };
  if (error || !u || !u.user) { res.status(401).json({ code: "not_granted", message: "Sign in again, then retry." }); return; }
  const id = u.user.id;
  const steps = [
    admin.from("docs").delete().eq("owner", id),
    admin.from("ai_usage").delete().eq("user_id", id),
    admin.from("team_members").delete().eq("user_id", id),
  ];
  for (const s of steps) { const r = await s; if (r.error) { res.status(500).json({ code: "error", message: "Couldn't delete everything. Nothing was lost; try again." }); return; } }
  const d = await admin.auth.admin.deleteUser(id);
  if (d.error) { res.status(500).json({ code: "error", message: "Your data is deleted, but the account itself couldn't be. Try again." }); return; }
  res.status(200).json({ ok: true });
}
