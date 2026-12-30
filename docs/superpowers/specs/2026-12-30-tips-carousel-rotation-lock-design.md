# Tips carousel and web compass rotation lock design

## Intent

Make onboarding tips easier to read one at a time and make the web MapLibre compass under the zoom buttons act as a rotation lock toggle instead of a heading-up switch.

## Behavior

- **Tips carousel (web and mobile):** show one tip per view with previous and next arrow buttons and a numbered counter such as `1/5`. Previous is disabled on the first tip and next is disabled on the last tip. The do-not-show checkbox and close button stay visible. Copy is localized in Czech and English.
- **Web compass rotation lock:** the top-right MapLibre compass toggles rotation lock. Default is unlocked. First tap snaps north-up, disables manual rotate/twist gestures, pauses live heading-up rotation, and marks the compass locked. Second tap unlocks rotation; if heading-up rotation was active before locking, it resumes. The bottom-right heading-up control pauses while locked and stays synchronized. Mobile has no grouped compass control and keeps its existing rotate button unchanged.

## Non-goals

- No looping carousel, swipe gestures, or new tip content.
- No mobile rotation-lock UI addition in this change.
- No changes to the preferences API.

## Verification

- Web and mobile carousel tests cover single-tip rendering, counter text, and disabled boundary arrows.
- Web compass tests cover lock/unlock capture behavior, north snap, gesture locking, heading-up pause and resume, and synced button state.
- Full client tests, lint, typecheck, knip, Android release build, and deploy health check.
