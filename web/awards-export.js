"use strict";

const AWARDS_POSTER_META = [
  { key: "script", label: "最佳剧本", accentKey: "accent" },
  { key: "music", label: "最佳音乐", accentKey: "sky" },
  { key: "art", label: "最佳原画", accentKey: "secondaryAccent" },
  { key: "character", label: "最佳角色", accentKey: "sakura" },
  { key: "practical", label: "年度最佳实用", tag: "涩涩奖", accentKey: "sakura" },
];

async function renderAwardsPoster(entriesByCategory, accountName, signal) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const theme = typeof resolvePosterTheme === "function" ? resolvePosterTheme() : POSTER_THEMES.wakaba;
  const displayFontFamily = '"Noto Serif SC", "Source Han Serif SC", "Noto Serif CJK SC", "Hiragino Mincho ProN", "Yu Mincho", "STZhongsong", "STSong", "Songti SC", Georgia, serif';
  const fontFamily = '"Noto Sans SC", "Source Han Sans SC", "Hiragino Sans", "PingFang SC", "Yu Gothic", "Microsoft YaHei UI", sans-serif';

  const sections = AWARDS_POSTER_META
    .map((meta) => ({
      meta,
      items: Array.isArray(entriesByCategory?.[meta.key]) ? entriesByCategory[meta.key] : [],
    }))
    .filter((section) => section.items.length > 0);

  const totalCount = sections.reduce((sum, section) => sum + section.items.length, 0);

  async function loadArt(src) {
    if (signal?.aborted || !src) return null;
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

  // Deduplicate work artwork requests across categories.
  const uniqueWorkIds = Array.from(new Set(
    sections.flatMap((section) => section.items.map((item) => item.work?.id).filter((id) => Number.isSafeInteger(id) && id > 0))
  ));
  const artworkByWorkId = new Map();

  async function loadAllArtwork() {
    for (let index = 0; index < uniqueWorkIds.length; index += 4) {
      if (signal?.aborted) break;
      const batch = uniqueWorkIds.slice(index, index + 4);
      const loaded = await Promise.all(batch.map((workId) => loadArt("/api/awards/artwork/" + workId)));
      batch.forEach((workId, i) => artworkByWorkId.set(workId, loaded[i]));
    }
  }

  const [logo, chibi] = await Promise.all([
    loadArt("/poster-emblem.png"),
    loadArt("/chibi/chibi-66.webp"),
    loadAllArtwork(),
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

  function wrapLines(rawText, maxWidth, maxLines) {
    const normalized = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!normalized) return [];
    const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;
    const chunks = segmenter ? Array.from(segmenter.segment(normalized), ({ segment }) => segment) : Array.from(normalized);
    const lines = [];
    let line = "";
    for (const unit of chunks.flatMap((chunk) => ctx.measureText(chunk).width > maxWidth ? Array.from(chunk) : [chunk])) {
      if (line && ctx.measureText(line + unit).width > maxWidth) {
        lines.push(line.trimEnd());
        line = "";
        if (maxLines && lines.length >= maxLines) break;
      }
      line = line ? line + unit : unit.trimStart();
    }
    if (line && (!maxLines || lines.length < maxLines)) {
      lines.push(line.trimEnd());
    } else if (line && maxLines && lines.length === maxLines) {
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(last + "…").width > maxWidth) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = last.trimEnd() + "…";
    }
    return lines;
  }

  function truncateSingle(rawText, maxWidth) {
    const normalized = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!normalized) return "";
    if (ctx.measureText(normalized).width <= maxWidth) return normalized;
    const chars = Array.from(normalized);
    let out = "";
    for (const ch of chars) {
      if (ctx.measureText(out + ch + "…").width > maxWidth) break;
      out += ch;
    }
    return out.trimEnd() + "…";
  }

  const width = 1080;
  const titleSize = 36;
  const lineHeight = 46;
  const cardGap = 12;
  const sectionGap = 32;
  const sectionHeaderHeight = 46;

  const layoutSections = sections.map((section) => {
    const isChar = section.meta.key === "character";
    const isMusic = section.meta.key === "music";
    const rows = section.items.map((entry) => {
      const work = entry.work || {};
      const headline = isChar ? (entry.character_name || work.title || "") : (work.title || "");
      font(titleSize, 700, displayFontFamily);
      const lines = wrapLines(headline, 780, 2);
      const hasNote = Boolean(entry.note && entry.note.trim());
      const baseHeight = isChar ? 204 : 186;
      const extraHeight = hasNote ? 42 : 0;
      const computedHeight = Math.max(baseHeight, 94 + lines.length * lineHeight + (isChar ? 28 : 0) + extraHeight);
      return {
        entry,
        work,
        lines,
        isChar,
        isMusic,
        hasNote,
        image: artworkByWorkId.get(work.id) || null,
        height: computedHeight,
      };
    });
    const rowsHeight = rows.reduce((h, row) => h + row.height, 0) + Math.max(0, rows.length - 1) * cardGap;
    return {
      meta: section.meta,
      rows,
      totalHeight: sectionHeaderHeight + rowsHeight,
    };
  });

  const listTop = 250;
  const contentHeight = layoutSections.reduce((h, sec) => h + sec.totalHeight, 0)
    + Math.max(0, layoutSections.length - 1) * sectionGap;
  const height = listTop + Math.max(220, contentHeight) + 92;
  const scale = Math.min(1, 4000 / height);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.scale(scale, scale);

  // Backdrop and ambient seasonal washes.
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

  // Header card.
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
  text("盐城工学院视觉小说同好会 · 年度特别单元", 153, 117, 18, 500, theme.muted, fontFamily);

  const heading = "年度单项奖";
  text(heading, 76, 184, 46, 700, theme.ink, displayFontFamily);
  font(46, 700, displayFontFamily);
  const headingWidth = ctx.measureText(heading).width;

  const cleanName = accountName?.replace(/\s+/g, " ").trim();
  if (cleanName) {
    const pillX = 76 + headingWidth + 22;
    const maxPillWidth = 824 - pillX;
    if (maxPillWidth >= 120) {
      font(19, 600, fontFamily);
      const visibleLabel = truncateSingle("评选者 · " + cleanName, maxPillWidth - 32);
      const pillWidth = Math.min(maxPillWidth, ctx.measureText(visibleLabel).width + 32);
      panel(pillX, 150, pillWidth, 36, 18, theme.accentSurface, theme.accentLine, 1.5);
      text(visibleLabel, pillX + 16, 175, 19, 600, theme.accent, fontFamily);
    }
  }

  if (chibi) ctx.drawImage(chibi, 860, 59, 136, 136);

  let y = listTop;
  for (const section of layoutSections) {
    const { meta, rows } = section;
    // Section header bar.
    text(meta.label, 52, y + 26, 26, 700, theme.ink, displayFontFamily);
    font(26, 700, displayFontFamily);
    let cursorX = 52 + ctx.measureText(meta.label).width + 14;
    if (meta.tag) {
      font(16, 600, fontFamily);
      const tagLabel = "（" + meta.tag + "）";
      const tagW = ctx.measureText(tagLabel).width + 20;
      panel(cursorX, y + 3, tagW, 28, 14, theme.accentSurface, theme.accentLine, 1.25);
      text(tagLabel, cursorX + 10, y + 23, 16, 600, theme.accent, fontFamily);
      cursorX += tagW + 12;
    }
    panel(cursorX, y + 15, 34, 3, 1.5, theme.accent);
    panel(cursorX + 40, y + 15, 16, 3, 1.5, theme.secondaryAccent);

    const catCountText = rows.length + " / 3";
    font(18, 600, fontFamily);
    const catCountW = ctx.measureText(catCountText).width + 26;
    panel(1032 - catCountW, y + 1, catCountW, 30, 15, theme.accentSurface, theme.accentLine, 1.25);
    ctx.textAlign = "right";
    text(catCountText, 1032 - 13, y + 23, 18, 600, theme.accent, fontFamily);
    ctx.textAlign = "left";

    y += sectionHeaderHeight;

    for (let index = 0; index < rows.length; index++) {
      const { entry, work, lines, isChar, isMusic, hasNote, image, height: rowHeight } = rows[index];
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
          const lx = 790 + line * 42;
          ctx.moveTo(lx, y);
          ctx.lineTo(lx - rowHeight * .55, y + rowHeight);
        }
        ctx.stroke();
      }

      const sideShade = ctx.createLinearGradient(48, 0, 1032, 0);
      sideShade.addColorStop(0, "rgba(" + theme.cardShadeRgb + ", .92)");
      sideShade.addColorStop(.52, "rgba(" + theme.cardShadeRgb + ", .52)");
      sideShade.addColorStop(1, "rgba(" + theme.cardShadeRgb + ", .08)");
      const bottomShade = ctx.createLinearGradient(0, y, 0, y + rowHeight);
      bottomShade.addColorStop(0, "rgba(" + theme.cardShadeRgb + ", 0)");
      bottomShade.addColorStop(.44, "rgba(" + theme.cardShadeRgb + ", .10)");
      bottomShade.addColorStop(1, "rgba(" + theme.cardShadeRgb + ", .95)");
      for (const shade of [sideShade, bottomShade]) {
        ctx.fillStyle = shade;
        ctx.fillRect(48, y, 984, rowHeight);
      }

      const ordinal = String(index + 1).padStart(2, "0");
      panel(954, y + 16, 58, 28, 7, theme.badgeBg, theme.badgeBorder, 1.25);
      ctx.textAlign = "center";
      text(ordinal, 983, y + 36, 16, 700, theme.badgeText, fontFamily);
      ctx.textAlign = "left";

      const barColor = isBangumi ? theme.bangumiBar : theme.vndbBar;
      const sourceColor = isBangumi ? theme.bangumiText : theme.vndbText;
      const sourceLabel = (isBangumi ? "Bangumi" : "VNDB") + " · " + work.source_id;

      const bottomReserve = (isChar ? 28 : 0) + (hasNote ? 42 : 0) + 24;
      const titleTop = y + rowHeight - bottomReserve - Math.max(0, lines.length - 1) * lineHeight;

      panel(82, titleTop - titleSize - 22, 24, 3.5, 1.75, barColor);
      text(isChar ? "角色 · " + sourceLabel : sourceLabel, 114, titleTop - titleSize - 14, 17, 600, sourceColor, fontFamily);

      ctx.shadowColor = theme.cardShadow;
      ctx.shadowBlur = 8;
      lines.forEach((line, lineIndex) => {
        text(line, 82, titleTop + lineIndex * lineHeight, titleSize, 700, theme.cardTitle, displayFontFamily);
      });
      ctx.shadowBlur = 0;

      let metaY = titleTop + (lines.length - 1) * lineHeight + 30;
      if (isChar && work.title) {
        font(19, 600, fontFamily);
        const workSubtitle = truncateSingle("出自《" + work.title + "》", 760);
        text(workSubtitle, 82, metaY, 19, 600, theme.badgeText, fontFamily);
        metaY += 34;
      }

      if (hasNote) {
        const noteText = (isMusic ? "♪ " : "“") + entry.note.trim() + (isMusic ? "" : "”");
        font(17, 600, fontFamily);
        const clippedNote = truncateSingle(noteText, 720);
        const noteW = Math.min(760, ctx.measureText(clippedNote).width + 24);
        panel(82, metaY - 21, noteW, 30, 8, theme.badgeBg, theme.badgeBorder, 1);
        text(clippedNote, 94, metaY, 17, 600, isMusic ? theme.badgeText : theme.cardTitle, fontFamily);
      }

      ctx.restore();
      panel(48, y, 984, rowHeight, 12, null, theme.cardBorder, 1.5);
      y += rowHeight + cardGap;
    }

    y += sectionGap - cardGap;
  }

  ctx.fillStyle = theme.headerBorder;
  ctx.fillRect(48, y + 12, 984, 1.5);
  text("共评选 " + totalCount + " 项 · 仅展示已填写单项", 52, y + 45, 19, 500, theme.muted, fontFamily);
  ctx.textAlign = "right";
  text("十二盐器 · 年度单项奖 · " + theme.label, 1028, y + 45, 19, 600, theme.accent, fontFamily);
  ctx.textAlign = "left";

  if (signal?.aborted) throw new DOMException("Preview cancelled", "AbortError");
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode awards PNG"));
    }, "image/png");
  });
  return { canvas, blob };
}
