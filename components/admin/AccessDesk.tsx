"use client";

// The desk behind /admin/access. It only shows and asks: who may do what is
// decided in app/api/admin/ai-access/route.ts, again for every press.
// Giving needs the code from the phone. Taking away never does.

import { useState, type ReactNode } from "react";
import type { Overview } from "@/lib/ai/access";

const TERMS = [[1, "1 day"], [7, "1 week"], [30, "30 days"], [90, "90 days"]] as const;
const field = "h-10 w-full rounded-[10px] border border-border bg-bg px-3 text-[0.9375rem] text-fg outline-none placeholder:text-fg-faint focus-visible:border-brand-ink";
const quiet = "inline-flex h-9 shrink-0 items-center rounded-[10px] border border-border px-3.5 text-[0.875rem] text-fg-dim hover:text-fg disabled:opacity-50";
const main = "btn-primary-glass inline-flex h-10 items-center justify-center px-5 text-[0.9375rem] font-medium disabled:opacity-45";

const money = (n: number) => `$${n.toFixed(2)}`;
const day = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const moment = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

function Part({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-12">
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="text-[1.25rem] font-medium tracking-[-0.02em] text-fg">{title}</h2>
        {aside && <span className="text-[0.875rem] text-fg-faint">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

function Label({ name, hint, children }: { name: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[0.875rem] text-fg-dim">{name}{hint && <span className="text-fg-faint"> {hint}</span>}</span>
      {children}
    </label>
  );
}

function Pick<T extends string | number>({ name, all, value, on }: { name: string; all: readonly (readonly [T, string])[]; value: T; on: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={name} className="flex flex-wrap gap-1.5">
      {all.map(([v, said]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => on(v)}
          className={`h-10 rounded-[10px] border px-3.5 text-[0.9375rem] ${v === value ? "border-brand-ink text-fg" : "border-border text-fg-dim hover:text-fg"}`}>{said}</button>
      ))}
    </div>
  );
}

const Code = ({ value, on }: { value: string; on: (v: string) => void }) => (
  <Label name="Code from your phone">
    <input className={`${field} max-w-[9rem] tabular-nums tracking-[0.2em]`} value={value} onChange={(e) => on(e.target.value.replace(/\D/g, "").slice(0, 6))}
      inputMode="numeric" autoComplete="one-time-code" placeholder="000000" />
  </Label>
);

export function AccessDesk({ first, me, keyReady, codeReady }: { first: Overview | null; me: string; keyReady: boolean; codeReady: boolean }) {
  const [now, setNow] = useState(first);
  const [busy, setBusy] = useState("");
  const [said, setSaid] = useState<{ at: string; text: string; bad?: boolean } | null>(null);
  const [emails, setEmails] = useState(""), [days, setDays] = useState<number>(30), [perDay, setPerDay] = useState("50"), [code, setCode] = useState("");
  const [who, setWho] = useState(first?.policy.who ?? "invited"), [dollars, setDollars] = useState(String(first?.policy.dollarsPerDay ?? 5));
  const [all, setAll] = useState(String(first?.policy.perDay ?? 20)), [code2, setCode2] = useState("");
  const [sure, setSure] = useState("");

  const ask = async (at: string, body: object, good: string) => {
    setBusy(at); setSaid(null);
    const r = await fetch("/api/admin/ai-access", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(async (r) => (await r.json()) as { ok: boolean; error?: string; now?: Overview }).catch(() => ({ ok: false, error: "The site didn’t answer." }) as { ok: boolean; error?: string; now?: Overview });
    setBusy("");
    setCode(""); setCode2(""); setSure("");
    if (r.now) setNow(r.now);
    setSaid(r.ok ? { at, text: good } : { at, text: r.error === "not found" ? "You aren’t signed in as an admin any more." : r.error ?? "That didn’t work.", bad: true });
    return r.ok;
  };
  const Said = ({ at }: { at: string }) => said?.at === at ? <p role="status" className={`text-[0.9375rem] ${said.bad ? "text-bear" : "text-brand-ink"}`}>{said.text}</p> : null;

  if (!now) {
    return <main className="mx-auto max-w-[54rem] px-6 py-16"><h1 className="t-subtitle">AI access</h1><p className="mt-4 text-fg-dim">The database doesn’t answer, so nobody can use the AI right now. Load the page again in a minute.</p></main>;
  }
  const list = emails.split(/[\s,;]+/).filter(Boolean), { policy } = now, part = Math.min(1, now.spentToday / policy.dollarsPerDay);

  return (
    <main className="mx-auto max-w-[54rem] px-6 pb-24 pt-10">
      <a href="/admin" className="text-[0.875rem] text-fg-faint hover:text-fg">← Cockpit</a>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="t-subtitle text-fg">AI access</h1>
          <p className="mt-2 max-w-[34rem] text-[0.9375rem] leading-relaxed text-fg-dim">
            {!policy.on ? "The AI is off. Nobody can use it." : policy.who === "everyone" ? "Everybody who is signed in can use the AI on your key." : "Only the people below, and you, can use the AI on your key."}
          </p>
        </div>
        {policy.on && <button className={`${quiet} hover:border-bear hover:text-bear`} disabled={!!busy} onClick={() => void ask("off", { do: "off" }, "The AI is off for everybody.")}>Switch it off now</button>}
      </div>
      <div className="mt-2"><Said at="off" /></div>

      {(!keyReady || !codeReady) && (
        <div className="mt-6 rounded-[14px] border border-amber/40 bg-amber/5 p-5 text-[0.9375rem] leading-relaxed text-fg-dim">
          {!keyReady && <p><b className="font-medium text-fg">The key is missing.</b> Put it into Vercel as <code>ANTHROPIC_API_KEY</code>. Until then nobody gets an answer.</p>}
          {!codeReady && <p className={keyReady ? "" : "mt-2"}><b className="font-medium text-fg">The phone code is missing.</b> Run <code>node scripts/admin-code-key.mjs</code> and put the line into Vercel as <code>ADMIN_CODE_SECRET</code>. Until then nobody can be let in.</p>}
        </div>
      )}

      <div className="mt-8">
        <div className="flex items-baseline justify-between text-[0.9375rem]"><span className="text-fg">{money(now.spentToday)} today</span><span className="text-fg-faint">stops at {money(policy.dollarsPerDay)}</span></div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className={`h-full rounded-full ${part > 0.85 ? "bg-amber" : "bg-brand-ink"}`} style={{ width: `${part * 100}%` }} /></div>
      </div>

      <Part title="Let somebody in">
        <form className="space-y-5" onSubmit={async (e) => {
          e.preventDefault();
          if (await ask("invite", { do: "invite", emails: list, days, perDay: Number(perDay), code }, list.length === 1 ? `${list[0]} is in.` : `${list.length} people are in.`)) setEmails("");
        }}>
          <Label name="Their Google email" hint="(several are fine, one on each line)">
            <textarea className={`${field} h-auto min-h-10 resize-y py-2`} rows={Math.min(6, Math.max(1, emails.split("\n").length))} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="name@gmail.com" spellCheck={false} autoComplete="off" />
          </Label>
          <div className="flex flex-wrap items-end gap-x-8 gap-y-5">
            <div><span className="mb-1.5 block text-[0.875rem] text-fg-dim">For how long</span><Pick name="For how long" all={TERMS} value={days} on={setDays} /></div>
            <Label name="Questions a day"><input className={`${field} max-w-[7rem] tabular-nums`} inputMode="numeric" value={perDay} onChange={(e) => setPerDay(e.target.value.replace(/\D/g, "").slice(0, 3))} /></Label>
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <Code value={code} on={setCode} />
            <button className={main} disabled={!list.length || code.length !== 6 || !Number(perDay) || !!busy || !codeReady}>{busy === "invite" ? "Letting in…" : "Let in"}</button>
          </div>
          <Said at="invite" />
        </form>
      </Part>

      <Part title="People" aside={now.people.length ? `${now.people.filter((p) => !p.ended).length} can use it` : undefined}>
        {!now.people.length ? <p className="text-[0.9375rem] text-fg-dim">Nobody yet. You can always use it yourself, as {me}.</p> : (
          <ul className="divide-y divide-border border-y border-border">
            {now.people.map((p) => (
              <li key={p.email} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3.5">
                <div className={`min-w-0 flex-1 basis-64 ${p.ended ? "opacity-55" : ""}`}>
                  <p className="truncate text-[0.9375rem] text-fg">{p.email}</p>
                  <p className="text-[0.875rem] text-fg-faint">{p.ended ? `ended ${day(p.until)}` : `until ${day(p.until)}`}</p>
                </div>
                <p className="text-[0.875rem] tabular-nums text-fg-dim">{p.asked} of {p.perDay} today · {money(p.spent)}</p>
                {sure === p.email
                  ? <button className={`${quiet} border-bear text-bear`} disabled={!!busy} onClick={() => void ask("people", { do: "remove", email: p.email }, `${p.email} is out.`)}>Yes, remove</button>
                  : <button className={quiet} disabled={!!busy} onClick={() => setSure(p.email)} aria-label={`Remove ${p.email}`}>Remove</button>}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3"><Said at="people" /></div>
      </Part>

      <Part title="Rules">
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void ask("rules", { do: "rules", on: true, who, dollarsPerDay: Number(dollars), perDay: Number(all), code: code2 }, "Saved. It holds from now on."); }}>
          <div><span className="mb-1.5 block text-[0.875rem] text-fg-dim">Who can use it</span>
            <Pick name="Who can use it" all={[["invited", "Only people I let in"], ["everyone", "Everybody who is signed in"]] as const} value={who} on={setWho} /></div>
          <div className="flex flex-wrap items-end gap-x-8 gap-y-5">
            <Label name="Stop for the day at" hint="(dollars, everybody together)"><input className={`${field} max-w-[7rem] tabular-nums`} inputMode="decimal" value={dollars} onChange={(e) => setDollars(e.target.value.replace(/[^\d.]/g, "").slice(0, 6))} /></Label>
            {who === "everyone" && <Label name="Questions a day" hint="(for people you haven’t let in yourself)"><input className={`${field} max-w-[7rem] tabular-nums`} inputMode="numeric" value={all} onChange={(e) => setAll(e.target.value.replace(/\D/g, "").slice(0, 3))} /></Label>}
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <Code value={code2} on={setCode2} />
            <button className={main} disabled={code2.length !== 6 || !Number(dollars) || !Number(all) || !!busy || !codeReady}>{busy === "rules" ? "Saving…" : policy.on ? "Save" : "Save and switch on"}</button>
          </div>
          <Said at="rules" />
        </form>
      </Part>

      <Part title="What was changed" aside="UTC">
        {!now.log.length ? <p className="text-[0.9375rem] text-fg-dim">Nothing yet. Every change will be listed here, with who made it.</p> : (
          <ul className="space-y-2.5 text-[0.875rem]">
            {now.log.map((l, i) => (
              <li key={i} className="flex flex-wrap gap-x-4 gap-y-0.5">
                <time className="w-28 shrink-0 tabular-nums text-fg-faint">{moment(l.at)}</time>
                <span className="min-w-0 flex-1 break-words text-fg-dim"><span className="text-fg">{l.by}</span> {l.did}{l.who && <> <span className="text-fg">{l.who}</span></>}{l.note && `: ${l.note}`}</span>
              </li>
            ))}
          </ul>
        )}
      </Part>
    </main>
  );
}
