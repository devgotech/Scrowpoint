"use client";

import { useEffect, useId, useState } from "react";
import { ChevronDown, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { adminApi, type StaffMemberDTO } from "@/lib/api";
import { cn } from "@/lib/utils";

const ROLE_LABELS: Record<string, string> = {
  admin: "admin",
  mediator: "mediator",
  senior_mediator: "senior mediator",
};

const naira = (amount: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(amount);

/**
 * Admins and senior mediators hand a dispute to a mediator, senior mediator
 * or admin. Mediators can only see and rule on cases assigned to them.
 * Folded away behind "Reassign" until it's needed.
 */
export function CaseAssignmentPanel({
  caseId,
  onAssigned,
  staff: givenStaff,
  label = "Reassign",
}: {
  caseId: string;
  onAssigned?: () => void;
  /** The staff who can take a case, when the page has already loaded them. */
  staff?: StaffMemberDTO[];
  /** The button's words: "Assign" for a case nobody has, "Reassign" otherwise. */
  label?: string;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [loadedStaff, setLoadedStaff] = useState<StaffMemberDTO[]>([]);
  const [assigneeId, setAssigneeId] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const staff = givenStaff ?? loadedStaff;

  useEffect(() => {
    if (givenStaff) return;
    let active = true;
    adminApi.listAssignableStaff().then((result) => {
      if (!active || !result.ok || !result.data) return;
      setLoadedStaff(result.data.staff.filter((member) => member.isActive));
    });
    return () => {
      active = false;
    };
  }, [givenStaff]);

  const assign = async () => {
    if (!assigneeId) return;
    setIsSaving(true);
    const result = await adminApi.assignDispute(caseId, assigneeId);
    setIsSaving(false);
    const assignee = staff.find((member) => member.id === assigneeId);
    setMessage(
      result.ok
        ? { tone: "ok", text: `Case assigned to ${assignee?.name ?? "the selected staff member"}.` }
        : { tone: "error", text: result.error || "Could not assign this case." }
    );
    if (result.ok) onAssigned?.();
  };

  return (
    <div className="space-y-3">
      <Button
        variant="secondary"
        block
        aria-expanded={open}
        aria-controls={`${uid}-form`}
        onClick={() => setOpen((v) => !v)}
        leadingIcon={<UserCog aria-hidden="true" />}
        trailingIcon={<ChevronDown aria-hidden="true" className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} />}
      >
        {label}
      </Button>
      <div id={`${uid}-form`} hidden={!open} className="space-y-3 rounded-ui border border-ink-faint p-4">
        <Field
          label="Assign to"
          hint="Only the assigned mediator can see this case and rule on it. Staff who are the buyer or seller on the order can't be assigned."
        >
          <Select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)} placeholder="Choose a mediator…">
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name} ({ROLE_LABELS[member.role] ?? member.role}
                {member.rulingLimit ? `, up to ${naira(member.rulingLimit)}` : ""})
              </option>
            ))}
          </Select>
        </Field>
        <Button block onClick={() => void assign()} disabled={!assigneeId} loading={isSaving}>
          Assign
        </Button>
      </div>
      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={cn(
            "rounded-ui px-4 py-3 text-sm",
            message.tone === "error" ? "bg-state-error/10 text-state-error-strong" : "bg-trust/10 text-trust-strong"
          )}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

export default CaseAssignmentPanel;
