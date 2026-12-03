# spaces-rightclick-menu

Herdr's spaces sidebar with a better right-click menu, also used for tab pills.

## What changes from Herdr's own

- Right-click a **space**: the menu starts with **New tab** in that space.
- Closing a **tab** or **space** from the menu asks first (Herdr's `confirm` dialog).
- Everything else is the shipped spaces list: colored avatars, worktrees under their repo, machines
  grouped, branch and ahead/behind, click to switch, drag to reorder.

## Parts

| props | What |
|---|---|
| *(none)* | the spaces list (a sidebar block) |
| `{tab: "space" or "tab", target}` | the right-click menu popup |

```json
{ "id": "spaces", "type": "block", "content": { "mod": "spaces-rightclick-menu" } }
```

Other mods open the menu for a tab with
`openOverlay({mod: "spaces-rightclick-menu", kind: "popup", width: 200, props: {tab: "tab", target: {id, space}}})`.
The [project-tags](../project-tags/README.md) tab bar does.

## Files

- `main.js` picks the part.
- `spaces.js` the list (clone of `spaces`).
- `menu.js` the menu (clone of `menu`).
