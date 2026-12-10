"use strict";

(() => {
  const views = new Map(
    Array.from(document.querySelectorAll(".workspace > [data-view]"), (view) => [view.dataset.view, view]),
  );
  const navLinks = document.querySelectorAll(".site-nav a");
  const viewOrder = Array.from(views.values());
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let activeView = views.get(location.pathname);
  let viewMotion;
  let activeTransition;
  let transitionToken = 0;

  reducedMotion.addEventListener("change", () => {
    viewMotion?.cancel();
    activeTransition?.skipTransition?.();
  });

  function commitView(view, resetScroll) {
    for (const dialog of Array.from(activeView?.querySelectorAll("dialog:modal") || []).reverse()) {
      dialog.close();
    }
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
  }

  function animateFallback(view, direction) {
    const surface = view.querySelector("[data-motion-surface]") || view;
    viewMotion = surface.animate(
      [
        { opacity: 0.72, transform: `translate(${direction * 14}px, 3px)` },
        { opacity: 1, transform: "none" },
      ],
      { duration: 240, easing: "cubic-bezier(.22, 1, .36, 1)" },
    );
  }

  function showView(view, resetScroll) {
    if (view === activeView) return;
    const direction = viewOrder.indexOf(view) < viewOrder.indexOf(activeView) ? -1 : 1;
    viewMotion?.cancel();

    if (!reducedMotion.matches && typeof document.startViewTransition === "function") {
      const token = ++transitionToken;
      activeTransition?.skipTransition?.();
      document.documentElement.dataset.navDir = direction > 0 ? "forward" : "back";
      try {
        const transition = document.startViewTransition(() => {
          commitView(view, resetScroll);
        });
        activeTransition = transition;
        transition.finished.catch(() => {}).finally(() => {
          if (token === transitionToken) {
            delete document.documentElement.dataset.navDir;
            activeTransition = undefined;
          }
        });
        return;
      } catch {
        delete document.documentElement.dataset.navDir;
        activeTransition = undefined;
      }
    }

    commitView(view, resetScroll);
    if (!reducedMotion.matches) {
      animateFallback(view, direction);
    }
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
    if (link.href !== location.href) history.pushState(null, "", link.href);
    showView(view, true);
  });

  window.addEventListener("popstate", () => {
    const view = views.get(location.pathname);
    if (view) showView(view, false);
  });
})();
