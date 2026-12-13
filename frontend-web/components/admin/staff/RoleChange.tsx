"use client";

import { useState } from "react";
import { adminApi, type InvitableStaffRole, type StaffMemberDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";

const ROLE_OPTIONS: { value: InvitableStaffRole; label: string }[] = [
  { value: "mediator", label: "Mediator" },
  { value: "senior_mediator", label: "Senior mediator" },
  { value: "support", label: "Support agent" },
];

/** What the change does to their open cases, in words. */
function effect(from: string, to: InvitableStaffRole): string {
  if (to === "support") return "All their open cases go back to the queue.";
  if (to === "mediator" && from === "senior_mediator") return "Cases that need a senior go back to the queue.";
  if (to === "senior_mediator") return "Nothing changes for their cases.";
  return "Nothing changes for their cases.";
}

/**
 * "Change role" for a mediator, senior mediator or support agent. Never shown
 * for admins or for yourself (the server refuses both too).
 */
export function RoleChange({ member, onSaved }: { member: StaffMemberDTO; onSaved: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<InvitableStaffRole | "">("");

  const options = ROLE_OPTIONS.filter((option) => option.value !== member.role);

  const save = async () => {
    if (!role) throw new Error("Choose a role first.");
    const result = await adminApi.setStaffRole(member.id, role);
    if (!result.ok || !result.data) throw new Error(result.error || "Could not change the role.");
    const n = result.data.casesReturned;
    onSaved(`Role changed. ${n} ${n === 1 ? "case" : "cases"} went back to the queue.`);
  };

  return (
    <>
      <Button
        variant="link"
        className="min-h-11"
        onClick={() => {
          setRole("");
          setOpen(true);
        }}
        aria-label={`Change ${member.name}'s role`}
      >
        Change role
      </Button>
      {open && (
        <ConfirmDialog
          open
          onOpenChange={setOpen}
          title={`Change ${member.name}'s role?`}
          description={
            <>
              {role ? effect(member.role, role) : "Choose their new role."} They get an email, and the change applies on their next
              action.
              {role && member.role === "mediator" ? " Their ruling limit is removed." : ""}
              {role === "mediator" ? " They get the default ruling limit (₦500,000), which you can change here afterwards." : ""}
            </>
          }
          confirmLabel="Change role"
          onConfirm={save}
        >
          <Field label="New role">
            <Select value={role} onChange={(event) => setRole(event.target.value as InvitableStaffRole | "")} placeholder="Choose a role…">
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        </ConfirmDialog>
      )}
    </>
  );
}
