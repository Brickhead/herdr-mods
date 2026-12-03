// Right-click menu for a row in the Files panel (my-files). props: { path } — an absolute local path.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, exec, theme, window } from "herdr";

export default class FilesMenu extends View {
  reveal() {
    const { path, overlay } = props() ?? {};
    closeOverlay(overlay);
    if (!path) return;
    const os = window()?.platform;
    // Explorer always exits 1, so there is nothing to check.
    if (os === "windows") exec("explorer.exe", ["/select,", path]).catch(() => {});
    else if (os === "macos") exec("open", ["-R", path]).catch(() => {});
    else exec("xdg-open", [path.replace(/\/[^/]*$/, "") || "/"]).catch(() => {});
  }

  render() {
    const t = theme(), os = window()?.platform;
    const label = os === "windows" ? "Show in Explorer" : os === "macos" ? "Show in Finder" : "Show in file manager";
    return v_flex().w_full().p(5).bg(t.popover).text_size(12.8).text_color(t.foreground)
      .child(h_flex().id("reveal").h(31).px(8).rounded(7).items_center().cursor_pointer().hover(s => s.bg(t.hover))
        .on_click(() => this.reveal())
        .child(div().child(label)));
  }
}
