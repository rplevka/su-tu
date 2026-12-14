import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8");

const app = read("../src/App.tsx");
const api = read("../src/lib/api.ts");
const cs = read("../../../packages/shared/src/i18n/cs.ts");
const en = read("../../../packages/shared/src/i18n/en.ts");

describe("profile avatar regressions", () => {
  it("uploads a cropped 512px JPEG through PUT /me/avatar", () => {
    assert.ok(api.includes('apiFetch("/me/avatar"'), "missing upload endpoint");
    assert.ok(api.includes('method: "PUT"'), "upload must use PUT");
    assert.ok(api.includes("image_base64"), "upload must send image_base64");
    assert.ok(api.includes("mime"), "upload must send mime");

    assert.ok(app.includes("launchImageLibraryAsync"), "missing image picker");
    assert.ok(app.includes("aspect: [1, 1]"), "avatar must crop square");
    assert.ok(app.includes("resize: { width: 512 }"), "avatar must downscale to 512px");
    assert.ok(app.includes("compress: 0.8"), "avatar must compress before upload");
    assert.ok(
      app.includes('uploadAvatar(resized.base64, "image/jpeg")'),
      "avatar must upload resized JPEG bytes",
    );
    assert.ok(app.includes("setProfile(await fetchMe())"), "upload must refresh /me");
  });

  it("removes the avatar and falls back to initials", () => {
    assert.ok(api.includes('apiFetch("/me/avatar", { method: "DELETE" })'), "missing delete");
    assert.ok(app.includes("deleteAvatar()"), "remove must call DELETE /me/avatar");
    assert.ok(app.includes('testID="avatar-remove"'), "missing remove control");
    assert.ok(app.includes('testID="profile-avatar-fallback"'), "missing initials fallback");
    assert.ok(
      app.includes('.trim().charAt(0).toUpperCase() || "?"'),
      "fallback must render the display-name initial",
    );
  });

  it("builds the public cache-busted avatar URL", () => {
    assert.ok(api.includes("`${getApiBase()}/users/${profile.id}/avatar?v=${version}`"));
    assert.ok(api.includes("if (!profile?.avatar_updated_at) return null;"));
  });

  it("keeps upload and remove failures localized", () => {
    assert.ok(app.includes('t("profile.avatarFailed")'), "missing upload error copy");
    for (const key of ["profile.avatarFailed", "profile.changePhoto", "profile.removePhotoShort"]) {
      assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
      assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
    }
  });

  it("updates the display name inline and resets edit mode on success", () => {
    assert.ok(app.includes("patchMe(next)"), "missing PATCH /me call");
    assert.ok(app.includes("const next = editName.trim();"), "name must be trimmed");
    assert.ok(app.includes("setEditNameMode(false)"), "save must leave edit mode");
    assert.ok(
      app.includes("disabled={editBusy || !editName.trim()}"),
      "empty name must not save",
    );
    assert.ok(app.includes('testID="profile-name-edit"'), "missing name pencil");
    assert.ok(app.includes('testID="edit-cancel"'), "missing edit cancel");
  });
});
