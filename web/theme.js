"use strict";

(() => {
  const STORAGE_KEY = "yanqi_theme";
  const DEFAULT_THEME = "wakaba";
  const THEME_COLORS = {
    wakaba: "#f7f9f4",
    sakura: "#fdf7f8",
    sora: "#f4f9fc",
    yuki: "#f5f7fa",
    hoshizora: "#121722",
  };

  function normalizeTheme(value) {
    if (typeof value === "string" && Object.prototype.hasOwnProperty.call(THEME_COLORS, value)) {
      return value;
    }
    return DEFAULT_THEME;
  }

  function readStoredTheme() {
    try {
      return normalizeTheme(localStorage.getItem(STORAGE_KEY));
    } catch {
      return DEFAULT_THEME;
    }
  }

  function saveTheme(theme) {
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors in restricted contexts.
    }
  }

  function updateThemeColorMeta(theme) {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", THEME_COLORS[theme]);
    }
  }

  function syncThemeChips(theme) {
    const chips = document.querySelectorAll("[data-theme-value]");
    for (const chip of chips) {
      const isSelected = chip.getAttribute("data-theme-value") === theme;
      chip.setAttribute("aria-pressed", isSelected ? "true" : "false");
    }
  }

  function applyTheme(candidate, options = {}) {
    const theme = normalizeTheme(candidate);
    document.documentElement.dataset.theme = theme;
    updateThemeColorMeta(theme);
    if (options.persist) {
      saveTheme(theme);
    }
    if (options.syncUI) {
      syncThemeChips(theme);
    }
    if (options.emit) {
      document.dispatchEvent(new CustomEvent("yanqi:themechange", { detail: { theme } }));
    }
    return theme;
  }

  // Apply immediately before first paint to prevent FOUC.
  applyTheme(readStoredTheme());

  function bindThemeSwitcher() {
    const activeTheme = normalizeTheme(document.documentElement.dataset.theme);
    updateThemeColorMeta(activeTheme);
    syncThemeChips(activeTheme);

    const chips = document.querySelectorAll("[data-theme-value]");
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    for (const chip of chips) {
      chip.addEventListener("click", () => {
        const nextTheme = normalizeTheme(chip.getAttribute("data-theme-value"));
        const currentTheme = normalizeTheme(document.documentElement.dataset.theme);
        if (nextTheme === currentTheme) return;

        const commit = () => applyTheme(nextTheme, { persist: true, syncUI: true, emit: true });
        const canTransition =
          typeof document.startViewTransition === "function" && !reduceMotion.matches;
        if (!canTransition) {
          commit();
          return;
        }

        const rect = chip.getBoundingClientRect();
        const x = rect.width > 0 ? rect.left + rect.width / 2 : window.innerWidth / 2;
        const y = rect.height > 0 ? rect.top + rect.height / 2 : window.innerHeight / 2;
        const radius = Math.hypot(
          Math.max(x, window.innerWidth - x),
          Math.max(y, window.innerHeight - y)
        );
        const transition = document.startViewTransition(commit);
        transition.ready
          .then(() => {
            try {
              document.documentElement.animate(
                {
                  clipPath: [
                    `circle(0px at ${x}px ${y}px)`,
                    `circle(${radius}px at ${x}px ${y}px)`,
                  ],
                },
                {
                  duration: 480,
                  easing: "cubic-bezier(.22, 1, .36, 1)",
                  pseudoElement: "::view-transition-new(root)",
                }
              );
            } catch {
              // Gracefully ignore if browser rejects pseudoElement animation.
            }
          })
          .catch(() => {});
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindThemeSwitcher, { once: true });
  } else {
    bindThemeSwitcher();
  }
})();
