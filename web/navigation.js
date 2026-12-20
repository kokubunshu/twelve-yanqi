"use strict";

(() => {
  const views = new Map(
    Array.from(document.querySelectorAll(".workspace > [data-view]"), (view) => [view.dataset.view, view]),
  );
  const navLinks = document.querySelectorAll(".site-nav a, .nav-awards");
  const viewOrder = Array.from(views.values());
  let activeView = views.get(location.pathname);

  function showView(view, resetScroll) {
    if (view === activeView) return;
    for (const dialog of Array.from(activeView?.querySelectorAll("dialog:modal") || []).reverse()) {
      dialog.close();
    }
    document.getElementById("work-details")?.close();
    if (activeView) activeView.hidden = true;
    activeView = view;
    activeView.hidden = false;
    document.title = view.dataset.title;
    for (const link of navLinks) {
      if (link.pathname === view.dataset.view) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (resetScroll) window.scrollTo(0, 0);
    view.querySelector("[data-view-title]")?.focus({ preventScroll: true });
    document.dispatchEvent(new Event("yanqi:viewchange"));
    return view.querySelector("[data-motion-surface]") || view;
  }

  function directionTo(view) {
    return viewOrder.indexOf(view) < viewOrder.indexOf(activeView) ? -1 : 1;
  }

  function entryFrames(direction) {
    return [
      { opacity: .72, transform: "translate(" + (direction * 12) + "px, 3px)" },
      { opacity: 1, transform: "none" },
    ];
  }

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey ||
        event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target.closest("a[href]");
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download") ||
        link.origin !== location.origin || link.search || link.hash) return;
    const view = views.get(link.pathname);
    if (!view) return;
    event.preventDefault();
    const href = link.href;
    const from = location.href;
    if (href === from && view === activeView) {
      yanqiViewTransition.cancel();
      return;
    }

    const direction = directionTo(view);
    yanqiViewTransition.run(direction > 0 ? "stage-forward" : "stage-back", () => {
      // Commit the address and visible view together, never before the snapshot callback.
      if (location.href !== from) return;
      if (href !== from) history.pushState(null, "", href);
      return showView(view, true);
    }, entryFrames(direction));
  });

  window.addEventListener("popstate", () => {
    const view = views.get(location.pathname);
    if (!view) {
      yanqiViewTransition.cancel();
      return;
    }
    // The browser has already moved the address bar. Update the page immediately.
    yanqiViewTransition.run(null, () => showView(view, false), entryFrames(directionTo(view)));
  });
})();
