/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The form for a Space: its name, colour, icon and folder. */

import { ICONS } from "./icons.mjs";
import { $, button, make, mark, paint, tell } from "./parts.mjs";
import { alter, create } from "./spaces.mjs";
import { wheel } from "./wheel.mjs";

const HUES = [150, 25, 300, 85, 350, 200];
const field = (words, id, props) => make("label", {}, `${words} `, make("input", { id, autocomplete: "off", ...props }));

/** Puts the form on the page, out of sight. What comes back opens it for a Space, or for a new one. `done` hears that it closed. */
export function spaceForm(at, done) {
  let form = null;
  const ring = make("div", { className: "wheel", role: "slider", tabIndex: 0, ariaLabel: "Colour", ariaValueMin: "0", ariaValueMax: "359" }), many = make("div", { className: "segments" });
  const cancel = make("button", { type: "button", className: "pill", textContent: "Cancel" });
  const box = make("form", { id: "edit", className: "sky", hidden: true },
    make("div", { id: "sample", className: "hole" }),
    make("h2", { id: "edittitle" }),
    field("Name", "name", { required: true, maxLength: 40 }),
    make("fieldset", {}, make("legend", { textContent: "Colour" }), ring, many),
    make("fieldset", {}, make("legend", { textContent: "Icon" }), make("div", { id: "icons" }), field("Or an emoji", "emoji", { maxLength: 12 })),
    field("Folder for downloads, inside Downloads", "folder", { maxLength: 120, placeholder: "Same as always" }),
    make("div", { className: "ends" }, cancel, make("button", { type: "submit", className: "main", textContent: "Save" })));
  document.body.append(box);
  const show = wheel(ring, many, colour => {
    form.colour = colour;
    paint(colour, box);
  });

  function draw() {
    $("sample").replaceChildren(mark(form.icon));
    for (const node of $("icons").children) {
      node.setAttribute("aria-pressed", node.value == form.icon);
    }
  }
  $("icons").append(...ICONS.map(value => {
    const node = button(`spaces/${value}`, value.replaceAll("-", " "), () => {
      form.icon = form.icon == value ? "" : value;
      $("emoji").value = "";
      draw();
    });
    node.value = value;
    return node;
  }));
  $("emoji").addEventListener("input", () => {
    const [first] = new Intl.Segmenter().segment($("emoji").value.trim());
    form.icon = first && !/^[a-z]/i.test(first.segment) ? first.segment : "";
    draw();
  });
  const close = () => {
    box.hidden = true;
    done();
  };
  cancel.addEventListener("click", close);
  box.addEventListener("keydown", event => {
    if (event.key == "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  box.addEventListener("submit", async event => {
    event.preventDefault();
    const is = { name: $("name").value, icon: form.icon, colour: form.colour, folder: $("folder").value }, { id } = form;
    close();
    await (id ? alter(id, is) : create(at(), is)).catch(tell);
  });

  return (space, spaces) => {
    form = { id: space?.id, icon: space?.icon ?? "", colour: space ? { ...space.colour } : { h: HUES[(spaces.length - 1) % HUES.length], s: 0.6, n: 1 } };
    $("edittitle").textContent = space ? `Edit ${space.name}` : "New Space";
    $("name").value = space?.name ?? "";
    $("folder").value = space?.folder ?? "";
    $("emoji").value = ICONS.includes(form.icon) ? "" : form.icon;
    box.hidden = false;
    paint(form.colour, box);
    show(form.colour);
    draw();
    $("name").focus();
  };
}
