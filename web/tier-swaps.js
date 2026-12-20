"use strict";

// Pointer capture keeps the drag active outside the original button.
function bindTierSwaps(cards, handles, swap) {
  let selected = null;
  function select(index) {
    if (!handles[index].isConnected) return;
    if (selected !== null && selected !== index) {
      swap(selected, index);
      return;
    }
    selected = selected === index ? null : index;
    handles.forEach((h, i) => h.setAttribute("aria-pressed", String(i === selected)));
  }
  handles.forEach((handle, i) => {
    const card = cards[i];
    card.dataset.swapTarget = "";
    handle.setAttribute("aria-pressed", "false");
    handle.addEventListener("click", () => select(i));
    handle.ondragstart = () => false;
    handle.onpointerdown = e => {
      if (e.button !== 0 || !e.isPrimary) return;
      handle.setPointerCapture(e.pointerId);
      let moved = false, target;
      const locate = ev => document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-swap-target]");
      handle.onpointermove = ev => {
        const x = ev.clientX - e.clientX, y = ev.clientY - e.clientY;
        if (!moved && Math.hypot(x, y) < 6) return;
        moved = true;
        handle.classList.add("is-moving");
        handle.style.transform = "translate(" + x + "px," + y + "px)";
        target?.classList.remove("is-target");
        target = locate(ev);
        if (cards.includes(target) && target !== card) target.classList.add("is-target");
      };
      handle.onlostpointercapture = () => {
        handle.onpointermove = null;
        handle.classList.remove("is-moving");
        handle.style.transform = "";
        target?.classList.remove("is-target");
      };
      handle.onpointerup = ev => {
        if (!moved) return;
        const to = cards.indexOf(locate(ev));
        // Ignore the click synthesized after this drag only.
        const suppress = event => event.stopImmediatePropagation();
        handle.addEventListener("click", suppress, {capture:true, once:true});
        setTimeout(() => handle.removeEventListener("click", suppress, true), 0);
        if (to >= 0 && to !== i) { selected = i; select(to); }
      };
    };
  });
}
