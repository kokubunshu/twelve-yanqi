"use strict";

const POSTER_THEMES = {
  wakaba: {
    label: "青叶日和",
    backdrop: "#f7f9f4",
    washTop: "rgba(164, 207, 228, .28)",
    washTopZero: "rgba(164, 207, 228, 0)",
    washBottom: "rgba(253, 240, 212, .62)",
    washBottomZero: "rgba(253, 240, 212, 0)",
    headerBg: "#ffffff",
    headerBorder: "#d6e2d5",
    headerInnerFrame: "rgba(45, 106, 79, .20)",
    ink: "#1e2b24",
    muted: "#5b6f64",
    accent: "#2d6a4f",
    secondaryAccent: "#d8a33e",
    triBar: ["#2d6a4f", "#d8a33e", "#d96b78"],
    accentSurface: "#e6f2ea",
    accentLine: "#9bc5a8",
    chibiBg: "#fdf6e4",
    chibiBorder: "#e6ecd8",
    cardBase: "#15252b",
    cardEndBangumi: "#4f7261",
    cardEndVndb: "#3e647d",
    cardBorder: "rgba(21, 37, 43, .14)",
    cardShadeRgb: "14, 27, 33",
    cardStripe: "rgba(244, 239, 217, .18)",
    badgeBg: "rgba(14, 27, 33, .66)",
    badgeBorder: "rgba(255, 255, 255, .28)",
    badgeText: "#f6df98",
    bangumiBar: "#f4a4b0",
    bangumiText: "#ffe0e5",
    vndbBar: "#8ad0ec",
    vndbText: "#d2f0ff",
    cardTitle: "#fffef9",
    cardShadow: "rgba(10, 20, 24, .65)",
  },
  sakura: {
    label: "樱吹雪",
    backdrop: "#fdf7f8",
    washTop: "rgba(235, 174, 190, .28)",
    washTopZero: "rgba(235, 174, 190, 0)",
    washBottom: "rgba(248, 224, 190, .52)",
    washBottomZero: "rgba(248, 224, 190, 0)",
    headerBg: "#ffffff",
    headerBorder: "#ead4da",
    headerInnerFrame: "rgba(185, 75, 99, .20)",
    ink: "#2c1e24",
    muted: "#755764",
    accent: "#b94b63",
    secondaryAccent: "#d49b4b",
    triBar: ["#b94b63", "#d49b4b", "#e3869b"],
    accentSurface: "#fcebf0",
    accentLine: "#e4b2bf",
    chibiBg: "#fdf1f4",
    chibiBorder: "#efd5dd",
    cardBase: "#261620",
    cardEndBangumi: "#753c4d",
    cardEndVndb: "#50466b",
    cardBorder: "rgba(38, 22, 32, .16)",
    cardShadeRgb: "28, 14, 22",
    cardStripe: "rgba(250, 232, 236, .18)",
    badgeBg: "rgba(28, 14, 22, .68)",
    badgeBorder: "rgba(255, 240, 244, .28)",
    badgeText: "#f6d79a",
    bangumiBar: "#f59fb2",
    bangumiText: "#ffe2e9",
    vndbBar: "#9cc9ec",
    vndbText: "#daf0ff",
    cardTitle: "#fff9fb",
    cardShadow: "rgba(24, 10, 18, .68)",
  },
  sora: {
    label: "海风夏空",
    backdrop: "#f3f9fc",
    washTop: "rgba(130, 196, 230, .28)",
    washTopZero: "rgba(130, 196, 230, 0)",
    washBottom: "rgba(250, 232, 188, .50)",
    washBottomZero: "rgba(250, 232, 188, 0)",
    headerBg: "#ffffff",
    headerBorder: "#cde0eb",
    headerInnerFrame: "rgba(31, 107, 148, .20)",
    ink: "#172733",
    muted: "#4d6778",
    accent: "#1f6b94",
    secondaryAccent: "#dfaa4b",
    triBar: ["#1f6b94", "#dfaa4b", "#56a8cf"],
    accentSurface: "#e5f3fa",
    accentLine: "#9ecae0",
    chibiBg: "#eef7fc",
    chibiBorder: "#cfe3ee",
    cardBase: "#122330",
    cardEndBangumi: "#4e627a",
    cardEndVndb: "#2a5d80",
    cardBorder: "rgba(18, 35, 48, .16)",
    cardShadeRgb: "12, 26, 38",
    cardStripe: "rgba(232, 245, 252, .18)",
    badgeBg: "rgba(12, 26, 38, .68)",
    badgeBorder: "rgba(235, 248, 255, .28)",
    badgeText: "#f7de9a",
    bangumiBar: "#f4a4b2",
    bangumiText: "#ffe2e7",
    vndbBar: "#84d2f2",
    vndbText: "#d5f3ff",
    cardTitle: "#f9fdff",
    cardShadow: "rgba(8, 20, 30, .68)",
  },
  yuki: {
    label: "白雪冬夜",
    backdrop: "#f5f7fa",
    washTop: "rgba(176, 198, 224, .28)",
    washTopZero: "rgba(176, 198, 224, 0)",
    washBottom: "rgba(226, 234, 245, .58)",
    washBottomZero: "rgba(226, 234, 245, 0)",
    headerBg: "#ffffff",
    headerBorder: "#cfd9e6",
    headerInnerFrame: "rgba(59, 83, 117, .22)",
    ink: "#1c2430",
    muted: "#58677a",
    accent: "#3b5375",
    secondaryAccent: "#a63d50",
    triBar: ["#3b5375", "#a63d50", "#8da4c4"],
    accentSurface: "#e9eff7",
    accentLine: "#b3c3d8",
    chibiBg: "#edf2f8",
    chibiBorder: "#cfd9e6",
    cardBase: "#18202d",
    cardEndBangumi: "#5c4558",
    cardEndVndb: "#3c5878",
    cardBorder: "rgba(24, 32, 45, .16)",
    cardShadeRgb: "18, 24, 36",
    cardStripe: "rgba(234, 240, 248, .17)",
    badgeBg: "rgba(18, 24, 36, .70)",
    badgeBorder: "rgba(238, 244, 252, .28)",
    badgeText: "#f4d998",
    bangumiBar: "#ec96a6",
    bangumiText: "#ffe0e6",
    vndbBar: "#92c8eb",
    vndbText: "#daf0ff",
    cardTitle: "#fafcff",
    cardShadow: "rgba(12, 16, 26, .68)",
  },
  hoshizora: {
    label: "星夜剧场",
    backdrop: "#111622",
    washTop: "rgba(107, 196, 181, .15)",
    washTopZero: "rgba(107, 196, 181, 0)",
    washBottom: "rgba(232, 195, 115, .12)",
    washBottomZero: "rgba(232, 195, 115, 0)",
    headerBg: "#1a2336",
    headerBorder: "#2e3d5a",
    headerInnerFrame: "rgba(107, 196, 181, .28)",
    ink: "#edf1f8",
    muted: "#9aa9c4",
    accent: "#6bc4b5",
    secondaryAccent: "#e8c373",
    triBar: ["#6bc4b5", "#e8c373", "#e88b9c"],
    accentSurface: "rgba(107, 196, 181, .14)",
    accentLine: "rgba(107, 196, 181, .42)",
    chibiBg: "#222d44",
    chibiBorder: "#3a4c6e",
    cardBase: "#0c1220",
    cardEndBangumi: "#3c293e",
    cardEndVndb: "#1d3852",
    cardBorder: "#2e3d5a",
    cardShadeRgb: "8, 12, 24",
    cardStripe: "rgba(232, 195, 115, .14)",
    badgeBg: "rgba(12, 18, 32, .78)",
    badgeBorder: "rgba(232, 195, 115, .42)",
    badgeText: "#e8c373",
    bangumiBar: "#e88b9c",
    bangumiText: "#ffdbe2",
    vndbBar: "#6bc4b5",
    vndbText: "#cbf5ee",
    cardTitle: "#f2f5fb",
    cardShadow: "rgba(4, 8, 16, .80)",
  },
};

