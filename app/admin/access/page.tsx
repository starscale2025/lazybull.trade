// /admin/access: who may use the AI on the site's own key, until when, and what
// it may cost. The layout above keeps everybody else out and says so; the check
// here is the second lock, for the day somebody moves the first one.
// The buttons go to app/api/admin/ai-access, which checks everything again.

import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { overview } from "@/lib/ai/access";
import { codeReady } from "@/lib/ai/admin-code";
import { claudeReady } from "@/lib/ai/claude";
import { AccessDesk } from "@/components/admin/AccessDesk";

export const metadata = {
  alternates: { canonical: "/admin/access" },
  title: "AI access — lazybull",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function AccessPage() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAdmin(email)) notFound();
  const now = await overview().catch(() => null);
  return <AccessDesk first={now} me={email.toLowerCase()} keyReady={claudeReady()} codeReady={codeReady()} />;
}
