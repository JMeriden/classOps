"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireRole } from "@/lib/auth-guards";
import { logActivity } from "@/lib/activity";
import { currentOperationId } from "@/lib/operation";
import { refreshUnsentPay } from "@/lib/quiz-incidents";

export type DeductionFormState = { ok?: boolean; error?: string; at?: number } | undefined;

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// The payslip for this assistant+month has already gone out: it is frozen, so a deduction
// dated in that month would never be charged. Refuse instead of silently losing it.
async function payslipSent(assistantId: string, date: Date): Promise<boolean> {
  const month = date.getUTCMonth() + 1;
  const year = date.getUTCFullYear();
  const sent = await prisma.payCalculation.findFirst({
    where: { assistantId, payPeriod: { month, year }, status: "sent" },
    select: { id: true },
  });
  return !!sent;
}

function refresh() {
  revalidatePath("/dashboard");
  revalidatePath("/pay", "layout");
}

export async function addDeduction(_prev: DeductionFormState, formData: FormData): Promise<DeductionFormState> {
  const admin = await requireRole("admin");
  const operationId = await currentOperationId();
  const assistantId = String(formData.get("assistantId") ?? "");
  const amount = Number(formData.get("amount"));
  const reason = String(formData.get("reason") ?? "").trim();
  const dateStr = String(formData.get("date") ?? "");

  if (!assistantId) return { error: "Pick an assistant." };
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter an amount above 0." };
  if (amount > 100_000) return { error: "That amount looks too large." };
  if (!reason) return { error: "Write the reason." };
  if (reason.length > 500) return { error: "Keep the reason under 500 characters." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return { error: "Pick a date." };
  const date = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return { error: "Pick a valid date." };

  const assistant = await prisma.assistant.findFirst({
    where: { id: assistantId, operationId },
    select: { id: true, name: true },
  });
  if (!assistant) return { error: "Assistant not found." };
  if (await payslipSent(assistantId, date)) {
    return {
      error: `${assistant.name}'s ${MONTHS[date.getUTCMonth()]} payslip was already sent. Date the deduction in a later month.`,
    };
  }

  const d = await prisma.payDeduction.create({
    data: { operationId, assistantId, amount, reason, date, createdById: admin.id },
  });
  await refreshUnsentPay(assistantId, date.getUTCMonth() + 1, date.getUTCFullYear());
  await logActivity({
    actorId: admin.id,
    actorRole: admin.role,
    action: "added_deduction",
    entityType: "pay_deduction",
    entityId: d.id,
    metadata: { assistantId, amount, reason },
  });
  refresh();
  return { ok: true, at: Date.now() };
}

// Soft-remove: the row stays in the history, struck through, and stops counting toward pay.
export async function removeDeduction(id: string): Promise<void> {
  const admin = await requireRole("admin");
  const operationId = await currentOperationId();
  const d = await prisma.payDeduction.findFirst({ where: { id, operationId, removedAt: null } });
  if (!d) return;
  if (await payslipSent(d.assistantId, d.date)) return;
  await prisma.payDeduction.update({
    where: { id },
    data: { removedAt: new Date(), removedById: admin.id },
  });
  await refreshUnsentPay(d.assistantId, d.date.getUTCMonth() + 1, d.date.getUTCFullYear());
  await logActivity({
    actorId: admin.id,
    actorRole: admin.role,
    action: "removed_deduction",
    entityType: "pay_deduction",
    entityId: id,
  });
  refresh();
}

export async function restoreDeduction(id: string): Promise<void> {
  const admin = await requireRole("admin");
  const operationId = await currentOperationId();
  const d = await prisma.payDeduction.findFirst({ where: { id, operationId, removedAt: { not: null } } });
  if (!d) return;
  if (await payslipSent(d.assistantId, d.date)) return;
  await prisma.payDeduction.update({ where: { id }, data: { removedAt: null, removedById: null } });
  await refreshUnsentPay(d.assistantId, d.date.getUTCMonth() + 1, d.date.getUTCFullYear());
  await logActivity({
    actorId: admin.id,
    actorRole: admin.role,
    action: "restored_deduction",
    entityType: "pay_deduction",
    entityId: id,
  });
  refresh();
}
