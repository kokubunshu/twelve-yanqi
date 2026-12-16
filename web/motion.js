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
  for (const selector of ["#catalog-results", "#awards-results", "#awards-selection-list", "#awards-tabs", "#awards-audition-panel", "#awards-voting-panel"]) {
    const host = document.querySelector(selector);
    if (!host) continue;
    new MutationObserver(() => {
      decorateButtons(host);
      host.querySelectorAll(".result-list").forEach(setupList);
    }).observe(host, { childList: true, subtree: true });
  }

  /* ---------- 指针统一更新：倾斜、壁纸视差与轻风场 ---------- */
  const tilts = [...document.querySelectorAll(".phase-grid > li")];
  const heroes = [...document.querySelectorAll(".event-art")];
  const pointer = { x: innerWidth / 2, y: innerHeight / 2, windX: 0, windY: 0, frame: 0 };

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
    if (fine) {
      pointer.windX = clamp(pointer.windX + (event.clientX - pointer.x) * 0.08, -14, 14);
      pointer.windY = clamp(pointer.windY + (event.clientY - pointer.y) * 0.05, -8, 8);
    }
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (!pointer.frame) pointer.frame = requestAnimationFrame(applyPointer);
  }, { passive: true });

  /* ---------- 点击火花（随 5 套主题切换配色） ---------- */
  const SPARK_PALETTES = {
    wakaba: ["#2d6a4f", "#5fa37f", "#d8a33e", "#8bc49c"],
    sakura: ["#d96b78", "#f3a8b6", "#e68597", "#d49b4b"],
    sora: ["#2b7ca8", "#74bfe3", "#9ad9f5", "#e2b25c"],
    yuki: ["#486284", "#89a8cf", "#b9cde6", "#c47182"],
    hoshizora: ["#6bc4b5", "#e8c373", "#8dc6ec", "#e88b9c"],
  };

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest(".button, .phase-card, .site-nav a, .site-subnav-item, .source-filter span, .nav-awards, .awards-banner, .awards-tab, .awards-stage-tab");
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
    const theme = document.documentElement.dataset.theme || "wakaba";
    const sparkColors = SPARK_PALETTES[theme] || SPARK_PALETTES.wakaba;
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
    for (const node of document.querySelectorAll(".event-flow > h2, .closed-panel, .admin-section, .awards-banner")) {
      node.setAttribute("data-reveal", "");
      observer.observe(node);
    }
  }

  /* ---------- 五套主题四季物候背景（仅前台挂载，管理后台静谧） ---------- */
  function setupAtmosphere() {
    const toggle = document.querySelector("#atmosphere-toggle");
    if (!toggle) return;

    const STORAGE_KEY = "yanqi_atmosphere";
    const canvas = document.createElement("canvas");
    canvas.className = "fx-atmosphere";
    canvas.setAttribute("aria-hidden", "true");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    document.body.append(canvas);

    let enabled = true;
    try {
      enabled = localStorage.getItem(STORAGE_KEY) !== "off";
    } catch {
      enabled = true;
    }

    let width = innerWidth;
    let height = innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let particles = [];
    let trails = [];
    let lastTrailX = -999;
    let lastTrailY = -999;
    let shootingStar = null;
    let nextMeteorAt = 0;
    let rafId = 0;
    let lastTime = 0;
    let themeFadeStart = 0;
    let currentTheme = document.documentElement.dataset.theme || "wakaba";

    const TRAIL_COLORS = {
      wakaba: ["#6ab587", "#e8c56b", "#9ad0aa"],
      sakura: ["#f293ab", "#fbc1d0", "#e8c57b"],
      sora: ["#76c4eb", "#a8e1fa", "#f2cf7c"],
      yuki: ["#ffffff", "#9dc2eb", "#dbeaf8"],
      hoshizora: ["#e8c373", "#6bc4b5", "#a9d6f8"],
    };

    const rand = (min, max) => min + Math.random() * (max - min);
    const isGuestHome = () => Boolean(document.querySelector(".guest-home"));
    const targetCount = (theme) => {
      const areaScale = clamp((width * height) / (1280 * 800), 0.65, 1.9);
      return Math.round((theme === "hoshizora" ? 54 : 38) * areaScale);
    };

    function resizeCanvas() {
      width = innerWidth;
      height = innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function readingAlpha(x) {
      const centerDist = Math.abs(x - width * 0.5) / Math.max(1, width * 0.5);
      const isNarrow = width <= 640;
      const minAlpha = isNarrow ? (isGuestHome() ? 0.52 : 0.24) : (isGuestHome() ? 0.78 : 0.48);
      const t = clamp((centerDist - 0.18) / 0.52, 0, 1);
      return minAlpha + (1 - minAlpha) * (t * t * (3 - 2 * t));
    }

    function spawnParticle(theme, randomY) {
      const marginX = () => {
        if (theme === "hoshizora" && Math.random() < 0.64) {
          return Math.random() < 0.5 ? rand(0, width * 0.34) : rand(width * 0.66, width);
        }
        return rand(-28, width + 28);
      };
      const near = Math.random() < 0.46;
      const base = {
        x: marginX(),
        y: randomY ? rand(-24, height + 24) : (theme === "sora" ? height + rand(14, 52) : -rand(14, 52)),
        vx: 0,
        vy: 0,
        near,
        phase: rand(0, Math.PI * 2),
        swayFreq: rand(0.75, 1.65),
        swayAmp: rand(10, 26),
        angle: rand(0, Math.PI * 2),
        spin: rand(-1.3, 1.3),
        flipPhase: rand(0, Math.PI * 2),
        flipSpeed: rand(1.2, 2.7),
      };

      if (theme === "wakaba") {
        const isLeaf = Math.random() < 0.48;
        return {
          ...base,
          kind: isLeaf ? "leaf" : "mote",
          size: isLeaf ? (near ? rand(9.5, 14) : rand(6, 9)) : rand(7, 16),
          vy: isLeaf ? (near ? rand(24, 38) : rand(15, 25)) : rand(-10, 12),
          vx: isLeaf ? rand(12, 25) : rand(-7, 9),
          alpha: isLeaf ? (near ? rand(0.5, 0.74) : rand(0.32, 0.48)) : rand(0.24, 0.44),
          hue: isLeaf ? (Math.random() < 0.65 ? "#48986b" : "#77bb82") : (Math.random() < 0.58 ? "#ecc86b" : "#95d0a6"),
        };
      }
      if (theme === "sakura") {
        const fills = ["#f293ab", "#ea7b98", "#fbc1d0"];
        return {
          ...base,
          kind: "petal",
          size: near ? rand(10, 15.5) : rand(6, 9.5),
          vy: near ? rand(30, 50) : rand(18, 32),
          vx: near ? rand(16, 32) : rand(10, 21),
          alpha: near ? rand(0.68, 0.9) : rand(0.38, 0.6),
          fill: near ? fills[Math.floor(Math.random() * 2)] : fills[2],
        };
      }
      if (theme === "sora") {
        const isBubble = Math.random() < 0.6;
        return {
          ...base,
          kind: isBubble ? "bubble" : "bokeh",
          size: isBubble ? (near ? rand(8, 15) : rand(4.5, 8)) : rand(14, 28),
          vy: isBubble ? -(near ? rand(20, 34) : rand(12, 22)) : -rand(7, 15),
          vx: rand(-6, 8),
          alpha: isBubble ? (near ? rand(0.38, 0.62) : rand(0.22, 0.4)) : rand(0.2, 0.36),
          fill: Math.random() < 0.68 ? "#6ec1ea" : "#f2cf78",
        };
      }
      if (theme === "yuki") {
        const isCrystal = near && Math.random() < 0.45;
        return {
          ...base,
          kind: isCrystal ? "crystal" : "snow",
          size: isCrystal ? rand(6.2, 9.2) : (near ? rand(4.2, 7) : rand(2.2, 4)),
          vy: isCrystal ? rand(24, 38) : (near ? rand(28, 46) : rand(16, 28)),
          vx: rand(-7, 10),
          alpha: near ? rand(0.68, 0.92) : rand(0.35, 0.58),
        };
      }
      return {
        ...base,
        kind: "star",
        y: rand(12, height * 0.92),
        size: near ? rand(1.9, 3.1) : rand(1.0, 2.0),
        twinkleSpeed: rand(1.2, 2.8),
        alpha: near ? rand(0.6, 0.95) : rand(0.34, 0.64),
        glint: near && Math.random() < 0.58,
        tint: Math.random() < 0.68 ? "#e2f0ff" : (Math.random() < 0.5 ? "#8be3d4" : "#f6da92"),
      };
    }

    function seedParticles(theme) {
      currentTheme = theme;
      const count = targetCount(theme);
      particles = Array.from({ length: count }, () => spawnParticle(theme, true));
      trails = [];
      shootingStar = null;
      nextMeteorAt = performance.now() + rand(2200, 4800);
      themeFadeStart = performance.now();
    }

    function drawPetal(p, alpha) {
      const s = p.size;
      const flip = 0.4 + 0.6 * Math.abs(Math.cos(p.flipPhase));
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.scale(1, flip);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.fill;
      ctx.beginPath();
      ctx.moveTo(0, s * 0.85);
      ctx.bezierCurveTo(-s * 0.85, s * 0.3, -s * 0.78, -s * 0.75, -s * 0.22, -s * 0.9);
      ctx.lineTo(0, -s * 0.55);
      ctx.lineTo(s * 0.22, -s * 0.9);
      ctx.bezierCurveTo(s * 0.78, -s * 0.75, s * 0.85, s * 0.3, 0, s * 0.85);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(0, s * 0.55);
      ctx.quadraticCurveTo(-s * 0.14, 0, -s * 0.1, -s * 0.45);
      ctx.stroke();
      ctx.restore();
    }

    function drawLeaf(p, alpha) {
      const s = p.size;
      const flip = 0.46 + 0.54 * Math.abs(Math.cos(p.flipPhase));
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.scale(1, flip);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.hue;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.bezierCurveTo(s * 0.62, -s * 0.35, s * 0.55, s * 0.55, 0, s);
      ctx.bezierCurveTo(-s * 0.55, s * 0.55, -s * 0.62, -s * 0.35, 0, -s);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.72);
      ctx.lineTo(0, s * 0.78);
      ctx.stroke();
      ctx.restore();
    }

    function drawSoftCircle(x, y, r, color, alpha, ring) {
      ctx.save();
      ctx.globalAlpha = alpha;
      if (ring) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.82)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, r * 0.68, -Math.PI * 0.88, -Math.PI * 0.38);
        ctx.stroke();
        ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
        ctx.beginPath();
        ctx.arc(x + r * 0.34, y + r * 0.34, Math.max(1, r * 0.13), 0, Math.PI * 2);
        ctx.fill();
      } else {
        const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, color);
        grad.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function drawSnowflake(p, alpha) {
      const r = p.size * (p.near ? 1.55 : 1.3);
      ctx.save();
      ctx.globalAlpha = alpha;
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      grad.addColorStop(0, "rgba(255, 255, 255, 0.98)");
      grad.addColorStop(0.5, "rgba(132, 168, 214, 0.78)");
      grad.addColorStop(1, "rgba(132, 168, 214, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function drawCrystalSnow(p, alpha) {
      const r = p.size;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.globalAlpha = alpha;
      ctx.lineCap = "round";
      for (const [stroke, widthPx] of [["rgba(127, 164, 212, 0.78)", 1.9], ["rgba(255, 255, 255, 0.96)", 1.05]]) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = widthPx;
        ctx.beginPath();
        for (let arm = 0; arm < 6; arm++) {
          const theta = (arm * Math.PI) / 3;
          const cos = Math.cos(theta);
          const sin = Math.sin(theta);
          ctx.moveTo(0, 0);
          ctx.lineTo(cos * r, sin * r);
          const bx = cos * r * 0.56;
          const by = sin * r * 0.56;
          const twig = r * 0.34;
          for (const offset of [-0.6, 0.6]) {
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + Math.cos(theta + offset) * twig, by + Math.sin(theta + offset) * twig);
          }
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawStar(p, alpha) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.tint;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      if (p.glint) {
        const arm = p.size * 3.8;
        ctx.strokeStyle = p.tint;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(p.x - arm, p.y);
        ctx.lineTo(p.x + arm, p.y);
        ctx.moveTo(p.x, p.y - arm);
        ctx.lineTo(p.x, p.y + arm);
        ctx.stroke();
      }
      ctx.restore();
    }

    function pushTrail(x, y) {
      if (!fine || !atmosphereActive() || document.hidden) return;
      const dx = x - lastTrailX;
      const dy = y - lastTrailY;
      if (dx * dx + dy * dy < 484) return;
      lastTrailX = x;
      lastTrailY = y;
      const palette = TRAIL_COLORS[currentTheme] || TRAIL_COLORS.wakaba;
      trails.push({
        x: x + rand(-4, 4),
        y: y + rand(-4, 4),
        vx: rand(-14, 14),
        vy: rand(12, 32),
        size: rand(2.2, 3.8),
        life: 0,
        maxLife: 0.55,
        color: palette[Math.floor(Math.random() * palette.length)],
      });
      if (trails.length > 28) trails.shift();
    }

    function tick(now) {
      rafId = 0;
      if (!atmosphereActive() || document.hidden) return;
      const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.05) : 0.016;
      lastTime = now;
      const elapsed = now / 1000;
      const themeFade = clamp((now - themeFadeStart) / 450, 0, 1);

      pointer.windX *= Math.pow(0.92, dt * 60);
      pointer.windY *= Math.pow(0.92, dt * 60);

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (p.kind === "star") {
          const twinkle = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(elapsed * p.twinkleSpeed + p.phase));
          const alpha = p.alpha * twinkle * readingAlpha(p.x) * themeFade;
          drawStar(p, alpha);
          continue;
        }

        let breezeX = 0;
        let breezeY = 0;
        if (fine) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < 44100) {
            const influence = 1 - Math.sqrt(distSq) / 210;
            breezeX = pointer.windX * influence * 3.4;
            breezeY = pointer.windY * influence * 2.1;
          }
        }

        const sway = Math.sin(elapsed * p.swayFreq + p.phase) * p.swayAmp;
        p.x += (p.vx + sway * 0.45 + breezeX) * dt;
        p.y += (p.vy + breezeY) * dt;
        p.angle += p.spin * dt;
        p.flipPhase += p.flipSpeed * dt;

        const outBottom = p.vy >= 0 && p.y > height + 40;
        const outTop = p.vy < 0 && p.y < -40;
        const outSide = p.x < -64 || p.x > width + 64;
        if (outBottom || outTop || outSide) {
          particles[i] = spawnParticle(currentTheme, false);
          continue;
        }

        const edgeFade = p.vy >= 0
          ? clamp((height + 10 - p.y) / 90, 0, 1) * clamp((p.y + 20) / 50, 0, 1)
          : clamp((p.y + 10) / 90, 0, 1) * clamp((height + 20 - p.y) / 50, 0, 1);
        const alpha = p.alpha * edgeFade * readingAlpha(p.x) * themeFade;
        if (alpha <= 0.01) continue;

        if (p.kind === "petal") {
          drawPetal(p, alpha);
        } else if (p.kind === "leaf") {
          drawLeaf(p, alpha);
        } else if (p.kind === "crystal") {
          drawCrystalSnow(p, alpha);
        } else if (p.kind === "snow") {
          drawSnowflake(p, alpha);
        } else if (p.kind === "bubble") {
          drawSoftCircle(p.x, p.y, p.size, p.fill, alpha, true);
        } else {
          drawSoftCircle(p.x, p.y, p.size * 1.6, p.hue || p.fill, alpha, false);
        }
      }

      if (currentTheme === "hoshizora") {
        if (!shootingStar && now >= nextMeteorAt) {
          shootingStar = {
            x: rand(width * 0.2, width * 0.9),
            y: rand(height * 0.06, height * 0.34),
            vx: -rand(500, 700),
            vy: rand(210, 300),
            life: 0,
            maxLife: rand(0.65, 0.95),
          };
          nextMeteorAt = now + rand(4200, 8200);
        }
        if (shootingStar) {
          shootingStar.life += dt;
          shootingStar.x += shootingStar.vx * dt;
          shootingStar.y += shootingStar.vy * dt;
          const progress = shootingStar.life / shootingStar.maxLife;
          if (progress >= 1) {
            shootingStar = null;
          } else {
            const tailX = shootingStar.x - shootingStar.vx * 0.16;
            const tailY = shootingStar.y - shootingStar.vy * 0.16;
            const fade = Math.sin(progress * Math.PI) * 0.88 * themeFade;
            const grad = ctx.createLinearGradient(shootingStar.x, shootingStar.y, tailX, tailY);
            grad.addColorStop(0, "rgba(255, 240, 194, 0.98)");
            grad.addColorStop(0.32, "rgba(107, 196, 181, 0.72)");
            grad.addColorStop(1, "rgba(107, 196, 181, 0)");
            ctx.save();
            ctx.globalAlpha = fade;
            ctx.strokeStyle = grad;
            ctx.lineWidth = 2.1;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(shootingStar.x, shootingStar.y);
            ctx.lineTo(tailX, tailY);
            ctx.stroke();
            ctx.fillStyle = "rgba(255, 247, 224, 0.98)";
            ctx.beginPath();
            ctx.arc(shootingStar.x, shootingStar.y, 2.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }
      }

      for (let i = trails.length - 1; i >= 0; i--) {
        const m = trails[i];
        m.life += dt;
        if (m.life >= m.maxLife) {
          trails.splice(i, 1);
          continue;
        }
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        const lifeFade = 1 - m.life / m.maxLife;
        const r = m.size * (0.55 + 0.45 * lifeFade);
        ctx.save();
        ctx.globalAlpha = lifeFade * 0.72;
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.moveTo(m.x, m.y - r);
        ctx.lineTo(m.x + r * 0.72, m.y);
        ctx.lineTo(m.x, m.y + r);
        ctx.lineTo(m.x - r * 0.72, m.y);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      rafId = requestAnimationFrame(tick);
    }

    /* ---------- 可爱 Galgame 主题指针（联动开关，输入框/iframe 自动恢复系统光标） ---------- */
    let setCursorEnabled = () => {};
    if (fine) {
      const SVG_NS = "http://www.w3.org/2000/svg";
      const halo = document.createElement("div");
      halo.className = "fx-cursor-halo";
      halo.setAttribute("aria-hidden", "true");

      const arrow = document.createElement("div");
      arrow.className = "fx-cursor-arrow";
      arrow.setAttribute("aria-hidden", "true");

      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", "0 0 28 28");

      const body = document.createElementNS(SVG_NS, "path");
      body.setAttribute("class", "fx-cursor-body");
      body.setAttribute("d", "M3 2.5 L20.5 11.2 L12.8 13.6 L9.8 21.8 Z");

      const gem = document.createElementNS(SVG_NS, "path");
      gem.setAttribute("class", "fx-cursor-gem");
      gem.setAttribute("d", "M9.6 8.3 L10.7 10.6 L13 11.7 L10.7 12.8 L9.6 15.1 L8.5 12.8 L6.2 11.7 L8.5 10.6 Z");

      const sparkle = document.createElementNS(SVG_NS, "path");
      sparkle.setAttribute("class", "fx-cursor-sparkle");
      sparkle.setAttribute("d", "M21 15.5 L22.1 18.2 L24.8 19.3 L22.1 20.4 L21 23.1 L19.9 20.4 L17.2 19.3 L19.9 18.2 Z");

      svg.append(body, gem, sparkle);
      arrow.append(svg);
      document.body.append(halo, arrow);

      const NATIVE_CURSOR_SELECTOR =
        'input:not([type="radio"]):not([type="checkbox"]):not([type="button"]):not([type="submit"]), textarea, select, [contenteditable="true"], iframe, dialog:modal';
      const HOVER_TARGET_SELECTOR =
        'a, button, label, summary, [role="button"], .phase-card, .work-card, .pool-card, .theme-chip, .awards-tab, .awards-stage-tab, .awards-banner, .awards-spoiler, .awards-note-pill, .bl-select, .bl-card';

      let cursorActive = false;
      let cursorVisible = false;
      let haloX = innerWidth / 2;
      let haloY = innerHeight / 2;
      let targetX = haloX;
      let targetY = haloY;
      let haloFrame = 0;

      const hideCursor = () => {
        cursorVisible = false;
        arrow.classList.remove("is-visible", "is-hover", "is-down");
        halo.classList.remove("is-visible", "is-hover", "is-down");
        if (haloFrame) {
          cancelAnimationFrame(haloFrame);
          haloFrame = 0;
        }
      };

      const stepHalo = () => {
        haloFrame = 0;
        if (!cursorActive || !cursorVisible) return;
        haloX += (targetX - haloX) * 0.24;
        haloY += (targetY - haloY) * 0.24;
        halo.style.transform = `translate3d(${haloX.toFixed(1)}px, ${haloY.toFixed(1)}px, 0)`;
        if (Math.abs(targetX - haloX) > 0.2 || Math.abs(targetY - haloY) > 0.2) {
          haloFrame = requestAnimationFrame(stepHalo);
        }
      };

      setCursorEnabled = (nextEnabled) => {
        cursorActive = Boolean(nextEnabled);
        document.documentElement.classList.toggle("has-gal-cursor", cursorActive);
        if (!cursorActive) hideCursor();
      };

      addEventListener("pointermove", (event) => {
        if (!cursorActive || event.pointerType !== "mouse") return;
        const target = event.target instanceof Element ? event.target : null;
        if (target && target.closest(NATIVE_CURSOR_SELECTOR)) {
          hideCursor();
          return;
        }
        targetX = event.clientX;
        targetY = event.clientY;
        pushTrail(targetX, targetY);
        if (!cursorVisible) {
          haloX = targetX;
          haloY = targetY;
          halo.style.transform = `translate3d(${haloX.toFixed(1)}px, ${haloY.toFixed(1)}px, 0)`;
          cursorVisible = true;
          arrow.classList.add("is-visible");
          halo.classList.add("is-visible");
        }
        arrow.style.transform = `translate3d(${targetX - 2}px, ${targetY - 2}px, 0)`;
        const interactive = Boolean(target && target.closest(HOVER_TARGET_SELECTOR));
        arrow.classList.toggle("is-hover", interactive);
        halo.classList.toggle("is-hover", interactive);
        if (!haloFrame) haloFrame = requestAnimationFrame(stepHalo);
      }, { passive: true });

      addEventListener("pointerdown", (event) => {
        if (!cursorActive || event.pointerType !== "mouse") return;
        const target = event.target instanceof Element ? event.target : null;
        if (target && target.closest(NATIVE_CURSOR_SELECTOR)) return;
        arrow.classList.add("is-down");
        halo.classList.add("is-down");
      }, { passive: true });

      addEventListener("pointerup", () => {
        arrow.classList.remove("is-down");
        halo.classList.remove("is-down");
      }, { passive: true });

      document.documentElement.addEventListener("mouseleave", hideCursor);
      addEventListener("blur", hideCursor);
    }

    function atmosphereActive() {
      return enabled && !reduce.matches;
    }

    function syncAtmosphereUI() {
      const active = atmosphereActive();
      toggle.setAttribute("aria-pressed", active ? "true" : "false");
      const label = enabled ? "关闭氛围特效与可爱指针" : "开启氛围特效与可爱指针";
      toggle.setAttribute("aria-label", label);
      toggle.setAttribute("title", label);
      canvas.classList.toggle("is-off", !active);
      setCursorEnabled(active);
    }

    function startLoop() {
      if (!atmosphereActive() || document.hidden || rafId) return;
      lastTime = 0;
      rafId = requestAnimationFrame(tick);
    }

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (!atmosphereActive()) {
        trails = [];
        ctx.clearRect(0, 0, width, height);
      }
    }

    toggle.addEventListener("click", () => {
      enabled = !enabled;
      try {
        localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
      } catch {
        // Ignore storage errors in restricted contexts.
      }
      syncAtmosphereUI();
      if (enabled) {
        seedParticles(document.documentElement.dataset.theme || "wakaba");
        startLoop();
      } else {
        stopLoop();
      }
    });

    addEventListener("resize", () => {
      resizeCanvas();
      seedParticles(currentTheme);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    });
    reduce.addEventListener("change", () => {
      syncAtmosphereUI();
      if (atmosphereActive()) startLoop();
      else stopLoop();
    });
    document.addEventListener("yanqi:themechange", (event) => {
      const next = (event.detail && event.detail.theme) || document.documentElement.dataset.theme || "wakaba";
      seedParticles(next);
      startLoop();
    });

    resizeCanvas();
    seedParticles(currentTheme);
    syncAtmosphereUI();
    startLoop();
  }

  setupAtmosphere();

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
