"use strict";

/* 提名页二级视图：提名表 / 实时提名池。
   桌面端在侧栏「提名」下面的二级项切换；移动端点鱼骨导航的「提名」会冒出小弹窗来选。 */
(() => {
  const section = document.querySelector(".nomination");
  if (!section) return;

  const buttons = [...document.querySelectorAll("[data-subtab]")];
  const list = section.querySelector("#pool-list");
  const total = section.querySelector("#pool-total");
  const empty = section.querySelector("#pool-empty");
  const error = section.querySelector("#pool-error");
  const popover = document.querySelector("#subtab-popover");
  const navLink = document.querySelector('.site-nav a[href="/nomination"]');
  const sidebar = document.querySelector(".app-sidebar");
  const mobile = window.matchMedia("(max-width: 860px)");
  const sourceNames = { bangumi: "Bangumi", vndb: "VNDB" };
  const seenKeys = new Set();
  let initialized = false;
  let timer = 0;
  let poolRequest;

  function render(pool, animate) {
    list.replaceChildren();
    total.textContent = String(pool.works_count);
    empty.hidden = pool.works.length > 0;
    const cards = [];
    for (const work of pool.works) {
      const key = work.source + ":" + work.source_id;
      const isNew = initialized && !seenKeys.has(key);
      seenKeys.add(key);

      const item = document.createElement("li");
      item.className = "pool-card has-work-details";
      if (isNew) {
        item.classList.add("is-new");
        item.addEventListener("animationend", () => item.classList.remove("is-new"), { once: true });
      }

      const cover = document.createElement("div");
      cover.className = "pool-cover";
      cover.setAttribute("aria-hidden", "true");
      if (work.cover_url) {
        const image = catalogCoverImage(work);
        if (image) cover.append(image);
      }

      const text = document.createElement("div");
      const title = document.createElement("p");
      title.className = "pool-title";
      title.append(workDetailsTrigger(work));
      const source = document.createElement("p");
      source.className = "pool-source";
      source.textContent = (sourceNames[work.source] || work.source) + " · " + work.source_id;
      text.append(title, source);

      item.append(cover, text);
      list.append(item);
      cards.push(item);
    }
    initialized = true;
    if (animate) {
      list.classList.add("is-stagger");
      cards.forEach((card, index) => {
        card.style.animationDelay = (Math.min(index, 9) * 45) + "ms";
      });
      setTimeout(() => list.classList.remove("is-stagger"), 1200);
    }
  }

  async function loadPool(animate) {
    if (poolRequest) return;
    const request = new AbortController();
    poolRequest = request;
    try {
      const response = await fetch("/api/nomination/pool", { cache: "no-store", signal: request.signal });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      if (request.signal.aborted) return;
      error.hidden = true;
      render(data, animate);
    } catch {
      if (!request.signal.aborted) error.hidden = false;
    } finally {
      if (poolRequest === request) poolRequest = undefined;
    }
  }

  function stopPolling() {
    clearInterval(timer);
    timer = 0;
    poolRequest?.abort();
    poolRequest = undefined;
  }

  function syncPolling() {
    const view = section.closest("[data-view]");
    if (view.hidden || section.dataset.subtab !== "pool" || document.hidden) {
      stopPolling();
    } else if (!timer) {
      loadPool(true);
      timer = setInterval(() => loadPool(false), 20000);
    }
  }

  let swapTimer = 0;
  let subtabTransition;

  function applySubtab(name) {
    section.dataset.subtab = name;
    for (const button of buttons) {
      button.setAttribute("aria-current", String(button.dataset.subtab === name));
    }
    syncPolling();
  }

  // 优先使用 View Transitions API 做平滑切换，不支持时回退到先淡出再淡入。
  function setSubtab(name) {
    if (section.dataset.subtab === name) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      applySubtab(name);
      return;
    }
    if (typeof document.startViewTransition === "function") {
      clearTimeout(swapTimer);
      section.classList.remove("is-panel-out", "is-panel-in");
      subtabTransition?.skipTransition?.();
      section.classList.add("is-vt-subtab");
      try {
        const transition = document.startViewTransition(() => applySubtab(name));
        subtabTransition = transition;
        transition.finished.catch(() => {}).finally(() => {
          if (subtabTransition === transition) {
            section.classList.remove("is-vt-subtab");
            subtabTransition = undefined;
          }
        });
        return;
      } catch {
        section.classList.remove("is-vt-subtab");
        subtabTransition = undefined;
      }
    }
    clearTimeout(swapTimer);
    section.classList.add("is-panel-out");
    swapTimer = setTimeout(() => {
      section.classList.remove("is-panel-out");
      section.classList.add("is-panel-in");
      applySubtab(name);
      setTimeout(() => section.classList.remove("is-panel-in"), 700);
    }, 200);
  }

  function closePopover() {
    if (popover) popover.classList.remove("is-open");
  }

  function openPopover() {
    if (!popover || !navLink || !sidebar || !mobile.matches) return;
    const hostRect = sidebar.getBoundingClientRect();
    const rect = navLink.getBoundingClientRect();
    popover.style.left = Math.max(0, rect.left - hostRect.left) + "px";
    popover.style.top = (rect.bottom - hostRect.top + 6) + "px";
    popover.style.setProperty("--origin-x", (rect.width / 2) + "px");
    requestAnimationFrame(() => popover.classList.add("is-open"));
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      // 侧栏二级项挂在阶段链接下面：不在该阶段时先切过去，再切二级视图。
      const group = button.closest(".site-subnav");
      const parentLink = group ? group.previousElementSibling : null;
      if (parentLink && parentLink.pathname !== location.pathname) parentLink.click();
      setSubtab(button.dataset.subtab);
      closePopover();
    });
  }

  if (navLink) navLink.addEventListener("click", openPopover);
  if (popover) {
    document.addEventListener("click", (event) => {
      if (popover.classList.contains("is-open") && !popover.contains(event.target) &&
          event.target !== navLink && !navLink.contains(event.target)) {
        closePopover();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closePopover();
    });
  }
  document.addEventListener("yanqi:viewchange", () => {
    const view = section.closest("[data-view]");
    if (!view || view.hidden) closePopover();
    syncPolling();
  });
  document.addEventListener("visibilitychange", syncPolling);

  applySubtab("form");
})();
