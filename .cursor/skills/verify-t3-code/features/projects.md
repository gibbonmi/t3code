# Projects

## Sub-features

Add a local project from a draft and retain its unsent prompt.

## How to get to it (user POV)

Start a new thread and open the project picker in the draft.

## Driving it with the Browser panel

Create a fixture with `mkdir "$run/state/verify-folder" && touch "$run/state/verify-folder/README.md"`. Type “Plan the next project” in the composer. Open the draft project picker, choose Add project → Local folder, type the absolute fixture path in the combobox and press Enter. Require verify-folder in the picker, the original prompt still unsent and no duplicate draft in the previous project. Reload and check the new project remains available.

## Gotchas

The picker can lack an accessible name. Identify it by `[data-draft-project-trigger]` and the current project name. The folder must exist on the server. Do not send the draft or choose a real repository.
