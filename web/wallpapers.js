"use strict";

(() => {
  const hero = document.querySelector(".event-hero");
  if (!hero) return;

  const wallpapers = [
    { src: "/wallpaper.webp", title: "Re:LieF" },
    { src: "/wallpapers/white-album-2.webp", title: "白色相簿 2" },
    { src: "/wallpapers/atri.webp", title: "ATRI" },
    { src: "/wallpapers/summer-pockets.webp", title: "Summer Pockets" },
  ];
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const art = hero.querySelector(".event-art");
  const credit = hero.querySelector(".wallpaper-credit");
  const toggle = hero.querySelector(".wallpaper-toggle");
  const [pauseIcon, playIcon] = toggle.children;
  let active = art.querySelector("img");
  let nextIndex = 1;
  let paused = reducedMotion.matches;
  let switching = false;
  let dissolve;
  let timer;

  function canRotate() {
    return !paused && !document.hidden && !hero.closest("[hidden]");
  }

  function schedule() {
    clearTimeout(timer);
    if (canRotate() && !switching) timer = setTimeout(advance, 8000);
  }

  async function advance() {
    if (!canRotate()) return;
    switching = true;
    const wallpaper = wallpapers[nextIndex];
    nextIndex = (nextIndex + 1) % wallpapers.length;
    const image = new Image();
    image.alt = "";
    image.src = wallpaper.src;
    try {
      await image.decode();
      if (!canRotate()) return;
      image.classList.add("is-dissolving");
      art.append(image);
      if (!reducedMotion.matches) {
        // Leave the previous image opaque so the hero background never flashes through.
        dissolve = image.animate(
          [{ opacity: 0, scale: "1.09" }, { opacity: 1, scale: "1.05" }],
          { duration: 860, easing: "cubic-bezier(.22, 1, .36, 1)" },
        );
        await dissolve.finished;
      }
      active.remove();
      image.classList.remove("is-dissolving");
      active = image;
      credit.textContent = `壁纸 · ${wallpaper.title}`;
    } catch {
      image.remove();
    } finally {
      dissolve = undefined;
      switching = false;
      schedule();
    }
  }

  function setPaused(value) {
    paused = value;
    toggle.setAttribute("aria-label", paused ? "开始壁纸轮换" : "暂停壁纸轮换");
    pauseIcon.hidden = paused;
    playIcon.hidden = !paused;
    schedule();
  }

  toggle.hidden = false;
  toggle.addEventListener("click", () => setPaused(!paused));
  reducedMotion.addEventListener("change", ({ matches }) => {
    if (matches) dissolve?.finish();
    setPaused(matches);
  });
  document.addEventListener("visibilitychange", schedule);
  document.addEventListener("yanqi:viewchange", schedule);
  setPaused(paused);
})();
