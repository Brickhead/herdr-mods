// Project tags: group agents by project (a terminal label, else the repo) and show it everywhere.
// One mod, several parts; the layout or the opener picks one with props.part:
//   (none)     agents list grouped by project (sidebar block); { sortMenu } is its sort popup
//   "tabs"     tab bar: pills with project chips, panel buttons, window buttons
//   "pane"     pane header with a project chip (the tab block's pane.header)
//   "picker"   project picker popup { terminal }
//   "menu"     agent right-click menu popup { terminal }
// The agents part computes every agent's project (shared "projects.of"); the chips read it.

import { View } from "gpui-kit";
import { props } from "herdr";
import Agents from "./agents.js";
import Tabs from "./tabs.js";
import Pane from "./pane.js";
import Picker from "./picker.js";
import Menu from "./menu.js";

const PARTS = { tabs: Tabs, pane: Pane, picker: Picker, menu: Menu };

export default class ProjectTags extends View {
  init(p, cx) {
    const pr = props() ?? p ?? {};
    this.part = new (PARTS[pr.part] ?? Agents)();
    this.part.init?.(pr, cx);
  }

  render(cx) { return this.part.render(cx); }

  async close(cx) { await this.part?.close?.(cx); }
}
