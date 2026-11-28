"use client";

import { useActionState } from "react";
import { addDeduction, type DeductionFormState } from "@/actions/deductions";

// Admin logs a deduction with its reason at any point in the month; it lands on that
// month's payslip automatically (unsent payslips are recalculated on save).
export function DeductionForm({
  assistants,
  today,
  defaultAmount,
}: {
  assistants: { id: string; name: string }[];
  today: string; // yyyy-mm-dd (Cairo)
  defaultAmount: number;
}) {
  const [state, formAction, pending] = useActionState<DeductionFormState, FormData>(addDeduction, undefined);
  // React resets the (uncontrolled) form after each submit, so it is blank for the next entry.
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <label className="block">
        <span className="label">Assistant</span>
        <select name="assistantId" required defaultValue="" className="select">
          <option value="" disabled>Select…</option>
          {assistants.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      </label>
      <label className="block w-28">
        <span className="label">Amount (EGP)</span>
        <input type="number" name="amount" min={1} step="any" required placeholder={String(defaultAmount)} className="input" />
      </label>
      <label className="block">
        <span className="label">Date</span>
        <input type="date" name="date" required defaultValue={today} className="input" />
      </label>
      <label className="block min-w-[14rem] flex-1">
        <span className="label">Reason</span>
        <input type="text" name="reason" required maxLength={500} placeholder="e.g. Late to class on Tuesday" className="input" />
      </label>
      <button type="submit" disabled={pending} className="btn-primary">
        {pending ? "Saving…" : "Add deduction"}
      </button>
      {state?.error ? <p className="w-full text-sm text-danger">{state.error}</p> : null}
      {state?.ok ? <p className="w-full text-sm text-success">Deduction added.</p> : null}
    </form>
  );
}
