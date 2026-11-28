import Link from "next/link";
import { prisma } from "@/lib/db";
import { formatCairo } from "@/lib/datetime";
import { resolveConfigFor } from "@/lib/operation";
import { monthWindow } from "@/lib/pay";
import { removeDeduction, restoreDeduction } from "@/actions/deductions";
import { DeductionForm } from "./deduction-form";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export type DeductionFilters = {
  dm?: string; // month 1-12
  dy?: string; // year
  dwho?: string; // assistantId
};

const egp = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const dateFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export async function DeductionsPanel({
  operationId,
  sp,
}: {
  operationId: string;
  sp: Record<string, string | undefined>;
}) {
  const now = new Date();
  const curMonth = Number(formatCairo(now, "M"));
  const curYear = Number(formatCairo(now, "yyyy"));
  const m = Number(sp.dm) >= 1 && Number(sp.dm) <= 12 ? Number(sp.dm) : curMonth;
  const y = Number(sp.dy) >= 2024 && Number(sp.dy) <= 2100 ? Number(sp.dy) : curYear;
  const who = sp.dwho || undefined;
  const { start, end } = monthWindow(m, y);

  const [assistants, rows, cfg, sentCalcs] = await Promise.all([
    prisma.assistant.findMany({
      where: { operationId, active: true, user: { active: true } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.payDeduction.findMany({
      where: { operationId, date: { gte: start, lt: end }, ...(who ? { assistantId: who } : {}) },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        amount: true,
        reason: true,
        date: true,
        createdAt: true,
        createdById: true,
        removedAt: true,
        removedById: true,
        assistantId: true,
        assistant: { select: { name: true } },
      },
    }),
    resolveConfigFor(operationId),
    prisma.payCalculation.findMany({
      where: { status: "sent", payPeriod: { operationId, month: m, year: y } },
      select: { assistantId: true },
    }),
  ]);
  const frozen = new Set(sentCalcs.map((c) => c.assistantId));

  const userIds = [...new Set(rows.flatMap((r) => [r.createdById, r.removedById]).filter((x): x is string => !!x))];
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } })
    : [];
  const userName = new Map(users.map((u) => [u.id, u.name?.trim() || u.email]));

  const active = rows.filter((r) => !r.removedAt);
  const total = active.reduce((s, r) => s + Number(r.amount), 0);
  const perAssistant = new Map<string, { name: string; total: number; count: number }>();
  for (const r of active) {
    const p = perAssistant.get(r.assistantId) ?? { name: r.assistant.name, total: 0, count: 0 };
    p.total += Number(r.amount);
    p.count += 1;
    perAssistant.set(r.assistantId, p);
  }

  const href = (patch: DeductionFilters) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) q.set(k, String(v));
    return `/dashboard?${q.toString()}#deductions`;
  };
  const prev = m === 1 ? { dm: "12", dy: String(y - 1) } : { dm: String(m - 1), dy: String(y) };
  const next = m === 12 ? { dm: "1", dy: String(y + 1) } : { dm: String(m + 1), dy: String(y) };
  const isCurrent = m === curMonth && y === curYear;

  return (
    <section id="deductions" className="card overflow-hidden">
      <div className="border-b border-border px-5 py-4">
        <h2 className="section-title">Deductions</h2>
        <p className="mt-0.5 text-sm text-muted">
          Log a deduction with its reason any time. It goes on that month&apos;s payslip automatically.
        </p>
      </div>

      <div className="border-b border-border px-5 py-4">
        <DeductionForm
          assistants={assistants}
          today={formatCairo(now, "yyyy-MM-dd")}
          defaultAmount={cfg.lateDeduction}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-3 text-sm">
        <span className="flex items-center gap-2">
          <Link href={href(prev)} scroll={false} className="btn-secondary btn-sm" aria-label="Previous month">←</Link>
          <span className="min-w-[8.5rem] text-center font-medium">{MONTHS[m - 1]} {y}</span>
          <Link href={href(next)} scroll={false} className="btn-secondary btn-sm" aria-label="Next month">→</Link>
          {!isCurrent && (
            <Link href={href({ dm: undefined, dy: undefined })} scroll={false} className="link text-xs">This month</Link>
          )}
        </span>
        <form action="/dashboard" className="flex items-center gap-2">
          {Object.entries(sp)
            .filter(([k, v]) => k !== "dwho" && v)
            .map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <select name="dwho" defaultValue={who ?? ""} className="select !w-auto !py-1.5 text-sm">
            <option value="">All assistants</option>
            {assistants.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <button type="submit" className="btn-secondary btn-sm">Filter</button>
        </form>
        <span className="ml-auto text-muted">
          {active.length} deduction{active.length === 1 ? "" : "s"} ·{" "}
          <span className="font-semibold text-danger">−{egp(total)} {cfg.currency}</span>
        </span>
      </div>

      {perAssistant.size > 1 && (
        <div className="flex flex-wrap gap-2 border-b border-border px-5 py-3">
          {[...perAssistant.entries()].map(([id, p]) => (
            <Link key={id} href={href({ dwho: id })} scroll={false} className="badge-neutral hover:underline">
              {p.name}: −{egp(p.total)} ({p.count})
            </Link>
          ))}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted">No deductions logged for {MONTHS[m - 1]} {y}.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => {
            const removed = !!r.removedAt;
            const locked = frozen.has(r.assistantId);
            return (
              <li key={r.id} className={`flex flex-wrap items-start gap-x-3 gap-y-1 px-5 py-3 text-sm ${removed ? "bg-card-muted" : ""}`}>
                <span className="w-24 shrink-0 font-medium tabular-nums">{dateFmt.format(r.date)}</span>
                <span className="w-36 shrink-0 font-medium">{r.assistant.name}</span>
                <span className="min-w-[12rem] flex-1">
                  <span className={removed ? "text-faint line-through" : "text-fg"}>{r.reason}</span>
                  <span className="block text-xs text-faint">
                    Added {formatCairo(r.createdAt, "d MMM, h:mm a")}
                    {r.createdById && userName.get(r.createdById) ? ` by ${userName.get(r.createdById)}` : ""}
                    {removed && (
                      <>
                        {" · "}Removed {formatCairo(r.removedAt!, "d MMM, h:mm a")}
                        {r.removedById && userName.get(r.removedById) ? ` by ${userName.get(r.removedById)}` : ""}
                      </>
                    )}
                    {locked && " · payslip sent"}
                  </span>
                </span>
                <span className={`tabular-nums font-medium ${removed ? "text-faint line-through" : "text-danger"}`}>
                  −{egp(Number(r.amount))}
                </span>
                {!locked && (
                  <form action={(removed ? restoreDeduction : removeDeduction).bind(null, r.id)} className="w-16 text-right">
                    <button type="submit" className={`text-xs hover:underline ${removed ? "text-brand" : "text-danger"}`}>
                      {removed ? "Restore" : "Remove"}
                    </button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
