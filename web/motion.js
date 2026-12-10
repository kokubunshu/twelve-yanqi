"use strict";

/* 动效层：按现有类名与事件挂载效果，不改动模板结构，也不依赖特定主题配色。
   包含：首屏编排入场、Hero 柔焦光尘、壁纸微视差、侧栏滑动指示块、
   加入名单封面飞入、3/12 部里程碑流光与解锁脉动、移除条目 FLIP 补位、后台概览数字递增。
   系统开启"减少动态效果"时整体不启用。 */
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (reduce.matches) return;
  const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const compactLayout = window.matchMedia("(max-width: 1020px)");
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  /* ---------- 首屏剧场编排入场（仅对首次可见 Hero 与阶段卡生效，切视图后移除以免干扰转场快照） ---------- */
  const entranceTargets = [...document.querySelectorAll(".event-hero, .phase-grid")]
    .filter((node) => !node.closest("[hidden]"));
  for (const target of entranceTargets) {
    target.classList.add("fx-entering");
  }
  if (entranceTargets.length) {
    document.addEventListener("yanqi:viewchange", () => {
      for (const target of entranceTargets) target.classList.remove("fx-entering");
    }, { once: true });
  }

  /* ---------- Hero 柔焦光尘（每个 .event-hero 内 14 颗轻柔漂浮光尘） ---------- */
  const MOTE_COUNT = 14;
  const MOTE_COLORS = [
    [255, 250, 236],
    [236, 246, 240],
    [255, 245, 224],
  ];

  function createBokeh(hero) {
    const canvas = document.createElement("canvas");
    canvas.className = "fx-hero-bokeh";
    canvas.setAttribute("aria-hidden", "true");
    hero.append(canvas);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let rafId = 0;
    let lastTime = 0;
    let inViewport = true;

    const motes = Array.from({ length: MOTE_COUNT }, (_, index) => {
      const large = index % 4 === 0;
      return {
        x: Math.random(),
        y: Math.random(),
        r: large ? 10 + Math.random() * 11 : 2.6 + Math.random() * 4.2,
        vx: 2.5 + Math.random() * 5.5,
        vy: -(6.5 + Math.random() * 9.5),
        swayAmp: 4 + Math.random() * 10,
        swaySpeed: 0.35 + Math.random() * 0.45,
        pulseSpeed: 0.4 + Math.random() * 0.6,
        phase: Math.random() * Math.PI * 2,
        alpha: large ? 0.06 + Math.random() * 0.06 : 0.09 + Math.random() * 0.11,
        color: MOTE_COLORS[index % MOTE_COLORS.length],
      };
    });

    function resize() {
      const rect = hero.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function canRun() {
      return !reduce.matches && !document.hidden && inViewport && !hero.closest("[hidden]");
    }

    function stop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastTime = 0;
    }

    function tick(now) {
      rafId = 0;
      if (!canRun()) return;
      if (!width || !height) resize();
      if (!width || !height) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.05) : 0.016;
      lastTime = now;
      const elapsed = now / 1000;

      ctx.clearRect(0, 0, width, height);
      for (const mote of motes) {
        mote.x += (mote.vx * dt) / width;
        mote.y += (mote.vy * dt) / height;

        const padX = (mote.r * 2) / width;
        const padY = (mote.r * 2) / height;
        if (mote.y < -padY) {
          mote.y = 1 + padY;
          mote.x = Math.random();
        }
        if (mote.x > 1 + padX) mote.x = -padX;
        if (mote.x < -padX) mote.x = 1 + padX;

        const px = mote.x * width + Math.sin(elapsed * mote.swaySpeed + mote.phase) * mote.swayAmp;
        const py = mote.y * height;
        const twinkle = 0.58 + 0.42 * Math.sin(elapsed * mote.pulseSpeed + mote.phase);
        const alpha = mote.alpha * twinkle;
        const [r, g, b] = mote.color;

        const gradient = ctx.createRadialGradient(px, py, 0, px, py, mote.r);
        gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`);
        gradient.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.42).toFixed(3)})`);
        gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(px, py, mote.r, 0, Math.PI * 2);
        ctx.fill();
      }
      rafId = requestAnimationFrame(tick);
    }

    function sync() {
      if (canRun()) {
        resize();
        if (!rafId) rafId = requestAnimationFrame(tick);
      } else {
        stop();
        if (reduce.matches) ctx.clearRect(0, 0, width, height);
      }
    }

    if (typeof ResizeObserver === "function") {
      new ResizeObserver(resize).observe(hero);
    } else {
      addEventListener("resize", resize);
    }
    if (typeof IntersectionObserver === "function") {
      new IntersectionObserver((entries) => {
        inViewport = Boolean(entries[0]?.isIntersecting);
        sync();
      }).observe(hero);
    }

    document.addEventListener("visibilitychange", sync);
    document.addEventListener("yanqi:viewchange", sync);
    reduce.addEventListener("change", sync);
    sync();
  }

  for (const hero of document.querySelectorAll(".event-hero")) {
    createBokeh(hero);
  }

  /* ---------- Hero 壁纸微视差（挂在 .event-art 容器上，轮换新图自动继承） ---------- */
  const artContainers = [...document.querySelectorAll(".event-art")];
  if (fine && artContainers.length) {
    const pointer = { x: innerWidth / 2, y: innerHeight / 2, frame: 0 };
    const applyPointer = () => {
      pointer.frame = 0;
      const nx = (pointer.x / innerWidth) * 2 - 1;
      const ny = (pointer.y / innerHeight) * 2 - 1;
      for (const art of artContainers) {
        art.style.setProperty("--hero-x", (-nx * 5).toFixed(1) + "px");
        art.style.setProperty("--hero-y", (-ny * 3.5).toFixed(1) + "px");
      }
    };
    addEventListener("pointermove", (event) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      if (!pointer.frame) pointer.frame = requestAnimationFrame(applyPointer);
    }, { passive: true });
  }

  /* ---------- 侧栏导航的滑动指示块（仅桌面竖排导航） ---------- */
  const nav = document.querySelector(".site-nav");
  if (nav && matchMedia("(min-width: 861px)").matches) {
    const pill = document.createElement("span");
    pill.className = "fx-nav-pill";
    pill.setAttribute("aria-hidden", "true");
    nav.prepend(pill);
    const place = () => {
      const active = nav.querySelector("a[aria-current]");
      if (!active) {
        pill.style.opacity = "0";
        return;
      }
      const navRect = nav.getBoundingClientRect();
      const rect = active.getBoundingClientRect();
      pill.style.opacity = "1";
      pill.style.width = rect.width + "px";
      pill.style.height = rect.height + "px";
      pill.style.translate = `${rect.left - navRect.left}px ${rect.top - navRect.top}px`;
    };
    place();
    document.addEventListener("yanqi:viewchange", () => {
      place();
      requestAnimationFrame(place);
    });
    nav.addEventListener("transitionend", (event) => {
      if (event.target.matches(".site-subnav")) place();
    });
    addEventListener("resize", place);
  }

  /* ---------- 加入提名名单：封面飞入弧线动效（无侵入监听搜索结果按钮） ---------- */
  const catalogResults = document.querySelector("#catalog-results");
  const selectionPanel = document.querySelector("#selected-works");
  const openSelection = document.querySelector("#open-selection");

  function flyCoverToTray(sourceEl) {
    if (reduce.matches || !sourceEl) return;
    const targetEl = compactLayout.matches ? openSelection : selectionPanel;
    if (!targetEl) return;
    const fromRect = sourceEl.getBoundingClientRect();
    const toRect = targetEl.getBoundingClientRect();
    if (!fromRect.width || !fromRect.height || !toRect.width || !toRect.height) return;

    const ghost = document.createElement("div");
    ghost.className = "fx-fly-cover";
    ghost.setAttribute("aria-hidden", "true");
    const img = sourceEl.querySelector("img");
    if (img && img.currentSrc) {
      const clone = new Image();
      clone.src = img.currentSrc;
      clone.alt = "";
      ghost.append(clone);
    }
    ghost.style.left = fromRect.left + "px";
    ghost.style.top = fromRect.top + "px";
    ghost.style.width = fromRect.width + "px";
    ghost.style.height = fromRect.height + "px";
    document.body.append(ghost);

    const endX = (toRect.left + Math.min(toRect.width * 0.25, 48)) - fromRect.left;
    const endY = (toRect.top + Math.min(toRect.height * 0.35, 96)) - fromRect.top;
    const arcX = endX * 0.48;
    const arcY = Math.min(0, endY * 0.35) - 56;

    const anim = ghost.animate(
      [
        { transform: "translate(0, 0) scale(1) rotate(0deg)", opacity: 1 },
        { transform: `translate(${arcX}px, ${arcY}px) scale(.92) rotate(${endX >= 0 ? 6 : -6}deg)`, opacity: 0.98, offset: 0.45 },
        { transform: `translate(${endX}px, ${endY}px) scale(.42) rotate(0deg)`, opacity: 0.5 },
      ],
      { duration: 1250, easing: "cubic-bezier(.37, 0, .22, 1)" },
    );
    anim.onfinish = () => {
      ghost.remove();
      targetEl.classList.remove("is-receiving");
      void targetEl.offsetWidth;
      targetEl.classList.add("is-receiving");
      setTimeout(() => targetEl.classList.remove("is-receiving"), 680);
    };
    anim.oncancel = () => ghost.remove();
  }

  if (catalogResults) {
    const animatedLists = new WeakSet();
    const animateSearchResults = () => {
      for (const list of catalogResults.querySelectorAll('.result-list:not([aria-hidden="true"])')) {
        if (animatedLists.has(list)) continue;
        animatedLists.add(list);
        const cards = [...list.querySelectorAll(".work-card:not(.skeleton-card)")];
        if (!cards.length) continue;
        list.classList.add("fx-results-enter");
        cards.forEach((card, index) => {
          card.style.animationDelay = (Math.min(index, 11) * 45) + "ms";
        });
        const totalWait = Math.min(cards.length - 1, 11) * 45 + 460;
        setTimeout(() => {
          list.classList.remove("fx-results-enter");
          for (const card of cards) card.style.removeProperty("animation-delay");
        }, totalWait);
      }
    };
    animateSearchResults();
    new MutationObserver(animateSearchResults).observe(catalogResults, { childList: true });
  }

  if (catalogResults && selectionPanel) {
    catalogResults.addEventListener("click", (event) => {
      const button = event.target.closest(".work-card .work-action");
      if (!button || button.getAttribute("aria-disabled") === "true" || button.disabled) return;
      const card = button.closest(".work-card");
      const cover = card?.querySelector(".work-cover");
      if (cover) flyCoverToTray(cover);
    }, { capture: true });
  }

  /* ---------- 满 3 部解锁 / 满 12 部集齐：进度条流光波浪 + 导出按钮唤醒 ---------- */
  const selectionCount = document.querySelector("#selection-count");
  const selectionMeter = document.querySelector("#selection-meter");
  const exportButton = document.querySelector("#export-nomination");
  if (selectionCount && selectionMeter) {
    let lastCount = null;
    const checkMilestone = () => {
      const value = Number(selectionCount.textContent.trim());
      if (!Number.isFinite(value)) return;
      const crossed = lastCount !== null && (
        (lastCount < 3 && value >= 3) ||
        (lastCount < 12 && value === 12)
      );
      lastCount = value;
      if (!crossed || reduce.matches) return;
      selectionMeter.classList.remove("is-celebrating");
      exportButton?.classList.remove("is-unlocked");
      void selectionMeter.offsetWidth;
      selectionMeter.classList.add("is-celebrating");
      exportButton?.classList.add("is-unlocked");
      setTimeout(() => {
        selectionMeter.classList.remove("is-celebrating");
        exportButton?.classList.remove("is-unlocked");
      }, 950);
    };
    new MutationObserver(checkMilestone).observe(selectionCount, { childList: true, characterData: true, subtree: true });
  }

  /* ---------- 移除提名条目时，剩余列表 FLIP 平滑补位 ---------- */
  const selectionList = document.querySelector("#selection-list");
  if (selectionList) {
    let pendingBeforeTops = null;
    let clearTimer = 0;

    selectionList.addEventListener("click", (event) => {
      const removeBtn = event.target.closest(".work-action");
      if (!removeBtn || reduce.matches) return;
      const snapshot = new Map();
      for (const row of selectionList.children) {
        snapshot.set(row, row.getBoundingClientRect().top);
      }
      pendingBeforeTops = snapshot;
      clearTimeout(clearTimer);
      clearTimer = setTimeout(() => { pendingBeforeTops = null; }, 4000);
    }, { capture: true });

    new MutationObserver((mutations) => {
      if (!pendingBeforeTops || reduce.matches) return;
      const removed = mutations.some((m) => m.removedNodes.length > 0);
      if (!removed) return;
      const before = pendingBeforeTops;
      pendingBeforeTops = null;
      clearTimeout(clearTimer);
      for (const row of selectionList.children) {
        const oldTop = before.get(row);
        if (oldTop === undefined) continue;
        const deltaY = oldTop - row.getBoundingClientRect().top;
        if (Math.abs(deltaY) > 1) {
          row.animate(
            [{ transform: `translateY(${deltaY}px)` }, { transform: "none" }],
            { duration: 240, easing: "cubic-bezier(.22, 1, .36, 1)" },
          );
        }
      }
    }).observe(selectionList, { childList: true });
  }

  /* ---------- 后台统计数字递增 ---------- */
  for (const node of document.querySelectorAll(".admin-totals dd")) {
    const target = Number(node.textContent.trim());
    if (!Number.isFinite(target) || target <= 0) continue;
    const start = performance.now();
    const step = (now) => {
      const progress = clamp((now - start) / 800, 0, 1);
      node.textContent = String(Math.round(target * (1 - Math.pow(1 - progress, 3))));
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
})();
