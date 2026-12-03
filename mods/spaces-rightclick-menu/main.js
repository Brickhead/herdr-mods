// Spaces sidebar with its right-click menu (adds "New tab"; closing a tab or space asks first).
// One mod, two roles, picked from props:
//   (none)            the spaces list (the layout's block)
//   { tab, target }   the right-click menu popup, for a space or a tab (the tab bar opens it too)

import { View, div } from "gpui-kit";
import { props } from "herdr";
import Spaces from "./spaces.js";
import Menu from "./menu.js";

export default class SpacesRightClickMenu extends View {
  init(p, cx) {
    const pr = props() ?? p ?? {};
    this.role = pr.target ? new Menu() : new Spaces();
    this.role.init?.(pr, cx);
  }

  render(cx) { return this.role.render(cx); }

  async close(cx) { await this.role?.close?.(cx); }
}
