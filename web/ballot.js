"use strict";

(() => {
  const tiers = ["S", "A", "B", "C"];
  const letter = i => "ABCD"[i];
  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...children);
    return node;
  }
  function button(text, action, cls = "button outline compact") {
    const btn = el("button", cls, text);
    btn.type = "button";
    btn.addEventListener("click", action);
    return btn;
  }
  function cover(work, lazy = true) {
    const box = el("span", "bl-cover");
    const image = catalogCoverImage(work, lazy);
    if (image) box.append(image);
    return box;
  }
  function detail(work, text) {
    const trigger = workDetailsTrigger(work);
    if (text) {
      trigger.textContent = text;
      trigger.setAttribute("aria-label", "查看《" + work.title + "》详情");
    }
    return trigger;
  }
  function note(text) {
    return el("p", "bl-note", text);
  }

  // Replay in the same left-first order as the server. Each run contains
  // blocks of equal preference. Only the two heads need to be compared.
  function replayMerge(ids, answers) {
    let at = 0;
    let pair;
    const compared = new Set();
    function sort(items) {
      if (items.length < 2 || pair) return items.map(id => [id]);
      const mid = Math.floor(items.length / 2);
      const left = sort(items.slice(0, mid));
      const right = sort(items.slice(mid));
      const run = [];
      while (!pair && left.length && right.length) {
        if (at === answers.length) {
          pair = [left[0], right[0]];
          break;
        }
        const answer = answers[at++];
        for (const id of left[0]) compared.add(id);
        for (const id of right[0]) compared.add(id);
        if (answer === "1") run.push(left.shift());
        else if (answer === "2") run.push(right.shift());
        else run.push(left.shift().concat(right.shift()));
      }
      return run.concat(left, right);
    }
    const blocks = sort(ids);
    return { blocks, pair, compared };
  }

  const insertionPrefix = "i";
  const comparisonCount = answers => answers.startsWith(insertionPrefix) ? answers.length - 1 : answers.length;

  // Establish one new work's position before moving to the next candidate.
  function replayInsertion(ids, answers) {
    const blocks = [[ids[0]]];
    let at = 1;
    for (const id of ids.slice(1)) {
      let low = 0;
      let high = blocks.length;
      let tied = false;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        const answer = answers[at++];
        if (!answer) return { blocks, pair: [[id], blocks[middle]] };
        if (answer === "3") {
          blocks[middle].push(id);
          tied = true;
          break;
        }
        if (answer === "1") high = middle;
        else low = middle + 1;
      }
      if (!tied) blocks.splice(low, 0, [id]);
    }
    return { blocks };
  }

  function replay(ids, answers) {
    return answers.startsWith(insertionPrefix) ? replayInsertion(ids, answers) : replayMerge(ids, answers);
  }

  // Only ask the voter to split a tie if the block spans a tier boundary.
  function distribute(blocks, picks) {
    const ids = [];
    let at = 0;
    for (const block of blocks) {
      const left = block.slice();
      while (left.length > 3 - ids.length % 3) {
        const index = left.indexOf(picks[at++]);
        if (index < 0) return { ids, left, tier: tiers[Math.floor(ids.length / 3)], need: 3 - ids.length % 3 };
        ids.push(...left.splice(index, 1));
      }
      ids.push(...left);
    }
    return { ids };
  }

  function showResults(root, data) {
    const rows = data.results || [];
    const download = el("a", "button outline compact", "导出 CSV ↓");
    download.href = "/api/results.csv";
    download.download = "十二盐器总榜.csv";
    const header = el("div", "bl-row", el("h2", "", "十二盐器 · 最终排名"), download);
    const table = el("table", "bl-table");
    const tr = el("tr");
    for (const title of ["名次", "作品", "总分", ...tiers]) tr.append(el("th", "", title));
    const body = el("tbody");
    const winners = rows.filter(r => r.rank <= 12);
    for (const row of rows) {
      const winner = row.rank <= 12;
      const name = el("div", "bl-title", cover(row.work), detail(row.work));
      const line = el("tr", winner ? "bl-winner" : "",
        el("td", "", String(row.rank)), el("td", "", name),
        el("td", "", el("strong", "", String(row.points))));
      for (const grade of tiers) line.append(el("td", "", String(row[grade.toLowerCase()] || 0)));
      body.append(line);
    }
    table.append(el("thead", "", tr), body);
    root.replaceChildren(header, note("有效选票 " + data.ballots + " 张 · 前 12 名共 " + winners.length +
      " 部入选。同分依次比较 S、A、B 票数，仍相同则并列。各档数字为票数。"),
      el("div", "bl-table-box", table));
  }

  function confirmAction(root, message, action) {
    return new Promise(resolve => {
      const close = value => () => dialog.close(value);
      const dialog = el("dialog", "bl-confirm", el("h2", "", action), el("p", "", message),
        el("div", "bl-tools", button("取消", close("cancel"), "button outline"),
          button("确认" + action, close("ok"), "button")));
      dialog.setAttribute("aria-label", action);
      dialog.addEventListener("close", () => {
        resolve(dialog.returnValue === "ok");
        dialog.remove();
      }, { once: true });
      root.append(dialog);
      dialog.showModal();
    });
  }

  async function request(path, method = "GET", body) {
    const options = { method, cache: "no-store" };
    if (body) {
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify(body);
    }
    const response = await fetch(path, options);
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) {
      const error = new Error(payload?.message || (response.status === 401 ? "请重新登录。" : "暂时无法读取选票。"));
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function init(stage) {
    const root = document.getElementById(stage + "-ballot");
    if (!root) return;
    const path = "/" + stage;
    const endpoint = "/api" + path;
    const voting = stage === "voting";
    const name = voting ? "排名投票" : "海选";
    const active = () => location.pathname === path;
    let data, draft, works, current, picks;
    let loading = false, saving = false, submitting = false, issue, dirty = false;
    let timer, answerNow, undoNow, questionTransition;
    let tabs, area, status, next, send;
    root.classList.add("bl");

    function cancelQuestionTransition() {
      clearTimeout(questionTransition);
      questionTransition = null;
    }

    async function load() {
      cancelQuestionTransition();
      clearInterval(timer);
      answerNow = undoNow = null;
      if (loading || saving || submitting) return;
      loading = true;
      root.replaceChildren(note("正在读取" + name + "…"));
      try {
        data = await request(endpoint);
        issue = null;
        dirty = false;
        if (voting && data.phase === "published") {
          showResults(root, data);
          return;
        }
        if (data.phase !== stage) {
          const ended = (voting ? ["closed"] : ["qualified","voting","closed","published"]).includes(data.phase);
          const message = ended ? (data.submitted ? "已收到你的完整选票。" : "你没有提交有效选票。") : "请留意活动中控的开放通知。";
          root.replaceChildren(el("div", "bl-box", el("h2", "", name + (ended ? "已截止" : "暂未开放")), note(message),
            button("刷新状态", load)));
          return;
        }
        const initial = data.draft || data.submitted;
        works = new Map(data.groups.flat().map(work => [work.id, work]));
        draft = {
          groups: data.groups.map((_, i) => (initial?.groups?.[i] || []).slice()),
          answers: voting ? data.groups.map((_, i) => initial?.answers?.[i] || insertionPrefix) : [],
          timed: voting && !!initial?.timed,
        };
        picks = data.groups.map((_, i) => (initial?.picks?.[i] || []).slice());
        if (voting) draft.picks = picks;
        current = Math.max(0, draft.groups.findIndex((_, i) => !complete(i)));
        render();
      } catch (err) {
        data = null;
        root.replaceChildren(el("div", "bl-row", note(err.message), button("重新读取", load)));
      } finally {
        loading = false;
      }
    }

    // Serialize writes, coalescing clicks while the previous save is in flight.
    async function save() {
      if (saving || submitting || issue) return;
      saving = true;
      try {
        while (dirty) {
          dirty = false;
          update();
          const saved = await request(endpoint + "/draft", "PUT", { ...draft, revision: data.revision });
          data.revision = saved.revision;
        }
      } catch (err) {
        issue = err;
        dirty = true;
        clearInterval(timer);
      } finally {
        saving = false;
        update();
      }
    }
    function changed() {
      dirty = true;
      update();
      save();
    }
    function complete(i) {
      const n = draft.groups[i].length;
      return voting ? n === data.groups[i].length : n >= data.min && n <= data.max;
    }
    function ready() {
      return draft.groups.every((_, i) => complete(i));
    }
    function sameVote() {
      return data.submitted && draft.groups.every((ids, i) => {
        const prior = data.submitted.groups[i];
        return prior.length === ids.length && ids.every((id, j) =>
          voting ? prior[j] === id : prior.includes(id));
      });
    }
    function update() {
      const isReady = ready();
      const unchanged = sameVote();
      const label = data.submitted ? "已提交" : "草稿";
      for (const [i, tab] of Array.from(tabs.children).entries()) {
        const valid = complete(i);
        const progress = voting ? (valid ? "已分档" : comparisonCount(draft.answers[i]) + " 次") :
          (draft.groups[i].length + " / " + data.max + " 部");
        tab.setAttribute("aria-pressed", String(i === current));
        tab.lastChild.textContent = (valid ? "✓ " : "") + progress;
      }
      status.classList.toggle("bl-error", !!issue);
      if (issue) {
        const conflict = [400,401,403,409,410].includes(issue.status);
        status.replaceChildren(document.createTextNode((conflict ? "选票或阶段已变化。" : "操作未完成。") + issue.message + " "),
          button(conflict ? "重新读取" : "重试", async () => {
            if (conflict) {
              if (!dirty || await confirmAction(root, "重新读取将以服务器上保存的选票为准。", "重新读取")) load();
            } else {
              issue = null;
              if (dirty) save();
              else update();
              if (voting) drawVoting();
            }
          }));
      } else {
        status.textContent = submitting ? "正在提交整票…" : saving || dirty ? "正在保存…" :
          picks[current].length && !complete(current) ? "✓ 并列分配进度已保存" :
          unchanged ? "✓ 已提交 · 截止前可修改" :
          label === "已提交" ? "修改已保存，重新提交后替换原票" : "✓ 草稿已同步 · 提交后计票";
      }
      next.hidden = !complete(current) || isReady;
      send.textContent = unchanged ? "已提交" : data.submitted ? "重新提交整票" : "提交" + (voting ? "排名" : "海选") + "选票";
      send.disabled = !isReady || !!unchanged || dirty || saving || submitting || !!issue;
    }
    async function submit() {
      if (send.disabled || !active()) return;
      const msg = data.submitted ? "确认用本次选择替换已提交的整张选票？" : "确认提交全部 " + data.groups.length + " 组" + (voting ? "排名" : "海选") + "选票？";
      if (!await confirmAction(root, msg, "提交") || !active()) return;
      submitting = true;
      update();
      area.inert = tabs.inert = true;
      try {
        const saved = await request(endpoint + "/submit", "POST", { ...draft, revision: data.revision });
        data.revision = saved.revision;
        data.submitted = structuredClone(draft);
      } catch (err) {
        issue = err;
      } finally {
        submitting = area.inert = tabs.inert = false;
        update();
      }
    }
    function render() {
      tabs = el("div", "bl-tabs");
      tabs.setAttribute("role", "group");
      tabs.setAttribute("aria-label", name + "分组");
      data.groups.forEach((_, i) => {
        const tab = button(el("strong", "", letter(i) + " 组"), () => switchTo(i), "bl-tab");
        tab.append(el("span"));
        tabs.append(tab);
      });
      area = el("div", "bl-area");
      status = el("div", "bl-status");
      status.setAttribute("role", "status");
      next = button("下一组 →", () => {
        for (let step = 1; step < data.groups.length; step++) {
          const i = (current + step) % data.groups.length;
          if (!complete(i)) return switchTo(i);
        }
      }, "button outline");
      send = button("", submit, "button");
      root.replaceChildren(tabs, area, el("div", "bl-dock", status, next, send));
      switchTo(current, false);
    }
    function switchTo(i, scroll = true) {
      if (submitting) return;
      current = i;
      update();
      if (voting) drawVoting();
      else drawAudition();
      if (scroll && root.getBoundingClientRect().top < 70) root.scrollIntoView({ block: "start" });
    }

    function drawAudition() {
      const group = data.groups[current], selected = draft.groups[current];
      const hint = note("");
      const grid = el("div", "bl-grid");
      const search = el("input", "bl-search");
      search.type = "search";
      search.placeholder = "搜索本组作品";
      search.setAttribute("aria-label", search.placeholder);
      const only = el("input");
      only.type = "checkbox";
      const empty = note("没有符合条件的作品。");
      function refresh() {
        const key = search.value.trim().toLowerCase();
        const n = selected.length;
        let visible = 0;
        for (const [i, card] of Array.from(grid.children).entries()) {
          const work = group[i];
          const check = card.firstChild;
          const on = selected.includes(work.id);
          card.hidden = (!on && only.checked) || !(work.title + " " + (work.original_title || "")).toLowerCase().includes(key);
          check.setAttribute("aria-pressed", String(on));
          check.disabled = !on && n >= data.max;
          check.lastChild.textContent = on ? "✓" : "+";
          if (!card.hidden) visible++;
        }
        empty.hidden = visible > 0;
        hint.textContent = "本组共 " + group.length + " 部，选 " + data.min + "–" + data.max + " 部。" +
          (n < data.min ? "还需选 " + (data.min - n) + " 部。" : n === data.max ? "已选满。" : "本组已达标。");
      }
      for (const work of group) {
        const check = button(cover(work), () => {
          if (submitting) return;
          const index = selected.indexOf(work.id);
          if (index >= 0) selected.splice(index, 1);
          else if (selected.length < data.max) selected.push(work.id);
          refresh();
          changed();
        }, "bl-select");
        check.setAttribute("aria-label", "选择《" + work.title + "》");
        check.append(el("span", "bl-check"));
        grid.append(el("article", "bl-poster", check, detail(work)));
      }
      search.addEventListener("input", refresh);
      only.addEventListener("change", refresh);
      area.replaceChildren(el("div", "bl-row", hint, el("div", "bl-tools", search, el("label", "", only, "只看已选"))), grid, empty);
      refresh();
    }

    function enableSwaps(list, ids) {
      const cards = [...list.querySelectorAll(".bl-title")];
      const handles = cards.map((card, i) => {
        const image = card.querySelector(".bl-cover");
        const handle = el("button", "bl-move");
        handle.type = "button";
        handle.setAttribute("aria-label", "交换《" + works.get(ids[i]).title + "》的位置");
        image.replaceWith(handle);
        handle.append(image);
        return handle;
      });
      bindTierSwaps(cards, handles, (from, index) => {
        if (submitting || issue) return;
        [ids[from], ids[index]] = [ids[index], ids[from]];
        const answer = draft.answers[current];
        if (answer !== "adjusted" && !answer.endsWith("!")) draft.answers[current] += "!";
        drawVoting();
        changed();
        area.querySelectorAll(".bl-move")[index]?.focus({ preventScroll: true });
      });
    }

    function shelf(ids, provisional = false, comparing = new Set()) {
      const list = el("div", "bl-shelf");
      tiers.forEach((grade, index) => {
        const row = el("div", "bl-tier", el("strong", "", grade, el("small", "", (4 - index) + " 分")));
        for (let slot = 0; slot < 3; slot++) {
          const work = works.get(ids[3 * index + slot]);
          if (!work) {
            const empty = el("span", "bl-empty", "—");
            empty.setAttribute("aria-hidden", "true");
            row.append(empty);
            continue;
          }
          const card = el("div", "bl-title", cover(work), detail(work));
          card.dataset.work = work.id;
          card.classList.toggle("bl-title-comparing", comparing.has(work.id));
          row.append(card);
        }
        list.append(row);
      });
      const board = el("div", "bl-board", el("h3", "", letter(current) + " 组 · " + (provisional ? "暂定分档" : "我的分档")));
      board.dataset.group = current;
      if (provisional && comparing.size) {
        board.append(note("已定位的作品会随新作品进入而重新分档。底部标线代表当前的比较对象。"));
      }
      if (!provisional) enableSwaps(list, ids);
      board.append(list);
      return board;
    }

    function drawVoting(previous = []) {
      cancelQuestionTransition();
      clearInterval(timer);
      answerNow = undoNow = null;
      const i = current;
      const group = data.groups[i];
      const answers = draft.answers[i];
      const adjusted = answers === "adjusted";
      const manual = answers.endsWith("!");
      const { blocks, pair, compared } = adjusted ? { blocks: [] } : replay(group.map(work => work.id), answers.replace(/!$/, ""));
      const count = comparisonCount(answers);
      const motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      const oldBoard = area.querySelector('.bl-board[data-group="' + i + '"]');
      const oldPositions = new Map();
      if (motion && oldBoard) {
        for (const card of oldBoard.querySelectorAll(".bl-title[data-work]")) {
          oldPositions.set(card.dataset.work, card.getBoundingClientRect());
        }
      }
      function animateShelf() {
        if (!motion || !oldBoard) return;
        for (const card of area.querySelectorAll(".bl-board .bl-title[data-work]")) {
          const prior = oldPositions.get(card.dataset.work);
          const now = card.getBoundingClientRect();
          if (!prior) {
            card.animate([{ opacity: 0, transform: "translateY(5px)" }, { opacity: 1, transform: "none" }],
              { duration: 190, easing: "ease-out" });
          } else {
            const dx = prior.left - now.left;
            const dy = prior.top - now.top;
            // A different screen may move the whole board out of view.
            if (Math.abs(dx) + Math.abs(dy) < 2 || Math.abs(dy) > 240) continue;
            card.animate([{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }],
              { duration: 240, easing: "cubic-bezier(.2,.75,.25,1)" });
          }
        }
      }
      const undo = button("↶ 撤销上一步", () => undoNow?.());
      undo.disabled = !count || adjusted;
      undo.hidden = adjusted;
      if (manual) undo.textContent = "恢复比较结果";
      undoNow = () => {
        const latest = draft.answers[i];
        if (adjusted || !comparisonCount(latest) || submitting || !active()) return;
        if (manual) {
          draft.answers[i] = latest.slice(0, -1);
          draft.groups[i] = distribute(blocks, picks[i]).ids;
          drawVoting();
          changed();
          return;
        }
        if (picks[i].length) picks[i].pop();
        else draft.answers[i] = latest.slice(0, -1);
        draft.groups[i] = [];
        drawVoting();
        changed();
      };
      if (!pair) {
        const tie = distribute(blocks, picks[i]);
        if (complete(i)) {
          const tools = el("div", "bl-tools", undo);
          if (distribute(blocks, []).left) {
            tools.append(button("重分并列作品", () => {
              draft.groups[i] = [];
              draft.answers[i] = answers.replace(/!$/, "");
              picks[i] = [];
              drawVoting();
              changed();
            }));
          }
          tools.append(button("本组重新比较", async () => {
            if (!await confirmAction(root, "将清空本组比较记录，其他组和已提交的选票不受影响。", "重新比较")) return;
            draft.groups[i] = [];
            draft.answers[i] = insertionPrefix;
            picks[i] = [];
            drawVoting();
            changed();
          }));
          area.replaceChildren(el("div", "bl-row", note("拖动封面或依次点选两张封面交换位置，可跨档调整。提交后计票。"), tools), shelf(draft.groups[i]));
        } else if (tie.left) {
          const pool = el("div", "bl-grid");
          for (const id of tie.left) {
            const work = works.get(id);
            const select = button(cover(work), () => {
              picks[i].push(id);
              const result = distribute(blocks, picks[i]);
              if (!result.left) draft.groups[i] = result.ids;
              drawVoting();
              changed();
            }, "bl-select");
            select.setAttribute("aria-label", "将《" + work.title + "》放入 " + tie.tier + " 档");
            select.append(el("span", "bl-check", "+"));
            pool.append(el("article", "bl-poster", select, detail(work)));
          }
          area.replaceChildren(el("div", "bl-row", el("h2", "", "还需选 " + tie.need + " 部放入 " + tie.tier + " 档"), undo),
            note("这些作品在比较中并列，跨越了分档线。点击封面安排位置，每次选择后自动保存。"),
            pool, shelf(tie.ids, true));
        }
        animateShelf();
        return;
      }

      const compare = el("div", "bl-compare");
      const pairKeys = pair.map(block => block.join(","));
      const choices = [];
      const counter = el("span", "", "10 秒");
      answerNow = answer => {
        if (submitting || !compare.isConnected || draft.answers[i] !== answers || current !== i || !active()) return;
        clearInterval(timer);
        answerNow = null;
        draft.answers[i] += answer;
        const result = replay(group.map(work => work.id), draft.answers[i]);
        if (!result.pair) {
          const split = distribute(result.blocks, []);
          if (!split.left) draft.groups[i] = split.ids;
        }
        changed();
        const focused = choices.indexOf(document.activeElement);
        const advance = () => {
          if (current !== i || !active()) return;
          const restore = focused >= 0 && compare.contains(document.activeElement);
          drawVoting(pairKeys);
          if (restore) {
            const target = area.querySelectorAll(".bl-choice")[focused] ||
              area.querySelector(".bl-options button, .bl-row button");
            target?.focus({ preventScroll: true });
          }
        };
        if (!motion) return advance();
        compare.dataset.answer = answer;
        questionTransition = setTimeout(advance, 145);
      };
      pair.forEach((block, side) => {
        const work = works.get(block[0]);
        const key = String(side + 1);
        const choose = button(cover(work, false), event => {
          if (compare.isConnected && event.detail <= 1) answerNow?.(key);
        }, "bl-choice");
        choices.push(choose);
        choose.setAttribute("aria-label", "更喜欢《" + work.title + "》");
        choose.append(el("span", "bl-choice-title", el("strong", "", work.title), el("kbd", "", key)));
        const more = el("div", "bl-more", detail(work, "作品详情 ↗"));
        if (block.length > 1) {
          more.append(el("span", "", "并列"), ...block.slice(1).map(id => detail(works.get(id))));
        }
        const panel = el("div", "bl-side", choose, more);
        if (previous[side] !== pairKeys[side]) panel.classList.add("bl-side-enter");
        compare.append(panel);
      });
      const timed = el("input");
      timed.type = "checkbox";
      timed.checked = draft.timed;
      timed.addEventListener("change", () => {
        draft.timed = timed.checked;
        drawVoting();
        changed();
      });
      const step = el("div", "bl-step", el("span", "", "第 " + (count + 1) + " 次 · 最多 33 次"),
        el("progress"));
      step.lastChild.setAttribute("aria-label", "本组比较次数");
      step.lastChild.max = 33;
      step.lastChild.value = count;
      const tie = button("差不多", event => {
        if (compare.isConnected && event.detail <= 1) answerNow?.("3");
      }, "button outline");
      tie.append(el("kbd", "", "3"));
      area.replaceChildren(el("div", "bl-row", step, el("label", "bl-clock", timed, counter, "超时选「差不多」")),
        el("h2", "bl-question", "你更喜欢哪一部？"), compare,
        compared ? "" : note("正在定位第 " + (blocks.flat().length + 1) + " / " + group.length + " 部作品"),
        el("div", "bl-options", undo, tie),
        note("点选封面，或按 1 / 2、← / →。按 3 选「差不多」，按退格键撤销。"),
        shelf(blocks.flat().map(id => !compared || compared.has(id) ? id : null), true, new Set(pair.flat())));
      animateShelf();
      if (draft.timed && active() && !issue) {
        let seconds = 10;
        timer = setInterval(() => {
          if (document.hidden || document.querySelector("dialog:modal") || !active()) return;
          counter.textContent = --seconds + " 秒";
          if (!seconds) answerNow?.("3");
        }, 1000);
      }
    }

    if (voting) document.addEventListener("keydown", event => {
      if (!active() || event.repeat || event.defaultPrevented || event.altKey ||
          event.ctrlKey || event.metaKey || event.shiftKey || submitting ||
          event.target.closest("input,textarea,select,[contenteditable=true]") || document.querySelector("dialog:modal")) return;
      const key = { "1":"1", "2":"2", "3":"3", ArrowLeft:"1", ArrowRight:"2" }[event.key];
      if (key && answerNow) {
        event.preventDefault();
        answerNow(key);
      } else if (event.key === "Backspace" && undoNow) {
        event.preventDefault();
        undoNow();
      }
    });

    function enter() {
      cancelQuestionTransition();
      clearInterval(timer);
      if (!active()) {
        answerNow = undoNow = null;
        return;
      }
      if (dirty || saving || submitting) {
        if (voting) drawVoting();
      } else load();
    }
    document.addEventListener("yanqi:viewchange", enter);
    window.addEventListener("beforeunload", event => {
      if (dirty || saving || submitting) {
        event.preventDefault();
        event.returnValue = true;
      }
    });
    enter();
  }
  init("audition");
  init("voting");
})();
