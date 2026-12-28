// /studio/connect: where LazyBull Studio (the Mac app) sends the browser to
// ask for a device token. Step 2 of lib/studio/tokens.ts.
//
// Signed out → the normal sign-in page, which brings the visitor straight back
// here with the same query string. Signed in → one question, asked plainly:
// let this Mac use your account?

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BullMark } from "@/components/BullMark";
import { PillButton } from "@/components/calm/kit";
import { auth } from "@/lib/auth";
import { ConnectParams } from "@/lib/studio/tokens";
import { approveStudio, denyStudio } from "./actions";

export const metadata: Metadata = {
  title: "Connect LazyBull Studio — lazybull",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function StudioConnectPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const parsed = ConnectParams.safeParse({
    port: one(sp.port),
    state: one(sp.state),
    challenge: one(sp.challenge),
    device: one(sp.device),
  });

  if (!parsed.success) {
    return (
      <Shell eyebrow="Studio" title="This link has expired." accent="Start again from the app.">
        <p className="mt-3 t-body-sm text-fg-dim">
          Open LazyBull Studio on your Mac and choose <b className="text-fg">Sign in with LazyBull</b>. It opens a
          fresh link here.
        </p>
      </Shell>
    );
  }

  const session = await auth().catch(() => null);
  if (!session?.user?.id) {
    const back = new URLSearchParams();
    for (const [k, v] of Object.entries(parsed.data)) if (v !== undefined) back.set(k, String(v));
    redirect(`/auth/signin?callbackUrl=${encodeURIComponent(`/studio/connect?${back}`)}`);
  }

  const p = parsed.data;
  const who = session.user.email ?? session.user.name ?? "your account";
  return (
    <Shell eyebrow="LazyBull Studio" title="Connect this Mac?" accent={p.device ? `“${p.device}”` : "LazyBull Studio"}>
      <p className="mt-3 t-body-sm text-fg-dim">
        Studio will use <b className="text-fg">{who}</b> to sync the strategies you publish and to run the coding
        copilot. What you ask it, with the strategy and results it is about, goes through our server to the AI. The rest
        stays on your Mac unless you publish it.
      </p>
      <ul className="mt-5 space-y-2 t-body-sm text-fg-dim">
        <li>· Studio never sees your Google password.</li>
        <li>· You can disconnect it from the app at any time.</li>
        <li>· Only allow this if you just started sign-in from Studio yourself.</li>
      </ul>
      <form className="mt-8 flex flex-col gap-3">
        <input type="hidden" name="port" value={p.port} />
        <input type="hidden" name="state" value={p.state} />
        <input type="hidden" name="challenge" value={p.challenge} />
        {p.device && <input type="hidden" name="device" value={p.device} />}
        <PillButton kind="primary" size="lg" type="submit" formAction={approveStudio} className="w-full">
          Allow
        </PillButton>
        <PillButton size="lg" type="submit" formAction={denyStudio} className="w-full">
          Cancel
        </PillButton>
      </form>
    </Shell>
  );
}

function Shell({
  eyebrow,
  title,
  accent,
  children,
}: {
  eyebrow: string;
  title: string;
  accent: string;
  children: React.ReactNode;
}) {
  return (
    <main className="page-aura grid min-h-screen place-items-center overflow-x-clip bg-bg px-5 text-fg">
      <div className="flex w-full max-w-md flex-col items-center gap-8">
        <Link href="/" className="flex items-center gap-2 font-display text-2xl tracking-tightest">
          <BullMark className="h-6 w-8" />
          lazybull<span className="text-fg-dim">.</span>
        </Link>
        <div className="calm-panel w-full p-8">
          <i aria-hidden className="lit-aura" />
          <div className="t-eyebrow text-brand-ink">{eyebrow}</div>
          <h1 className="mt-3 font-display text-3xl tracking-tightest leading-[1.05] text-fg">
            {title}
            <br />
            <span className="t-accent">{accent}</span>
          </h1>
          {children}
        </div>
      </div>
    </main>
  );
}
