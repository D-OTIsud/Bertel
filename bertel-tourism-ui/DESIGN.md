# Bertel interface conventions

Bertel is a French-language tourism CRM and information system. Its core workflows are finding tourism records in Explorer, acting on them in the editor and CRM, and preparing lists for sharing.

## Controls and status

Use the shared primary treatment for the current workflow’s main action and the existing secondary treatment for supporting actions. Dashboard metrics use a compact summary with the lead metric first. In CRM, present the current view and its controls before the summary figures. Use text or a named icon to communicate state alongside color.

Pair themed backgrounds with a measured foreground. Normal text needs 4.5:1 contrast. A field boundary or focus cue that identifies the control needs 3:1 against its adjacent surface. Keep light dividing lines for grouping. Use the field-border token for boundaries and the shared ring for keyboard focus. Tailwind token colors support opacity modifiers. Check contrast after the final color is composited.

## Structure and reflow

Use one main landmark and a single visible page title. Give each control its own keyboard target and keep focus reachable and visible throughout the workflow. When a drawer closes, return focus to the control that opened it. Routed pages fit the workspace at 320 CSS pixels. A data table can use its own named, keyboard-scrollable region when its columns need more room.

## Typography, motion, and photos

Use Sora for headings and the existing body face for comparable values, with tabular figures where alignment helps. Use brief motion that explains a state change. Prefer transforms for independent chart fills and honor reduced-motion preferences.

Display the smallest photo variant suited to the surface. Keep the image box stable, defer offscreen photos, and preserve the canonical JPEG URL for sharing and export.
