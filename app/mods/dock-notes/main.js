// src/mods/dock-notes/main.js
import { View, div } from "gpui-kit";
import { v_flex, Editor, EditorState } from "gpui-base";
import { checking, setShared, theme } from "herdr";
var Notes = class extends View {
  init() {
    this.state = EditorState.new({ language: "markdown", value: "", soft_wrap: true, line_numbers: false, folding: false });
    if (checking()) return;
    this.state.on("change", () => setShared("dock.notes.probe", this.state.value()));
  }
  render() {
    const t = theme();
    return v_flex().id("dock-notes").size_full().min_h(0).p(24).gap(8).bg(t.background).text_color(t.foreground).child(div().flex_none().text_size(13).text_color(t.dim).child("Probe: type here")).child(Editor.new(this.state).flex_1().min_h(0).rounded(8).border_1().border_color(t.border).text_size(13));
  }
};
export {
  Notes as default
};
