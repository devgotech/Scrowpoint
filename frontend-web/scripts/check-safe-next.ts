/**
 * Check for the verify page's `?next=` handling (lib/safeNext.ts).
 * Not shipped. Run from frontend-web:
 *   npm run -s check:next
 */
import assert from "node:assert/strict";

// Node's type stripping needs the ".ts" extension, which the app's tsconfig
// doesn't allow in static imports; a dynamic import keeps both happy and typed.
const safeNextPath_ = "../lib/safeNext.ts";
const { safeNextPath, afterVerifyPath, isStaffOnlyPath } = (await import(safeNextPath_)) as typeof import("../lib/safeNext");

const member = { isStaff: false };
const staff = { isStaff: true };

// Same-site paths pass through, query and hash kept.
assert.equal(safeNextPath("/gadget/12", member), "/gadget/12");
assert.equal(safeNextPath("/wallet?tab=payouts#top", member), "/wallet?tab=payouts#top");
assert.equal(safeNextPath("/seller/post-gadget", member), "/seller/post-gadget");

// Anything that could leave the site, or isn't a path, is refused.
for (const raw of [
  "//evil.com",
  "///evil.com",
  "https://evil.com",
  "http://evil.com/gadget/12",
  "/\\evil.com",
  "\\\\evil.com",
  "/%5Cevil.com",
  "/%2F%2Fevil.com",
  "%2F%2Fevil.com",
  "%252F%252Fevil.com",
  "/.//evil.com",
  "/..//evil.com",
  "/%2e//evil.com",
  "/%2E%2E//evil.com",
  "/a/..//evil.com",
  "/./%5Cevil.com",
  "/./%2F%2Fevil.com",
  "/..\\/evil.com",
  "javascript:alert(1)",
  " /gadget/12",
  "/gadget/12\n",
  "/\tevil.com",
  "gadget/12",
  "",
  null,
  undefined,
]) {
  assert.equal(safeNextPath(raw, member), null, `should refuse ${JSON.stringify(raw)}`);
}

// Only the path is checked for spaces and decoding: a search keeps its query.
assert.equal(safeNextPath("/marketplace?q=iphone%2013", member), "/marketplace?q=iphone%2013");
assert.equal(safeNextPath("/marketplace?q=50%", member), "/marketplace?q=50%");

// Staff-only paths (the same ones pathAfterSignIn guards) need a staff role.
for (const raw of ["/admin", "/admin/disputes", "/dashboard", "/disputes/7", "/ADMIN", "/%61dmin"]) {
  assert.equal(safeNextPath(raw, member), null, `non-staff should not get ${raw}`);
}
assert.equal(safeNextPath("/admin/disputes", staff), "/admin/disputes");
assert.equal(safeNextPath("/administrator-tips", member), "/administrator-tips");
assert.equal(isStaffOnlyPath("/admin"), true);
assert.equal(isStaffOnlyPath("/marketplace"), false);

// Pointing back at the verify page would only loop.
assert.equal(safeNextPath("/verify-identity", member), null);
assert.equal(safeNextPath("/verify-identity?next=/wallet", member), null);

// Where people go after their ID is verified.
assert.equal(afterVerifyPath("seller", null), "/seller/post-gadget");
assert.equal(afterVerifyPath("buyer", null), "/marketplace");
assert.equal(afterVerifyPath("admin", null), "/marketplace");
assert.equal(afterVerifyPath("buyer", "/wallet"), "/wallet");
assert.equal(afterVerifyPath("seller", "/gadget/12"), "/gadget/12");

console.log("ok");
