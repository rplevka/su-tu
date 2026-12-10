import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = fs.readFileSync(path.join(here, "../src/App.tsx"), "utf8");
const cs = fs.readFileSync(
  path.join(here, "../../../packages/shared/src/i18n/cs.ts"),
  "utf8",
);
const en = fs.readFileSync(
  path.join(here, "../../../packages/shared/src/i18n/en.ts"),
  "utf8",
);

describe("profile header revamp", () => {
  it("has no title and edits the name inline", () => {
    assert.ok(!app.includes("styles.profileTitle"), "old Profile title removed");
    assert.ok(app.includes("profile-name-edit"), "pencil testID");
    assert.ok(app.includes("profile-inline-name"), "inline input testID");
    assert.ok(app.includes("edit-save"), "save chip testID");
    assert.ok(
      !app.includes('testID="edit-displayname"'),
      "old standalone name form removed",
    );
  });

  it("shows the collected count in brackets behind the name", () => {
    assert.ok(app.includes("profile-name-count"), "count testID");
    assert.ok(app.includes("stats.collected"), "uses collected total");
  });

  it("ships the new copy in both locales", () => {
    for (const key of [
      "profile.editName",
      "profile.saveName",
      "profile.removePhotoShort",
    ]) {
      assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
      assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
    }
  });

  it("makes delete a quiet danger action with a modal", () => {
    assert.ok(app.includes("profile-danger-zone"), "danger zone testID");
    assert.ok(app.includes("delete-confirm-modal"), "modal testID");
    assert.ok(app.includes("styles.dangerLink"), "quiet red link style");
  });

  it("ships delete modal copy in both locales", () => {
    for (const key of ["profile.deleteModalTitle", "profile.deleteModalBody"]) {
      assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
      assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
    }
  });

  it("resets inline editing on logout and delete", () => {
    const resets = app.split("setEditNameMode(false)").length - 1;
    assert.ok(resets >= 3, `expected 3 edit-mode resets, got ${resets}`);
  });

  it("shows identity before stats and gates delete to logged-in profiles", () => {
    assert.ok(app.includes("{profile || profileLoading || profileError ? ("), "identity card is outside stats branch");
    assert.ok(app.includes('{profile ? ('), "danger zone requires a profile");
    assert.ok(app.includes("{stats ? ("), "count is guarded by stats");
    assert.ok(app.includes("disabled={editBusy || !editName.trim()}"), "empty name cannot save");
    assert.ok(app.includes("edit-cancel"), "edit mode has a cancel exit");
  });

  it("cannot dismiss the delete modal while the request runs", () => {
    assert.ok(app.includes("if (!deleteBusy) handleCancelDelete();"), "back is gated by deleteBusy");
  });
});
