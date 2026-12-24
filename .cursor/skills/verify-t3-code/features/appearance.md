# Appearance

## Sub-features

Adjust interface contrast with the keyboard and retain it across reloads.

## How to get to it (user POV)

Open Settings → Appearance, or visit `/settings/appearance` on the paired origin.

## Driving it with the Browser panel

For each entry, record the initial Contrast slider value and percentage. Focus it, press End with preview_act and require 200%. Reload the route and require both the input and readout to retain 200%. Restore 100% with Home then ten ArrowRight presses and verify it after reload.

## Gotchas

Start at the default 100%. If the snapshot truncates the settings pane, use preview_evaluate with `document.querySelector('input[aria-label="Contrast"]').focus()` and read its value. Change it only with keys. Glass opacity is a different slider.

If the draft behind Settings fills the snapshot, focus the Appearance button with `Array.from(document.querySelectorAll("button")).find(b => b.innerText === "Appearance").focus()` and press Enter. After each reload wait for the Contrast control to return before capturing evidence.
