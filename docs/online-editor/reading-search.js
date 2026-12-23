(() => {
  const panel = document.querySelector("#reading-search");
  const input = panel.querySelector("#reading-input");
  const output = panel.querySelector("#reading-output");
  const status = panel.querySelector("#reading-status");
  const copy = panel.querySelector("#reading-copy");
  const clear = panel.querySelector("#reading-clear");
  const form = panel.querySelector("#reading-register");
  const term = panel.querySelector("#reading-term");
  const kana = panel.querySelector("#reading-kana");
  const registration = panel.querySelector("#reading-register-toggle");
  const addCandidate = panel.querySelector("#reading-add-candidate");
  const storageKey = "jump-caption-reading-dictionary-v1";
  const containsKanji = /[\p{Script=Han}々〆]/u;
  const toHiragana = value => value.normalize("NFKC").replace(/[ァ-ヶ]/g, char =>
    String.fromCharCode(char.charCodeAt(0) - 0x60));
  const toKatakana = value => value.replace(/[ぁ-ゖ]/g, char =>
    String.fromCharCode(char.charCodeAt(0) + 0x60));
  let entries = [];
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
    entries = saved.filter(entry => typeof entry.term === "string" && entry.term &&
      Array.isArray(entry.readings) && entry.readings.every(reading => typeof reading === "string" && reading));
  } catch { /* Search remains available when storage is unavailable. */ }
  let worker;
  let ready = false;
  let serial = 0;
  let timer;
  let result = [];

  function startWorker() {
    if (worker) return;
    status.textContent = "一般辞書を読み込み中…";
    try {
      worker = new Worker(new URL("reading-worker.js", document.baseURI));
      worker.onmessage = ({ data }) => {
        if (data.ready) {
          ready = true;
          search();
        } else if (data.error && (data.id === undefined || data.id === serial)) {
          status.textContent = data.error + " 検索欄を開き直すと再試行できます。";
          if (data.id === undefined) {
            worker.terminate();
            worker = undefined;
            ready = false;
          }
        } else if (data.id === serial) {
          finish(data.tokens, data.index);
        }
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = undefined;
        ready = false;
        status.textContent = "一般辞書を読み込めませんでした。検索欄を開き直してください。";
      };
    } catch {
      status.textContent = "一般辞書を読み込めませんでした。";
    }
  }

  // Longest registered term wins, including terms spanning multiple lexer tokens.
  function splitText(text) {
    const sorted = [...entries].sort((a, b) => b.term.length - a.term.length);
    const parts = [];
    let plain = "";
    for (let offset = 0; offset < text.length;) {
      const match = sorted.find(entry => text.startsWith(entry.term, offset));
      if (match) {
        if (plain) parts.push({ text: plain });
        plain = "";
        parts.push({ text: match.term, readings: match.readings });
        offset += match.term.length;
      } else {
        plain += text[offset++];
      }
    }
    if (plain) parts.push({ text: plain });
    return parts;
  }

  let parts = [];
  let pending = new Map();
  function search() {
    clearTimeout(timer);
    serial += 1;
    pending.clear();
    result = [];
    output.replaceChildren();
    copy.disabled = true;
    const text = input.value.trim();
    if (!text) {
      status.textContent = worker && !ready ? "一般辞書を読み込み中…" : "";
      return;
    }
    parts = splitText(text);
    if (parts.every(part => part.readings || !containsKanji.test(part.text))) {
      finish([]);
      return;
    }
    if (!ready) {
      startWorker();
      status.textContent = "一般辞書を読み込み中…";
      return;
    }
    // Send one request per unmatched span; its ID is associated with the current search.
    const requests = parts.map((part, index) => ({ part, index }))
      .filter(({ part }) => !part.readings && containsKanji.test(part.text));
    status.textContent = "変換中…";
    for (const { part, index } of requests) {
      pending.set(index, null);
      worker.postMessage({ id: serial, index, text: part.text });
    }
  }

  // Worker replies identify which unmatched span was converted.
  function finish(tokens, index) {
    if (index !== undefined) {
      pending.set(index, tokens);
      if ([...pending.values()].some(value => value === null)) return;
    }
    result = parts.flatMap((part, partIndex) => {
      if (part.readings) return [{ surface: part.text, readings: part.readings, kind: "確認済み" }];
      const parsed = pending.get(partIndex);
      if (!parsed) return [{ surface: part.text, reading: part.text, kind: "" }];
      return parsed.map(token => ({
        surface: token.surface,
        reading: token.reading || token.surface,
        kind: containsKanji.test(token.surface) ? (token.reading ? "自動変換" : "要確認") : ""
      }));
    });
    render();
  }

  function render() {
    const format = panel.querySelector("input[name=reading-format]:checked").value === "katakana"
      ? value => toKatakana(toHiragana(value)) : toHiragana;
    output.replaceChildren();
    for (const item of result) {
      const span = document.createElement("span");
      const reading = item.readings ? item.readings.map(format).join("／") : format(item.reading);
      span.textContent = reading;
      if (item.kind) {
        const badge = document.createElement("small");
        badge.textContent = item.readings?.length > 1 ? "確認済み・複数候補" : item.kind;
        span.append(badge);
      }
      output.append(span);
    }
    copy.disabled = !result.length;
    status.textContent = result.some(item => item.kind === "要確認") ? "読み方が不明な漢字が含まれています。" : "";
  }

  input.addEventListener("input", event => {
    if (!event.isComposing) {
      clearTimeout(timer);
      // Immediately invalidate any in-flight result.
      serial += 1;
      result = [];
      output.replaceChildren();
      copy.disabled = true;
      timer = setTimeout(search, 180);
    }
  });
  input.addEventListener("compositionstart", () => {
    clearTimeout(timer);
    serial += 1;
    result = [];
    output.replaceChildren();
    copy.disabled = true;
  });
  input.addEventListener("compositionend", search);
  panel.addEventListener("toggle", () => {
    if (panel.open) {
      startWorker();
      search();
    }
  });
  panel.querySelectorAll("input[name=reading-format]").forEach(radio =>
    radio.addEventListener("change", () => { if (result.length) render(); }));
  clear.addEventListener("click", () => { input.value = ""; search(); input.focus(); });
  copy.addEventListener("click", async () => {
    const format = panel.querySelector("input[name=reading-format]:checked").value === "katakana"
      ? value => toKatakana(toHiragana(value)) : toHiragana;
    const text = result.map(item => item.readings ? item.readings.map(format).join("／") : format(item.reading)).join("");
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = "コピーしました。";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(output);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = "選択した結果をコピーしてください。";
    }
  });
  registration.addEventListener("click", () => {
    form.hidden = !form.hidden;
    if (!form.hidden) {
      term.value = input.value.trim();
      kana.value = entries.find(entry => entry.term === term.value)?.readings[0] || "";
      addCandidate.checked = false;
      term.focus();
    }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const word = term.value.trim();
    const reading = toHiragana(kana.value.trim());
    if (!word || !/^[ぁ-ゖー・\s]+$/u.test(reading)) {
      status.textContent = "用語と、ひらがなまたはカタカナの読み方を入力してください。";
      return;
    }
    const previous = addCandidate.checked ? entries.find(entry => entry.term === word) : undefined;
    const next = [...entries.filter(entry => entry.term !== word),
      { term: word, readings: [...new Set([...(previous?.readings || []), reading])] }];
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      entries = next;
      form.hidden = true;
      search();
      status.textContent = "このブラウザの辞書に登録しました。";
    } catch {
      status.textContent = "辞書に保存できませんでした。";
    }
  });
})();
