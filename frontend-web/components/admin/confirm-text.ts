/**
 * Splits "Suspend Ada? They're signed out at once." into the question (the
 * ConfirmDialog title) and what happens (its description), so the wording
 * written for the old browser prompt carries over unchanged.
 */
export function splitQuestion(text: string): { title: string; description?: string } {
  const end = text.indexOf("? ");
  if (end === -1) return { title: text };
  return { title: text.slice(0, end + 1), description: text.slice(end + 2) };
}