function resolvePosterTheme() {
  const key = typeof document !== "undefined" ? document.documentElement?.dataset?.theme : "";
  return POSTER_THEMES[key] || POSTER_THEMES.wakaba;
}

async function renderNominationPoster(works, accountName, signal) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const theme = resolvePosterTheme();
  const displayFontFamily = '"Noto Serif SC", "Source Han Serif SC", "Noto Serif CJK SC", "Hiragino Mincho ProN", "Yu Mincho", "STZhongsong", "STSong", "Songti SC", Georgia, serif';
  const fontFamily = '"Noto Sans SC", "Source Han Sans SC", "Hiragino Sans", "PingFang SC", "Yu Gothic", "Microsoft YaHei UI", sans-serif';

  async function loadArt(src) {
    if (signal?.aborted) return null;
    const img = new Image();
    const cancel = () => img.removeAttribute("src");
    signal?.addEventListener("abort", cancel, { once: true });
    img.src = src;
    try {
      await img.decode();
      return img;
    } catch {
      return null;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  async function workArt() {
    const images = [];
    for (let index = 0; index < works.length; index += 4) {
      if (signal?.aborted) break;
      const batch = works.slice(index, index + 4);
      images.push(...await Promise.all(batch.map((work) => loadArt("/api/nomination/draft/" + work.id + "/artwork"))));
    }
    return images;
  }

  const [logo, chibi, artwork] = await Promise.all([
    loadArt("/poster-emblem.png"),
    loadArt("/chibi/chibi-127.webp"),
    workArt(),
    document.fonts?.ready?.catch(() => undefined),
  ]);
  if (signal?.aborted) throw new DOMException("Preview cancelled", "AbortError");

  function font(size, weight = 400, family = fontFamily) {
    ctx.font = weight + " " + size + "px " + family;
  }

  function text(value, x, y, size, weight, color = theme.ink, family = fontFamily) {
    font(size, weight, family);
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  function panel(x, y, width, height, radius, color, outline, lineWidth = 1.5) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, width, height, radius);
    else ctx.rect(x, y, width, height);
    if (color) {
      ctx.fillStyle = color;
      ctx.fill();
    }
    if (outline) {
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = outline;
      ctx.stroke();
    }
  }

  function cover(context, image, x, y, width, height) {
    const factor = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const imageWidth = image.naturalWidth * factor;
    const imageHeight = image.naturalHeight * factor;
    context.drawImage(image, x + (width - imageWidth) / 2, y + (height - imageHeight) * .34, imageWidth, imageHeight);
  }

  function drawArtwork(image, x, y, width, height) {
    if (image.naturalWidth / image.naturalHeight >= 1.35) {
      cover(ctx, image, x, y, width, height);
      return;
    }
    ctx.save();
    ctx.filter = "blur(15px)";
    cover(ctx, image, x - 18, y - 18, width + 36, height + 36);
    ctx.restore();

    // Keep the sharper portrait crop on the right, blended into its own backdrop.
    const layer = document.createElement("canvas");
    layer.width = width;
    layer.height = height;
    const layerContext = layer.getContext("2d");
    cover(layerContext, image, width * .4, 0, width * .6, height);
    layerContext.globalCompositeOperation = "destination-in";
    const blend = layerContext.createLinearGradient(width * .4, 0, width * .64, 0);
    blend.addColorStop(0, "transparent");
    blend.addColorStop(1, "#000");
    layerContext.fillStyle = blend;
    layerContext.fillRect(0, 0, width, height);
    ctx.drawImage(layer, x, y);
  }

  function wrapTitle(title) {
    const normalized = title.replace(/\s+/g, " ").trim();
    const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;
    const chunks = segmenter ? Array.from(segmenter.segment(normalized), ({ segment }) => segment) : Array.from(normalized);
    const lines = [];
    let line = "";
    for (const unit of chunks.flatMap((chunk) => ctx.measureText(chunk).width > 820 ? Array.from(chunk) : [chunk])) {
      if (line && ctx.measureText(line + unit).width > 820) {
        lines.push(line.trimEnd());
        line = "";
      }
      line = line ? line + unit : unit.trimStart();
    }
    if (line) lines.push(line.trimEnd());
    return lines;
  }

  const titleSize = works.length > 8 ? 36 : 40;
  const lineHeight = titleSize + 12;
  const baseHeight = works.length > 8 ? 196 : works.length > 4 ? 212 : 232;
  font(titleSize, 700, displayFontFamily);
  const rows = works.map((work, index) => {
    const lines = wrapTitle(work.title);
    return { work, lines, image: artwork[index], height: Math.max(baseHeight, 98 + lines.length * lineHeight) };
  });

  const width = 1080;
  const listTop = 278;
  const gap = 14;
  const listHeight = rows.reduce((height, row) => height + row.height, 0) + Math.max(0, rows.length - 1) * gap;
  const height = listTop + listHeight + 92;
  const scale = Math.min(1, 4000 / height);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.scale(scale, scale);

  // Theme-adapted editorial backdrop with ambient top & bottom washes.
  ctx.fillStyle = theme.backdrop;
  ctx.fillRect(0, 0, width, height);

  const topWash = ctx.createRadialGradient(width * .92, 60, 20, width * .92, 60, 560);
  topWash.addColorStop(0, theme.washTop);
  topWash.addColorStop(1, theme.washTopZero);
  ctx.fillStyle = topWash;
  ctx.fillRect(0, 0, width, height);

  const bottomWash = ctx.createRadialGradient(90, height - 80, 20, 90, height - 80, 540);
  bottomWash.addColorStop(0, theme.washBottom);
  bottomWash.addColorStop(1, theme.washBottomZero);
  ctx.fillStyle = bottomWash;
  ctx.fillRect(0, 0, width, height);

  // Header card with tri-tone Japanese accent bar and crisp double-line inner frame.
  ctx.save();
  panel(48, 38, 984, 178, 14, theme.headerBg, theme.headerBorder, 1.5);
  ctx.clip();
  ctx.fillStyle = theme.triBar[0];
  ctx.fillRect(48, 38, 420, 5);
  ctx.fillStyle = theme.triBar[1];
  ctx.fillRect(468, 38, 280, 5);
  ctx.fillStyle = theme.triBar[2];
  ctx.fillRect(748, 38, 284, 5);
  ctx.restore();

  panel(58, 52, 964, 154, 8, null, theme.headerInnerFrame, 1);

  if (logo) ctx.drawImage(logo, 76, 65, 62, 62);
  text("十二盐器", 152, 92, 28, 700, theme.accent, displayFontFamily);
  text("盐城工学院视觉小说同好会", 153, 117, 18, 500, theme.muted, fontFamily);

  const heading = "我的提名名单";
  text(heading, 76, 184, 48, 700, theme.ink, displayFontFamily);
  font(48, 700, displayFontFamily);
  const headingWidth = ctx.measureText(heading).width;

  const name = accountName?.replace(/\s+/g, " ").trim();
  if (name) {
    const pillX = 76 + headingWidth + 22;
    const maxPillWidth = 824 - pillX;
    if (maxPillWidth >= 120) {
      const label = "提名者 · " + name;
      font(19, 600, fontFamily);
      let visibleLabel = label;
      const maxTextWidth = maxPillWidth - 32;
      if (ctx.measureText(label).width > maxTextWidth) {
        visibleLabel = "";
        const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;
        const characters = segmenter ? Array.from(segmenter.segment(label), ({ segment }) => segment) : Array.from(label);
        for (const character of characters) {
          if (ctx.measureText(visibleLabel + character + "…").width > maxTextWidth) break;
          visibleLabel += character;
        }
        visibleLabel = visibleLabel.trimEnd() + "…";
      }
      const pillWidth = Math.min(maxPillWidth, ctx.measureText(visibleLabel).width + 32);
      panel(pillX, 150, pillWidth, 36, 18, theme.accentSurface, theme.accentLine, 1.5);
      text(visibleLabel, pillX + 16, 175, 19, 600, theme.accent, fontFamily);
    }
  }

  if (chibi) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(928, 129, 66, 0, Math.PI * 2);
    ctx.fillStyle = theme.chibiBg;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme.chibiBorder;
    ctx.stroke();
    ctx.restore();
    ctx.drawImage(chibi, 860, 59, 136, 136);
  }

  // Section header & count pill.
  text("提名作品", 52, 254, 26, 700, theme.ink, displayFontFamily);
  panel(170, 243, 38, 3, 1.5, theme.accent);
  panel(214, 243, 18, 3, 1.5, theme.secondaryAccent);

  const countText = works.length + " 部";
  font(20, 600, fontFamily);
  const countWidth = ctx.measureText(countText).width + 30;
  panel(1032 - countWidth, 227, countWidth, 34, 17, theme.accentSurface, theme.accentLine, 1.5);
  ctx.textAlign = "right";
  text(countText, 1032 - 15, 251, 20, 600, theme.accent, fontFamily);
  ctx.textAlign = "left";

  let y = listTop;
  for (let index = 0; index < rows.length; index++) {
    const { work, lines, image, height: rowHeight } = rows[index];
    const isBangumi = work.source === "bangumi";

    ctx.save();
    const tint = ctx.createLinearGradient(48, y + rowHeight, 1032, y);
    tint.addColorStop(0, theme.cardBase);
    tint.addColorStop(1, isBangumi ? theme.cardEndBangumi : theme.cardEndVndb);
    panel(48, y, 984, rowHeight, 12, tint);
    ctx.clip();

    if (image) {
      drawArtwork(image, 48, y, 984, rowHeight);
    } else {
      ctx.strokeStyle = theme.cardStripe;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let line = 0; line < 4; line++) {
        const x = 790 + line * 42;
        ctx.moveTo(x, y);
        ctx.lineTo(x - rowHeight * .55, y + rowHeight);
      }
      ctx.stroke();
    }

    const sideShade = ctx.createLinearGradient(48, 0, 1032, 0);
    sideShade.addColorStop(0, "rgba(" + theme.cardShadeRgb + ", .90)");
    sideShade.addColorStop(.46, "rgba(" + theme.cardShadeRgb + ", .46)");
    sideShade.addColorStop(1, "rgba(" + theme.cardShadeRgb + ", .06)");
    const bottomShade = ctx.createLinearGradient(0, y, 0, y + rowHeight);
    bottomShade.addColorStop(0, "rgba(" + theme.cardShadeRgb + ", 0)");
    bottomShade.addColorStop(.44, "rgba(" + theme.cardShadeRgb + ", .08)");
    bottomShade.addColorStop(1, "rgba(" + theme.cardShadeRgb + ", .95)");
    for (const shade of [sideShade, bottomShade]) {
      ctx.fillStyle = shade;
      ctx.fillRect(48, y, 984, rowHeight);
    }

    // Clean numbered badge (01–12).
    const ordinal = String(index + 1).padStart(2, "0");
    panel(954, y + 18, 58, 28, 7, theme.badgeBg, theme.badgeBorder, 1.25);
    ctx.textAlign = "center";
    text(ordinal, 983, y + 38, 16, 700, theme.badgeText, fontFamily);
    ctx.textAlign = "left";

    const titleTop = y + rowHeight - 28 - Math.max(0, lines.length - 1) * lineHeight;
    const source = (isBangumi ? "Bangumi" : "VNDB") + " · " + work.source_id;
    const barColor = isBangumi ? theme.bangumiBar : theme.vndbBar;
    const sourceColor = isBangumi ? theme.bangumiText : theme.vndbText;
    panel(82, titleTop - titleSize - 24, 24, 3.5, 1.75, barColor);
    text(source, 114, titleTop - titleSize - 16, 18, 600, sourceColor, fontFamily);

    ctx.shadowColor = theme.cardShadow;
    ctx.shadowBlur = 8;
    lines.forEach((line, lineIndex) => text(line, 82, titleTop + lineIndex * lineHeight, titleSize, 700, theme.cardTitle, displayFontFamily));
    ctx.restore();

    panel(48, y, 984, rowHeight, 12, null, theme.cardBorder, 1.5);
    y += rowHeight + gap;
  }

  ctx.fillStyle = theme.headerBorder;
  ctx.fillRect(48, y + 12, 984, 1.5);
  text("按加入顺序展示", 52, y + 45, 19, 500, theme.muted, fontFamily);
  ctx.textAlign = "right";
  text("十二盐器 · 提名阶段 · " + theme.label, 1028, y + 45, 19, 600, theme.accent, fontFamily);
  ctx.textAlign = "left";

  if (signal?.aborted) throw new DOMException("Preview cancelled", "AbortError");
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode nomination PNG"));
    }, "image/png");
  });
  return { canvas, blob };
}
