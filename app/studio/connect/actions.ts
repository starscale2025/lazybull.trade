"use server";

// The two buttons on /studio/connect. Server Actions carry Next's built-in
// Origin check, so another site cannot press Allow on a visitor's behalf; the
// session is read again here rather than trusted from the page render.

import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { logServerEvent } from "@/lib/db/events";
import { ConnectParams, callbackUrl, mintConnectCode } from "@/lib/studio/tokens";

function paramsFrom(form: FormData) {
  return ConnectParams.safeParse({
    port: form.get("port"),
    state: form.get("state"),
    challenge: form.get("challenge"),
    device: form.get("device") || undefined,
  });
}

export async function approveStudio(form: FormData) {
  const p = paramsFrom(form);
  if (!p.success) redirect("/studio/connect?error=invalid");
  const session = await auth();
  if (!session?.user?.id) redirect("/auth/signin?callbackUrl=%2Fstudio%2Fconnect");

  const code = await mintConnectCode(session.user.id, p.data);
  await logServerEvent("studio_connect_allowed", session.user.id);
  // Absolute URL: Next turns this into a client-side navigation to the app's
  // loopback listener (see node_modules/next/dist/docs/…/redirect.md).
  redirect(callbackUrl(p.data.port, { code, state: p.data.state }));
}

export async function denyStudio(form: FormData) {
  const p = paramsFrom(form);
  if (!p.success) redirect("/");
  redirect(callbackUrl(p.data.port, { error: "access_denied", state: p.data.state }));
}
