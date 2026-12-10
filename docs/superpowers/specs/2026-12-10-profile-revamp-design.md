# Profile page revamp

Date: 2026-12-10
Status: approved

## Intent

Make the Profile tab read like a normal account page: identity first, stats
below, account actions quiet. Remove the oversized form and make account
deletion hard to hit by accident.

## Layout

- No "Profile" heading.
- Header row: avatar on the left, display name plus collected count in
  brackets (`Ftefan (1)`), email underneath.
- Pencil button after the name. Tapping it swaps the name for an inline
  `TextInput` and a small "Ulozit" chip; saving calls `PATCH /me` and
  returns to the static name. No separate full-width display-name form.
- Avatar is tappable to change the photo. A small "Odebrat fotku" link
  appears only when a photo exists.
- Stats, export, logout and visit history keep their current order and
  behaviour below the header.
- Account deletion moves to a danger section at the bottom: muted red
  text row, not a full-width primary button.

## Delete confirmation

Small red row opens a modal:

- Title: "Smazat ucet?"
- Body: account and visit history are deleted.
- Actions: neutral "Zrusit", red "Smazat ucet".
- No type-to-confirm. The modal is the guard.

## Constraints

- Keep existing API calls (`patchMe`, `deleteMe`, avatar upload/delete).
- Keep testIDs used by the en/cs tests where behaviour is unchanged;
  add new ones for the inline editor, pencil and confirm modal.
- Both locales get new strings; no em dashes.

## Out of scope

- Backend changes.
- Moving profile into a separate navigation stack.
- Undo after account deletion.
