"use client";

import { useCallback, useEffect, useState } from "react";
import { adminApi, type SellerStrikeDTO, type SellerStrikesDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ListNotice } from "@/components/admin/list/parts";
import { formatWhen, pillClass, shortId } from "@/components/admin/list/format";
import { useAuth } from "@/components/providers/AuthContext";

const NOTE_MIN = 5;
const NOTE_MAX = 300;

export const STRIKE_REASONS: Record<string, string> = {
  sold_elsewhere: "Sold elsewhere",
  damaged_or_faulty: "Damaged or faulty",
  cant_ship: "Couldn't ship",
  other: "Other",
  ship_deadline_missed: "Missed the ship-by deadline",
};

/**
 * A seller's strikes (paid orders they cancelled before sending, or didn't
 * send by the ship-by deadline): the list
 * with order, reason, date and who removed it and why, and a Remove button
 * with a note for admins and senior mediators. The server enforces who can.
 */
export function UserStrikes({ userId }: { userId: string }) {
  const { isAdmin, isSeniorMediator } = useAuth();
  const canRemove = isAdmin || isSeniorMediator;
  const [data, setData] = useState<SellerStrikesDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<SellerStrikeDTO | null>(null);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await adminApi.userStrikes(userId);
    if (!res.ok || !res.data) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setData(res.data);
  }, [userId]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const remove = async () => {
    if (!target) return;
    const words = note.trim().replace(/\s+/g, " ");
    if (words.length < NOTE_MIN || words.length > NOTE_MAX) throw new Error(`Add a note of ${NOTE_MIN} to ${NOTE_MAX} characters.`);
    const res = await adminApi.removeStrike(userId, target.id, words);
    if (!res.ok || !res.data) throw new Error(res.error || "The strike wasn't removed. Try again.");
    const unpaused = Boolean(data?.listingsPausedAt) && !res.data.listingsPausedAt;
    setData(res.data);
    setNote("");
    setNotice(unpaused ? "Strike removed. Their listings are live again, and they've been emailed." : "Strike removed, and they've been emailed.");
  };

  return (
    <div className="space-y-3 border-t border-ink-faint pt-4">
      <h3 className="font-primary text-base font-semibold text-ink">Strikes</h3>
      {failed && !data ? (
        <ListNotice tone="error">We couldn&apos;t load their strikes.</ListNotice>
      ) : !data ? (
        <Skeleton className="h-12 w-full" />
      ) : (
        <>
          <p className="text-sm text-ink/80">
            {data.activeStrikes} of {data.strikesToPause} strikes in the last {data.windowDays} days.
            {data.listingsPausedAt ? (
              <>
                {" "}
                <span className={pillClass("bad")}>Listings paused {formatWhen(data.listingsPausedAt)}</span>
              </>
            ) : null}
          </p>
          {data.listingsPausedAt && (
            <p className="text-sm text-ink/65">
              Paused listings are hidden and can&apos;t be bought or published. They stay paused until a strike is removed here.
            </p>
          )}
          {data.strikes.length === 0 ? (
            <p className="text-sm text-ink/65">No strikes.</p>
          ) : (
            <ul className="space-y-2">
              {data.strikes.map((s) => (
                <li key={s.id} className="space-y-1 rounded-ui border border-ink-faint p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-ink">{STRIKE_REASONS[s.reason] ?? s.reason}</p>
                    {s.removedAt ? <span className={pillClass("muted")}>Removed</span> : <span className={pillClass("warn")}>Not removed</span>}
                  </div>
                  <p className="text-ink/65">
                    Order <span className="font-mono">{shortId(s.orderId)}</span> · {formatWhen(s.createdAt)}
                  </p>
                  {s.removedAt && (
                    <p className="text-ink/80">
                      Removed {formatWhen(s.removedAt)}
                      {s.removedByName ? ` by ${s.removedByName}` : ""}
                      {s.removalNote ? `: ${s.removalNote}` : ""}
                    </p>
                  )}
                  {!s.removedAt && canRemove && (
                    <Button variant="secondary" size="sm" onClick={() => setTarget(s)}>
                      Remove
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {notice && <ListNotice tone="ok" onDismiss={() => setNotice(null)}>{notice}</ListNotice>}
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(next) => {
          if (!next) {
            setTarget(null);
            setNote("");
          }
        }}
        title="Remove this strike?"
        description="The seller is emailed. If this brings them under the limit, their listings are live again. Your note is saved with the strike and recorded in the staff audit log."
        confirmLabel="Remove strike"
        onConfirm={remove}
      >
        <Field label="Why is it being removed?" hint={`${NOTE_MIN} to ${NOTE_MAX} characters`}>
          <Textarea rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </ConfirmDialog>
    </div>
  );
}
