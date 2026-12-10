"use strict";

/* 提名页二级视图：提名表 / 实时提名池。
   桌面端在侧栏「提名」下面的二级项切换；移动端点鱼骨导航的「提名」会冒出小弹窗来选。 */
(() => {
  const section = document.querySelector(".nomination");
  if (!section) return;
  const view = section.closest("[data-view]");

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
  let timer = 0;
  let poolRequest;
  let hasLoaded = false;
  let cardsByKey = new Map();

  function createCard(work) {
    const item = document.createElement("li");
    item.className = "pool-card has-work-details";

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
    return item;
  }

  function render(pool) {
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const next = new Map();
    for (const work of pool.works) {
      const key = work.source + ":" + work.source_id;
      const old = cardsByKey.get(key);
      const sameDetails = old && old.work.title === work.title &&
        old.work.original_title === work.original_title && old.work.cover_url === work.cover_url;
      if (sameDetails) {
        next.set(key, old);
        continue;
      }
      const card = createCard(work);
      if (hasLoaded && !old) {
        card.classList.add("is-new");
        setTimeout(() => card.classList.remove("is-new"), 1400);
      }
      next.set(key, { card, work });
    }
    for (const [key, old] of cardsByKey) {
      if (next.get(key) !== old) old.card.remove();
    }

    let position = list.firstElementChild;
    for (const { card } of next.values()) {
      if (position === card) position = position.nextElementSibling;
      else list.insertBefore(card, position);
    }
    if (focused?.isConnected && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }
    cardsByKey = next;

    total.textContent = String(pool.works_count);
    empty.hidden = next.size > 0;
    if (!hasLoaded && next.size > 0) {
      list.classList.add("is-stagger");
      const cards = [...next.values()].map(({ card }) => card);
      cards.forEach((card, index) => {
        card.style.animationDelay = (Math.min(index, 9) * 45) + "ms";
      });
      setTimeout(() => {
        list.classList.remove("is-stagger");
        for (const card of cards) card.style.removeProperty("animation-delay");
      }, 1200);
    }
    hasLoaded = true;
  }

  async function loadPool() {
    if (poolRequest) return;
    const request = new AbortController();
    poolRequest = request;
    try {
      const response = await fetch("/api/nomination/pool", { cache: "no-store", signal: request.signal });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      if (request.signal.aborted) return;
      error.hidden = true;
      render(data);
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
    if (view.hidden || section.dataset.subtab !== "pool" || document.hidden) {
      stopPolling();
    } else if (!timer) {
      loadPool();
      timer = setInterval(loadPool, 20000);
    }
  }

  let popoverFrame = 0;

  function applySubtab(name) {
    section.dataset.subtab = name;
    for (const button of buttons) {
      button.setAttribute("aria-current", String(button.dataset.subtab === name));
    }
    syncPolling();
  }

  function setSubtab(name) {
    if (section.dataset.subtab === name) {
      yanqiViewTransition.cancel();
      return;
    }
    yanqiViewTransition.run("subtab", () => {
      if (view.hidden) return;
      applySubtab(name);
      return section.querySelector(name === "pool" ? "#nomination-pool" : ".nomination-layout");
    }, [{ opacity: .72, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }]);
  }

  function closePopover() {
    cancelAnimationFrame(popoverFrame);
    popoverFrame = 0;
    popover?.classList.remove("is-open");
  }

  function openPopover() {
    if (!popover || !navLink || !sidebar || !mobile.matches) return;
    const hostRect = sidebar.getBoundingClientRect();
    const rect = navLink.getBoundingClientRect();
    popover.style.left = Math.max(0, rect.left - hostRect.left) + "px";
    popover.style.top = (rect.bottom - hostRect.top + 6) + "px";
    popover.style.setProperty("--origin-x", (rect.width / 2) + "px");
    cancelAnimationFrame(popoverFrame);
    popoverFrame = requestAnimationFrame(() => {
      popoverFrame = 0;
      popover.classList.add("is-open");
    });
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const name = button.dataset.subtab;
      if (view.hidden && navLink) {
        // Prepare the destination before it becomes visible. Only the route owns this transition.
        applySubtab(name);
        navLink.click();
      } else {
        setSubtab(name);
      }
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
    if (view.hidden) closePopover();
    syncPolling();
  });
  document.addEventListener("visibilitychange", syncPolling);

  applySubtab("form");
})();
