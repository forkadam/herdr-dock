// The panel's confirm for a write (never a modal): what will happen, to which object, in which namespace and cluster,
// then the button that does it and Cancel. `page` is the K8s view: confirm, acting, runConfirm(cx), cancelConfirm(cx),
// run(cx, f), button(...).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { WARN } from "./tables.js";

// -> { verb, why } for the confirm's action.
function wording(c) {
  if (c.action === "restart-deployment") return { verb: "Restart deployment", why: "Every pod of it is replaced, one by one." };
  if (c.owned) return { verb: "Restart pod", why: `Its ${c.ownerKind} starts a replacement.` };
  return { verb: "Delete pod", why: "It has no controller, so it won't come back." };
}

export function confirmBox(page, t) {
  const c = page.confirm;
  const { verb, why } = wording(c);
  return v_flex().id("k8s-confirm").flex_none().px(14).py(10).gap(6).border_b(1).border_color(t.border).bg(t.hover)
    .child(div().flex_none().text_size(12.5).font_semibold().whitespace_normal().text_color(WARN).child(`${verb} ${c.name}?`))
    .child(div().flex_none().text_size(12).whitespace_normal().child(why))
    .child(div().flex_none().text_size(12).whitespace_normal().text_color(t.dim).child(`Namespace ${c.namespace} · cluster ${c.clusterName}`))
    .child(h_flex().flex_none().pt(2).gap(8).items_center()
      .child(page.button(t, "k8s-confirm-yes", page.acting ? "Working…" : verb, (cx) => page.run(cx, (cx) => page.runConfirm(cx)), { primary: true, enabled: !page.acting }))
      .child(page.button(t, "k8s-confirm-no", "Cancel", (cx) => page.cancelConfirm(cx), { enabled: !page.acting })));
}
