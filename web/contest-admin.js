"use strict";

(() => {
  const root = document.getElementById("contest-admin");
  if (!root) return;

  const endpoint = "/api/admin/contest";
  const steps = {
    nomination: ["提名中", "截止提名", "freeze", "按当前原始名单冻结提名。满 3 部的名单有效，截止后成员将不能修改提名。"],
    review: ["候选整理中", "开放海选", "open_audition", "开放后将锁定候选、分组和选票规则，无法再合并、删除或调整。"],
    audition: ["海选中", "截止海选", "close_audition", "停止接收海选选票，按各组最终票数确定 48 部晋级作品，并生成正式分组。"],
    qualified: ["海选已截止", "开放正式投票", "open_voting", "将公布 A–D 四组作品，成员可以开始比较。正式分组将锁定。"],
    voting: ["正式投票中", "截止正式投票", "close_voting", "停止接收正式选票，冻结最终得分。核对完排名后可单独发布。"],
    closed: ["结果待发布", "发布结果", "publish", "将向活动参与者公布最终排名和各档票数。发布后无法撤回。"],
    published: ["结果已发布"],
  };
  const names = { review: "候选整理", audition: "海选管理", voting: "正式投票", results: "结果管理" };
  const letter = i => "ABCD"[i];
  const sourceName = w => w.source === "bangumi" ? "Bangumi" : "VNDB";
  const sourceLabel = w => sourceName(w) + " · " + w.source_id;
  const sources = w => w.sources?.length ? w.sources : [w];
  let data, candidates, byID, section, busy = false;
  let matchIndex = 0, query = "";

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter(child => child != null));
    return node;
  }

  function button(text, onClick, primary = false) {
    const node = el("button", primary ? "button compact" : "button compact outline", text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  const line = (...children) => el("div", "ca-line", ...children);
  const note = (...children) => el("p", "ca-note", ...children);
  const badge = text => el("span", "ca-badge", text);
  const heading = text => el("h3", "", text);
  function download(kind) {
    const node = el("a", "button compact outline", kind === "audition" ? "导出海选 CSV" : "导出总榜 CSV");
    node.href = endpoint + ".csv?kind=" + kind;
    node.download = "";
    return node;
  }

  const message = el("p", "ca-status");
  message.setAttribute("role", "status");
  const body = el("div", "ca-body");
  root.classList.add("admin-section");
  root.append(el("div", "admin-section-head", el("h2", "", "赛程管理"),
    button("刷新数据", () => location.reload())), message, body);

  function status(text = "", error = false) {
    message.textContent = text;
    message.classList.toggle("ca-error", error);
    if (error) message.scrollIntoView({ block: "center" });
  }

  async function request(changes, success) {
    if (busy) return;
    busy = true;
    body.inert = true;
    body.setAttribute("aria-busy", "true");
    status(changes ? "正在保存…" : "正在读取赛程…");
    try {
      const response = await fetch(endpoint, changes ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...changes, revision: data.revision }),
      } : {});
      const result = await response.json().catch(() => null);
      if (response.status === 401 || response.status === 403) {
        throw new Error("会话失效或管理权限已变更，请重新登录。");
      }
      if (!response.ok || !Object.hasOwn(steps, result?.phase)) {
        throw new Error(result?.message || "未能读取最新状态，请刷新数据核对后重试。");
      }
      // 阶段切换还会改变服务端渲染的阶段列表和提名概览。
      if (data && data.phase !== result.phase) {
        location.reload();
        return;
      }
      data = result;
      candidates = data.candidates || [];
      byID = new Map(candidates.map(work => [work.id, work]));
      section ||= ({ review: "review", audition: "audition", qualified: "voting", voting: "voting",
        closed: "results", published: "results" })[data.phase];
      render();
      status(success);
    } catch (error) {
      status(error instanceof TypeError ? "连接中断，请刷新数据确认操作结果。" : error.message, true);
    } finally {
      busy = false;
      body.inert = false;
      body.removeAttribute("aria-busy");
    }
  }

  function confirmAction(title, explanation, accept, content) {
    const dialog = el("dialog", "ca-dialog");
    const label = el("h3", "", title);
    label.id = "ca-dialog-title";
    dialog.setAttribute("aria-labelledby", label.id);
    const cancel = button("取消", () => dialog.close());
    cancel.autofocus = true;
    const submit = el("button", "button compact", title);
    submit.type = "submit";
    const form = el("form", "ca-stack", label, note(explanation), content,
      el("div", "ca-actions", cancel, submit));
    form.addEventListener("submit", event => {
      event.preventDefault();
      const values = new FormData(form);
      dialog.close();
      accept(values);
    });
    dialog.append(form);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    root.append(dialog);
    dialog.showModal();
  }

  function render() {
    const [state, label, action, description] = steps[data.phase];
    const review = data.phase === "review";
    const nomination = data.phase === "nomination";
    const tabs = review ? ["review", "audition"] : ["audition"];
    if (data.phase !== "audition" && data.final_groups?.length) tabs.push("voting");
    if (["voting", "closed", "published"].includes(data.phase)) tabs.push("results");
    const pending = data.suggestions?.length || 0;
    let warning = "";
    if (review) {
      if (candidates.length < 48) warning = "还缺 " + (48 - candidates.length) + " 部有效候选，需至少 48 部才能开放海选。";
      else if (data.groups?.length !== data.count || data.groups.some(group => group.length < Math.max(data.max, 48 / data.count))) {
        warning = "请先检查分组和每组选票上限，确保每组作品充足。";
      }
    }
    if (data.phase === "audition" && !data.audition_ballots) warning = "尚无有效海选选票，暂时无法截止。";
    if (data.phase === "voting" && !data.voting_ballots) warning = "尚无有效正式选票，暂时无法截止。";
    const actions = line();
    if (review) {
      actions.append(button("重新开放提名", () => confirmAction("重新开放提名",
        "将清除本次冻结生成的候选整理和分组，保留原始提名，成员可再次修改名单。",
        () => request({ action: "reopen" }))));
    }
    let advance;
    if (action) {
      advance = button(label, () => {
        let text = description;
        if (review) {
          text = candidates.length + " 部作品，" + data.count + " 组，每组选择 " + data.min + "–" + data.max +
            " 部，取前 " + 48 / data.count + " 部。" + (pending ? "还有 " + pending + " 对疑似重复未处理，将按独立作品参选。" : "") + text;
        }
        confirmAction(label, text, () => request({ action }));
      }, true);
      advance.disabled = !!warning;
      actions.append(advance);
    } else {
      const link = el("a", "button compact", "查看已发布总榜 ↗");
      link.href = "/voting";
      actions.append(link);
    }
    const summary = nomination ? "原始名单选满 3 部才计入海选。可先核对下方提名概览。" :
      review ? "有效名单 " + data.eligible + " 份 · 未满 3 部 " + data.excluded + " 份 · 候选 " + candidates.length + " 部" :
      "有效海选票 " + (data.audition_ballots || 0) + " 张 · 有效正式票 " + (data.voting_ballots || 0) + " 张";
    body.replaceChildren(el("div", "ca-summary", el("div", "", heading(state), note(summary)), actions));
    if (warning) body.append(el("p", "ca-warning", warning));
    if (nomination) return;

    const nav = el("div", "ca-tabs");
    nav.setAttribute("role", "group");
    nav.setAttribute("aria-label", "赛程管理视图");
    for (const name of tabs) {
      const tab = button(names[name], () => {
        if (section === name) return;
        section = name;
        status();
        render();
        body.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      });
      tab.setAttribute("aria-pressed", String(name === section));
      nav.append(tab);
    }
    const panel = el("div", "ca-stack ca-panel");
    body.append(nav, panel);
    if (section === "review") candidatePanel(panel);
    if (section === "audition") {
      if (review) rulesPanel(panel, advance);
      else standingsPanel(panel);
    }
    if (section === "voting") finalGroupsPanel(panel);
    if (section === "results") resultsPanel(panel);
  }

  function cover(work) {
    const frame = el("span", "ca-cover");
    if (!work.cover_url) return frame;
    const image = new Image();
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    if (!URL.canParse(work.cover_url, location.href)) return frame;
    const url = new URL(work.cover_url, location.href);
    const proxy = url.origin === "https://lain.bgm.tv";
    image.src = proxy ? "/api/catalog/bangumi-cover?path=" + encodeURIComponent(url.pathname) : url.href;
    image.addEventListener("error", () => {
      if (proxy && image.src !== url.href) image.src = url.href;
      else image.remove();
    });
    frame.append(image);
    return frame;
  }

  function workCard(work) {
    const meta = el("div", "ca-stack ca-meta", el("strong", "", work.title),
      work.original_title && work.original_title !== work.title ? note(work.original_title) : null);
    const links = line();
    for (const source of sources(work)) {
      const link = el("a", "ca-source", sourceLabel(source) + " ↗");
      link.href = source.source === "bangumi" ? "https://bgm.tv/subject/" + encodeURIComponent(source.source_id)
        : "https://vndb.org/" + encodeURIComponent(source.source_id);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      links.append(link);
    }
    meta.append(links, note(work.nominations + " 人提名"));
    return el("div", "ca-work", cover(work), meta);
  }

  function merge(left, right) {
    const title = document.createElement("input");
    title.name = "title";
    title.required = true;
    title.value = left.title;
    title.addEventListener("input", () => title.setCustomValidity(title.value.trim() ? "" : "请填写展示名称。"));
    const pickTitle = line();
    const coverChoices = el("div", "ca-pair");
    const all = [...sources(left), ...sources(right)];
    const defaultCover = all.find(w => w.cover_url) || all[0];
    for (const work of all) {
      pickTitle.append(button("使用 " + sourceLabel(work) + " 标题", () => {
        title.value = work.title;
        title.setCustomValidity("");
      }));
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "cover_id";
      radio.value = work.id;
      radio.checked = work.id === defaultCover.id;
      coverChoices.append(el("label", "ca-work ca-choice", radio, cover(work),
        el("span", "ca-meta", el("strong", "", work.title), note(sourceLabel(work)))));
    }
    confirmAction("确认合并", "保留来源和原始提名，同一成员只计一次。合并后将重新按提名人数分组。",
      values => request({ action: "merge", left: left.id, right: right.id, title: String(values.get("title")).trim(),
        cover_id: Number(values.get("cover_id")) }, "已合并作品并更新分组。"),
      el("div", "ca-stack", el("label", "ca-field", "展示名称", title), pickTitle, heading("选择封面"), coverChoices));
  }

  // 手工合并与跨组互换都需要选中两部。筛选或滚动名单时保留第一次选择。
  function pairPicker(label, hint, perform) {
    const picked = new Map();
    const entries = [];
    const summary = note(hint);
    const submit = button(label, () => perform(...picked.values()), true);
    const clear = button("清空选择", () => { picked.clear(); update(); });
    const dock = el("div", "ca-dock", summary, line(clear, submit));
    function update() {
      const pair = [...picked.values()];
      summary.textContent = pair.length ? pair.map(w => "《" + w.title + "》").join(" 和 ") : hint;
      submit.disabled = picked.size !== 2;
      clear.disabled = !picked.size;
      for (const { input, work, group } of entries) {
        input.checked = picked.has(work.id);
        input.disabled = !input.checked && (picked.size >= 2 || (group != null && pair.some(w => w.group === group)));
      }
    }
    update();
    return { dock, checkbox(work, group) {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("aria-label", "选择《" + work.title + "》");
      input.addEventListener("change", () => {
        if (input.checked) picked.set(work.id, { ...work, group });
        else picked.delete(work.id);
        update();
      });
      entries.push({ input, work, group });
      return input;
    } };
  }

  function candidatePanel(panel) {
    const matches = data.suggestions || [];
    const preview = el("div", "ca-stack ca-check");
    function showPair() {
      matchIndex = Math.min(matchIndex, matches.length - 1);
      const entry = matches[matchIndex];
      const left = byID.get(entry.left);
      const right = byID.get(entry.right);
      const previous = button("上一对", () => { matchIndex--; showPair(); });
      const next = button("下一对", () => { matchIndex++; showPair(); });
      previous.disabled = matchIndex <= 0;
      next.disabled = matchIndex >= matches.length - 1;
      const ignore = button("标记为不同作品", () => request({ action: "ignore", left: entry.left, right: entry.right },
        "已保留为两部作品。如需更改，可在下方手动合并。"));
      preview.replaceChildren(
        el("div", "ca-between", line(heading("疑似重复"), badge((matchIndex + 1) + " / " + matches.length)), line(previous, next)),
        note(entry.reason), el("div", "ca-pair", workCard(left), workCard(right)),
        el("div", "ca-actions", ignore, button("核对合并", () => merge(left, right), true)));
    }
    if (matches.length) {
      showPair();
      panel.append(preview);
    } else panel.append(note("没有待核对的疑似重复项。可在候选名单中手动合并。"));
    if (!candidates.length) return;
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "搜索标题、原名或来源编号";
    search.setAttribute("aria-label", "筛选候选名单");
    search.value = query;
    const picked = new Map();
    const entries = [];
    const pickerHint = "勾选 1 部或多部可删除；选择两部可手动合并。";
    const summary = note(pickerHint);
    const mergeButton = button("合并所选", () => merge(...picked.values()));
    const deleteButton = button("删除所选", () => deleteSelected([...picked.values()]));
    deleteButton.classList.add("ca-danger");
    const clearButton = button("清空选择", () => { picked.clear(); updatePicker(); });
    const dock = el("div", "ca-dock", summary, line(clearButton, deleteButton, mergeButton));
    function updatePicker() {
      const selected = [...picked.values()];
      summary.textContent = selected.length
        ? `已选 ${selected.length} 部：` + selected.map(work => `《${work.title}》`).join("、")
        : pickerHint;
      mergeButton.disabled = selected.length !== 2;
      deleteButton.disabled = selected.length === 0;
      clearButton.disabled = selected.length === 0;
      for (const { input, work } of entries) input.checked = picked.has(work.id);
    }
    const picker = {
      dock,
      checkbox(work) {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.setAttribute("aria-label", "选择《" + work.title + "》");
        input.addEventListener("change", () => {
          if (input.checked) picked.set(work.id, work);
          else picked.delete(work.id);
          updatePicker();
        });
        entries.push({ input, work });
        return input;
      },
    };
    updatePicker();
    const list = el("div", "ca-pair ca-list");
    const count = badge("");
    const empty = note("没有匹配的作品。");
    const rows = candidates.map(work => {
      const item = el("div", "ca-entry", picker.checkbox(work), workCard(work));
      if (sources(work).length > 1) {
        const split = button("撤销合并", () => confirmAction("撤销合并",
          "将《" + work.title + "》拆回全部原始条目，并按独立提名人数重新分组。",
          () => request({ action: "split", left: work.id }, "已恢复原始条目并更新分组。")));
        split.setAttribute("aria-label", "撤销合并《" + work.title + "》");
        item.append(split);
      }
      list.append(item);
      const keys = [work, ...sources(work)].flatMap(w => [w.title, w.original_title, sourceLabel(w)]);
      return { item, index: keys.join(" ").toLowerCase() };
    });
    function filter() {
      query = search.value;
      const needle = query.trim().toLowerCase();
      let visible = 0;
      for (const row of rows) {
        row.item.hidden = !row.index.includes(needle);
        if (!row.item.hidden) visible++;
      }
      count.textContent = visible + " / " + candidates.length;
      empty.hidden = !!visible;
    }
    search.addEventListener("input", filter);
    filter();
    panel.append(el("div", "ca-between", line(heading("候选名单"), count), search), list, empty, picker.dock);
  }

  function deleteSelected(selected) {
    if (!selected.length) return;
    const list = el("ul", "ca-delete-list");
    for (const work of selected) {
      list.append(el("li", "", el("strong", "", work.title),
        el("small", "", sources(work).map(sourceLabel).join(" / ") + " · " + work.nominations + " 人提名")));
    }
    confirmAction("删除所选候选",
      `将从本届候选名单中删除以下 ${selected.length} 部作品，并按剩余候选重新计算签号和分组。已有手动互换会重置；原始提名记录保留。`,
      () => request({ action: "delete", ids: selected.map(work => work.id) },
        `已删除 ${selected.length} 部候选，并更新分组。`), list);
  }

  function rulesPanel(panel, advance) {
    const count = document.createElement("select");
    count.append(new Option("两组", "2"), new Option("四组", "4"));
    count.value = data.count;
    function limit(value) {
      const input = document.createElement("input");
      input.type = "number";
      input.min = "1";
      input.required = true;
      input.value = value;
      return input;
    }
    const min = limit(data.min);
    const max = limit(data.max);
    const save = el("button", "button compact", "保存规则并重新分组");
    save.type = "submit";
    const rules = el("form", "ca-rules", el("label", "ca-field", "海选组数", count),
      el("label", "ca-field", "每组最少选", min), el("label", "ca-field", "每组最多选", max), save);
    const detail = note();
    const panelControls = el("div", "ca-stack");
    const blocked = advance.disabled;
    function update() {
      const n = Number(count.value);
      const changed = n !== data.count || min.valueAsNumber !== data.min || max.valueAsNumber !== data.max;
      const size = Math.floor(candidates.length / n);
      max.setCustomValidity(max.valueAsNumber < min.valueAsNumber ? "最高选择数不能低于最低选择数。" :
        max.valueAsNumber > size ? "上限不能超过最小组的作品数 " + size + "。" : "");
      save.disabled = !changed;
      save.textContent = n !== data.count ? "保存规则并重新分组" : "保存规则";
      detail.textContent = "每组取前 " + 48 / n + " 部，共 48 部晋级。" +
        (n !== data.count ? "组数已变更，保存后将覆盖手动互换。" :
          changed ? "选择数量尚未保存，保存后将保留现有分组。" : "按独立提名人数蛇形分组，可选择不同组的作品互换。");
      advance.disabled = changed || blocked;
      panelControls.hidden = changed;
    }
    rules.addEventListener("input", update);
    rules.addEventListener("submit", event => {
      event.preventDefault();
      const changes = { action: "configure", count: Number(count.value), min: min.valueAsNumber, max: max.valueAsNumber };
      if (changes.count === data.count) request(changes, "海选规则已保存。");
      else confirmAction("确认重新分组", "将保存本次规则，按提名人数重新分组并覆盖手动互换。",
        () => request(changes, "海选规则和分组已保存。"));
    });
    update();
    panel.append(rules, detail, panelControls);
    if (!data.groups?.length) return;
    const picker = pairPicker("互换分组", "请各选一部来自不同组的作品。", (a, b) =>
      request({ action: "swap", left: a.id, right: b.id }, "《" + a.title + "》与《" + b.title + "》已互换。"));
    const groups = groupGrid(data.groups, (id, i) => {
      const work = byID.get(id);
      return el("label", "ca-row ca-select", picker.checkbox(work, i), el("span", "", work.title,
        el("small", "admin-sub", "编号 " + work.id + " · 签号 " + work.lot)),
        el("small", "", work.nominations + " 人"));
    });
    panelControls.append(drawInfo(), groups, picker.dock);
  }

  function drawInfo() {
    return el("details", "ca-draw", el("summary", "", "抽签复核"),
      note("本次种子 ", el("code", "", data.seed)),
      note("将种子、英文冒号与候选编号拼接，计算 SHA-256 并按摘要升序排列。签号从 1 开始，开放海选后固定不变。海选 CSV 可导出复核。"));
  }

  function groupGrid(groups, makeRow) {
    const grid = el("div", groups.length === 4 ? "ca-groups ca-four" : "ca-groups");
    groups.forEach((group, i) => {
      const label = letter(i) + " 组";
      const section = el("section", "ca-group", el("div", "ca-between", heading(label),
        badge(group.length + " 部")));
      section.setAttribute("aria-label", label);
      group.forEach(item => section.append(makeRow(item, i)));
      grid.append(section);
    });
    return grid;
  }

  function standingsPanel(panel) {
    const active = data.phase === "audition";
    panel.append(el("div", "ca-between", heading(active ? "海选实时票数" : "海选晋级名单"), download("audition")),
      note("每组选择 " + data.min + "–" + data.max + " 部，取前 " + 48 / data.count + " 部。票数相同依次比较独立提名人数和预先固定的签号，签号小者优先。"));
    panel.append(drawInfo(), groupGrid(data.standings || [], row => {
      const w = byID.get(row.id);
      const info = el("span", "", w.title, el("small", "admin-sub", "编号 " + w.id + " · " + w.nominations + " 人提名 · 签号 " + w.lot));
      if (row.qualified && data.audition_ballots) info.append(badge(active ? "暂列晋级" : "晋级"));
      return el("div", "ca-row", el("strong", "", data.audition_ballots ? row.rank : "—"), info, el("strong", "", row.votes + " 票"));
    }));
  }

  function finalGroupsPanel(panel) {
    const origins = new Map();
    (data.standings || []).forEach((group, i) => group.forEach(row => {
      origins.set(row.id, "海选 " + letter(i) + " 组 · 第 " + row.rank + " 名");
    }));
    panel.append(heading("正式分组"), note("每组 12 部，从各海选组按组内名次轮转分配。每人完成四组后提交，每组 S、A、B、C 各 3 部。"),
      groupGrid(data.final_groups || [], id => el("div", "ca-row", cover(byID.get(id)),
        el("span", "", byID.get(id).title, el("small", "admin-sub", origins.get(id))))));
  }

  function resultsPanel(panel) {
    const results = data.results || [];
    const title = { voting: "实时排名", closed: "总榜预览", published: "最终排名" }[data.phase];
    const topCount = results.filter(item => item.rank <= 12).length;
    panel.append(el("div", "ca-between", heading(title), download("voting")),
      note("S、A、B、C 每票分别计 4、3、2、1 分。同分依次比较 S、A、B 票数，仍相同则并列。"));
    if (!data.voting_ballots || !results.length) {
      panel.append(el("p", "admin-empty", "暂无有效正式选票。"));
      return;
    }
    panel.append(line(badge("前 12 名共 " + topCount + " 部"),
      note(data.phase === "published" ? "已向参与者公布。" : "仅管理员可见。")));
    const table = el("table", "admin-table");
    table.setAttribute("aria-label", title);
    const head = el("tr", "");
    for (const name of ["名次", "作品", "总分", "S", "A", "B", "C"]) {
      const cell = el("th", "", name);
      cell.scope = "col";
      head.append(cell);
    }
    const rows = el("tbody", "");
    for (const row of results) {
      rows.append(el("tr", row.rank <= 12 ? "ca-winner" : "",
        el("td", "admin-num", row.rank), el("th", "", row.work.title),
        ...[row.points, row.s, row.a, row.b, row.c].map(n => el("td", "admin-num", n))));
    }
    table.append(el("thead", "", head), rows);
    panel.append(el("div", "admin-table-wrap", table));
  }

  request();
})();
