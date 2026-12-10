"use strict";

const yanqiViewTransition = (() => {
  const root = document.documentElement;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let current;
  let fallback;

  function cancel() {
    const previous = current;
    current = undefined;
    delete root.dataset.yanqiTransition;
    previous?.transition?.skipTransition();
    fallback?.cancel();
    fallback = undefined;
  }

  // Skipping a native transition doesn't skip its deferred update callback.
  // Only the latest request is allowed to change the page.
  function run(kind, update, keyframes) {
    cancel();
    if (kind && !reducedMotion.matches && typeof document.startViewTransition === "function") {
      const request = {};
      current = request;
      root.dataset.yanqiTransition = kind;
      try {
        request.transition = document.startViewTransition(() => {
          if (current === request) update();
        });
        const cleanup = () => {
          if (current !== request) return;
          current = undefined;
          delete root.dataset.yanqiTransition;
        };
        request.transition.finished.then(cleanup, cleanup);
        return;
      } catch {
        cancel();
      }
    }

    const surface = update();
    if (surface && keyframes && !reducedMotion.matches && typeof surface.animate === "function") {
      fallback = surface.animate(keyframes, { duration: 220, easing: "cubic-bezier(.23, 1, .32, 1)" });
    }
  }

  reducedMotion.addEventListener("change", () => {
    fallback?.cancel();
    if (reducedMotion.matches) current?.transition?.skipTransition();
  });

  return { cancel, run };
})();
