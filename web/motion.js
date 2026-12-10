"use strict";

/* 动效层：按现有类名挂载效果，不改动模板结构。
   指针位置统一在一次 requestAnimationFrame 里应用，避免每个元素各自触发重排。
   系统开启"减少动态效果"时整体不启用。 */
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (reduce.matches) return;
  const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  /* ---------- 背景点阵 ---------- */
  const grid = document.createElement("div");
  grid.className = "fx-grid";
  grid.setAttribute("aria-hidden", "true");
  document.body.append(grid);

  /* ---------- 按钮高光与吸附 ---------- */
  const buttons = new WeakSet();

  function decorateButtons(root) {
    for (const button of root.querySelectorAll(".button")) {
      if (buttons.has(button)) continue;
      buttons.add(button);
      button.setAttribute("data-specular", "");
      if (fine && !button.classList.contains("outline") && !button.classList.contains("compact")) {
        button.setAttribute("data-magnet", "");
      }
      button.addEventListener("pointermove", (event) => {
        const rect = button.getBoundingClientRect();
        button.style.setProperty("--mx", (event.clientX - rect.left) + "px");
        button.style.setProperty("--my", (event.clientY - rect.top) + "px");
        button.style.setProperty("--spot", "1");
        if (!button.hasAttribute("data-magnet")) return;
        const dx = event.clientX - (rect.left + rect.width / 2);
        const dy = event.clientY - (rect.top + rect.height / 2);
        button.style.setProperty("--mag-x", clamp(dx * 0.16, -6, 6).toFixed(1) + "px");
        button.style.setProperty("--mag-y", clamp(dy * 0.22, -5, 5).toFixed(1) + "px");
      });
      button.addEventListener("pointerleave", () => {
        button.style.setProperty("--spot", "0");
        button.style.setProperty("--mag-x", "0");
        button.style.setProperty("--mag-y", "0");
      });
    }
  }

  /* ---------- 搜索结果列表：弹簧入场 + 滑动选中块 ---------- */
  const lists = new WeakSet();

  function setupList(list) {
    if (lists.has(list)) return;
    lists.add(list);
    const glider = document.createElement("span");
    glider.className = "fx-list-glider";
    glider.setAttribute("aria-hidden", "true");
    list.prepend(glider);
    // 自己控制入场节奏：前 10 张依次错开，其余同时进入，避免和 catalog.js 的
    // data-entering 生命周期互相截断。
    list.classList.add("fx-enter");
    list.querySelectorAll(".work-card").forEach((card, index) => {
      card.style.animationDelay = (Math.min(index, 9) * 45) + "ms";
    });
    setTimeout(() => list.classList.remove("fx-enter"), 1600);
    let activeCard = null;
    const place = (card) => {
      if (!card || !card.isConnected || !list.contains(card)) {
        activeCard = null;
        glider.style.opacity = "0";
        return;
      }
      const listRect = list.getBoundingClientRect();
      const rect = card.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        glider.style.opacity = "0";
        return;
      }
      activeCard = card;
      glider.style.opacity = "1";
      glider.style.width = rect.width + "px";
      glider.style.height = rect.height + "px";
      glider.style.translate = `${rect.left - listRect.left - list.clientLeft}px ${rect.top - listRect.top - list.clientTop}px`;
    };
    let gliderFrame = 0;
    const scheduleGlider = () => {
      if (!activeCard || gliderFrame) return;
      gliderFrame = requestAnimationFrame(() => {
        gliderFrame = 0;
        if (activeCard) place(activeCard);
      });
    };
    list.addEventListener("pointermove", (event) => {
      const card = event.target.closest(".work-card");
      if (card) place(card);
    });
    list.addEventListener("pointerleave", () => {
      activeCard = null;
      glider.style.opacity = "0";
    });
    if ("ResizeObserver" in window) {
      new ResizeObserver(scheduleGlider).observe(list);
    }
    addEventListener("resize", scheduleGlider);
    document.addEventListener("yanqi:themechange", scheduleGlider);
    document.fonts?.ready?.then(scheduleGlider);
  }

  decorateButtons(document);
  document.querySelectorAll(".result-list").forEach(setupList);
  const results = document.querySelector("#catalog-results");
  if (results) {
    new MutationObserver(() => {
      decorateButtons(results);
      results.querySelectorAll(".result-list").forEach(setupList);
    }).observe(results, { childList: true, subtree: true });
  }

  /* ---------- 指针统一更新：倾斜与壁纸视差 ---------- */
  const tilts = [...document.querySelectorAll(".phase-grid > li")];
  const heroes = [...document.querySelectorAll(".event-art img")];
  const pointer = { x: innerWidth / 2, y: innerHeight / 2, frame: 0 };

  function applyPointer() {
    pointer.frame = 0;
    grid.style.setProperty("--mx", pointer.x + "px");
    grid.style.setProperty("--my", pointer.y + "px");
    if (fine) {
      for (const item of tilts) {
        const rect = item.getBoundingClientRect();
        const inside = pointer.x >= rect.left && pointer.x <= rect.right &&
          pointer.y >= rect.top && pointer.y <= rect.bottom;
        if (!inside) {
          item.style.setProperty("--rx", "0deg");
          item.style.setProperty("--ry", "0deg");
          continue;
        }
        const nx = ((pointer.x - rect.left) / rect.width) * 2 - 1;
        const ny = ((pointer.y - rect.top) / rect.height) * 2 - 1;
        item.style.setProperty("--rx", (-ny * 4).toFixed(2) + "deg");
        item.style.setProperty("--ry", (nx * 4).toFixed(2) + "deg");
      }
    }
    for (const hero of heroes) {
      const nx = (pointer.x / innerWidth) * 2 - 1;
      const ny = (pointer.y / innerHeight) * 2 - 1;
      hero.style.setProperty("--hero-x", (-nx * 6).toFixed(1) + "px");
      hero.style.setProperty("--hero-y", (-ny * 4).toFixed(1) + "px");
    }
  }

  addEventListener("pointermove", (event) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (!pointer.frame) pointer.frame = requestAnimationFrame(applyPointer);
  }, { passive: true });

  /* ---------- 点击火花 ---------- */
  document.addEventListener("click", (event) => {
    const trigger = event.target.closest(".button, .phase-card, .site-nav a, .site-subnav-item, .source-filter span");
    if (!trigger) return;
    const layer = document.createElement("span");
    layer.className = "fx-spark-layer";
    layer.setAttribute("aria-hidden", "true");
    let x = event.clientX;
    let y = event.clientY;
    if (x === 0 && y === 0) {
      const rect = trigger.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    }
    layer.style.left = x + "px";
    layer.style.top = y + "px";
    const sparkColors = ["var(--accent)", "var(--sakura)", "var(--yuzu)", "var(--sky)"];
    for (let index = 0; index < 8; index++) {
      const spark = document.createElement("span");
      spark.className = "fx-spark";
      spark.style.setProperty("--angle", (index * 45 + Math.random() * 24).toFixed(1) + "deg");
      spark.style.setProperty("--spark-color", sparkColors[index % sparkColors.length]);
      layer.append(spark);
    }
    document.body.append(layer);
    setTimeout(() => layer.remove(), 640);
  });

  /* ---------- 侧栏导航的滑动指示块（仅桌面竖排导航） ---------- */
  const nav = document.querySelector(".site-nav");
  if (nav) {
    const desktopQuery = window.matchMedia("(min-width: 861px)");
    const pill = document.createElement("span");
    pill.className = "fx-nav-pill";
    pill.setAttribute("aria-hidden", "true");

    const activeSubnavTransitions = new Map();
    let navPlaceFrame = 0;
    let transitionFrame = 0;
    let transitionDeadline = 0;

    const isDesktopPillEnabled = () => desktopQuery.matches && !reduce.matches;

    const placeNavPill = () => {
      if (!isDesktopPillEnabled() || pill.parentNode !== nav) return;
      const active = nav.querySelector("a[aria-current]");
      if (!active) {
        pill.style.opacity = "0";
        return;
      }
      const navRect = nav.getBoundingClientRect();
      const rect = active.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        pill.style.opacity = "0";
        return;
      }
      pill.style.opacity = "1";
      pill.style.width = rect.width + "px";
      pill.style.height = rect.height + "px";
      pill.style.translate = `${rect.left - navRect.left - nav.clientLeft}px ${rect.top - navRect.top - nav.clientTop}px`;
    };

    const scheduleNavPlace = () => {
      if (!isDesktopPillEnabled() || navPlaceFrame) return;
      navPlaceFrame = requestAnimationFrame(() => {
        navPlaceFrame = 0;
        placeNavPill();
      });
    };

    const hasActiveSubnavTransition = () => {
      for (const props of activeSubnavTransitions.values()) {
        if (props.size > 0) return true;
      }
      return false;
    };

    const stopTransitionLoop = () => {
      if (transitionFrame) {
        cancelAnimationFrame(transitionFrame);
        transitionFrame = 0;
      }
      activeSubnavTransitions.clear();
    };

    const tickTransitionLoop = () => {
      transitionFrame = 0;
      if (!isDesktopPillEnabled() || pill.parentNode !== nav) {
        stopTransitionLoop();
        return;
      }
      placeNavPill();
      if (hasActiveSubnavTransition() && performance.now() < transitionDeadline) {
        transitionFrame = requestAnimationFrame(tickTransitionLoop);
      } else {
        activeSubnavTransitions.clear();
      }
    };

    const ensureTransitionLoop = () => {
      if (!isDesktopPillEnabled()) return;
      transitionDeadline = performance.now() + 650;
      if (!transitionFrame) {
        transitionFrame = requestAnimationFrame(tickTransitionLoop);
      }
    };

    const syncNavMode = () => {
      if (isDesktopPillEnabled()) {
        const justMounted = pill.parentNode !== nav;
        if (justMounted) {
          nav.prepend(pill);
          nav.classList.add("has-nav-pill");
          pill.style.transition = "none";
          placeNavPill();
          void pill.offsetHeight;
          pill.style.transition = "";
        } else {
          nav.classList.add("has-nav-pill");
          placeNavPill();
        }
      } else {
        stopTransitionLoop();
        if (navPlaceFrame) {
          cancelAnimationFrame(navPlaceFrame);
          navPlaceFrame = 0;
        }
        nav.classList.remove("has-nav-pill");
        if (pill.parentNode === nav) pill.remove();
      }
    };

    const onTransitionBegin = (event) => {
      const target = event.target;
      if (!(target instanceof Element) || target === pill) return;
      if (!target.classList.contains("site-subnav")) return;
      let props = activeSubnavTransitions.get(target);
      if (!props) {
        props = new Set();
        activeSubnavTransitions.set(target, props);
      }
      props.add(event.propertyName);
      ensureTransitionLoop();
    };

    const onTransitionFinish = (event) => {
      const target = event.target;
      if (!(target instanceof Element) || target === pill) return;
      if (!target.classList.contains("site-subnav")) return;
      const props = activeSubnavTransitions.get(target);
      if (props) {
        props.delete(event.propertyName);
        if (props.size === 0) activeSubnavTransitions.delete(target);
      }
      placeNavPill();
      scheduleNavPlace();
    };

    nav.addEventListener("transitionrun", onTransitionBegin);
    nav.addEventListener("transitionstart", onTransitionBegin);
    nav.addEventListener("transitionend", onTransitionFinish);
    nav.addEventListener("transitioncancel", onTransitionFinish);

    if ("ResizeObserver" in window) {
      const navResizeObserver = new ResizeObserver(() => {
        scheduleNavPlace();
      });
      navResizeObserver.observe(nav);
      for (const item of nav.querySelectorAll("a, .site-subnav")) {
        navResizeObserver.observe(item);
      }
    }

    new MutationObserver(() => {
      scheduleNavPlace();
    }).observe(nav, { attributes: true, attributeFilter: ["aria-current"], subtree: true });

    syncNavMode();
    document.addEventListener("yanqi:viewchange", () => {
      syncNavMode();
      scheduleNavPlace();
    });
    addEventListener("resize", () => {
      syncNavMode();
      scheduleNavPlace();
    });
    desktopQuery.addEventListener("change", () => {
      syncNavMode();
      scheduleNavPlace();
    });
    reduce.addEventListener("change", () => {
      syncNavMode();
      scheduleNavPlace();
    });
    document.addEventListener("yanqi:themechange", scheduleNavPlace);
    addEventListener("yanqi:themechange", scheduleNavPlace);
    document.fonts?.ready?.then(scheduleNavPlace);
  }

  /* ---------- 滚动进入时由模糊变清晰 ---------- */
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-revealed");
        observer.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -10% 0px", threshold: 0.1 });
    for (const node of document.querySelectorAll(".event-flow > h2, .closed-panel, .admin-section")) {
      node.setAttribute("data-reveal", "");
      observer.observe(node);
    }
  }

  /* ---------- 数字滚动 ---------- */
  for (const node of document.querySelectorAll(".admin-totals dd")) {
    const target = Number(node.textContent.trim());
    if (!Number.isFinite(target) || target <= 0) continue;
    const start = performance.now();
    const step = (now) => {
      const progress = clamp((now - start) / 900, 0, 1);
      node.textContent = String(Math.round(target * (1 - Math.pow(1 - progress, 3))));
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
})();
