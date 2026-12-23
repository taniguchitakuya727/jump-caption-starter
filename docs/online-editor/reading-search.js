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
  const dictionaryFile = panel.querySelector("#reading-dictionary-file");
  const dictionaryCount = panel.querySelector("#reading-dictionary-count");
  const dictionaryStatus = panel.querySelector("#reading-dictionary-status");
  const dictionaryExport = panel.querySelector("#reading-dictionary-export");
  const dictionaryImport = panel.querySelector("#reading-dictionary-import");
  const captionRows = document.querySelector("#caption-rows");
  const selectionButton = document.querySelector("#reading-from-selection");
  const selectionStatus = document.querySelector("#reading-selection-status");
  const dictionaryFormat = "jump-caption-reading-dictionary";
  const storageKey = "jump-caption-reading-dictionary-v1";
  const containsKanji = /[\p{Script=Han}々〆]/u;
  const toHiragana = value => value.normalize("NFKC").replace(/[ァ-ヶ]/g, char =>
    String.fromCharCode(char.charCodeAt(0) - 0x60));
  const toKatakana = value => value.replace(/[ぁ-ゖ]/g, char =>
    String.fromCharCode(char.charCodeAt(0) + 0x60));
  function normalizeEntries(source) {
    if (!Array.isArray(source)) throw new Error("用語一覧がありません。");
    const terms = new Map();
    for (const entry of source) {
      if (typeof entry?.term !== "string" || !entry.term.trim() ||
          !Array.isArray(entry.readings) || !entry.readings.length ||
          entry.readings.some(reading => typeof reading !== "string" ||
            !/^[ぁ-ゖー・\s]+$/u.test(toHiragana(reading.trim())))) {
        throw new Error("用語または読み方の形式が正しくありません。");
      }
      const word = entry.term.trim();
      const readings = entry.readings.map(reading => toHiragana(reading.trim()));
      terms.set(word, [...new Set([...(terms.get(word) || []), ...readings])]);
    }
    return [...terms].map(([term, readings]) => ({ term, readings }));
  }

  function loadEntries() {
    return normalizeEntries(JSON.parse(localStorage.getItem(storageKey) || "[]"));
  }

  let entries = [];
  try {
    entries = loadEntries();
  } catch { /* Search remains available when storage is unavailable. */ }

  function updateDictionaryCount() {
    dictionaryCount.textContent = `登録済みの用語：${entries.length}件`;
  }

  function saveEntries(next) {
    localStorage.setItem(storageKey, JSON.stringify(next));
    entries = next;
    updateDictionaryCount();
  }

  updateDictionaryCount();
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

  // A textarea keeps its selection when focus moves to a separate button.
  // Remember the active subtitle row so pointer and keyboard users can use it.
  let selectedCaptionArea = null;
  let selectedCaptionText = "";

  function rememberSelection(area) {
    if (area?.tagName !== "TEXTAREA" || !captionRows.contains(area)) return;
    selectedCaptionArea = area;
    selectedCaptionText = area.value.slice(area.selectionStart, area.selectionEnd);
    selectionStatus.textContent = "";
  }

  for (const eventName of ["focusin", "select", "keyup", "pointerup", "input"]) {
    captionRows.addEventListener(eventName, event => rememberSelection(event.target));
  }

  document.addEventListener("selectionchange", () => rememberSelection(document.activeElement));
  selectionButton.addEventListener("pointerdown", () => rememberSelection(document.activeElement));
  selectionButton.addEventListener("click", () => {
    if (!selectedCaptionArea?.isConnected || !selectedCaptionText.trim()) {
      selectionStatus.textContent = "本文で調べたい文字を選択してください。";
      return;
    }
    const area = selectedCaptionArea;
    // Read the current range if the browser retained it after focus moved.
    const selected = area.value.slice(area.selectionStart, area.selectionEnd) || selectedCaptionText;
    const text = selected.trim().slice(0, input.maxLength);
    if (!text) {
      selectionStatus.textContent = "本文で調べたい文字を選択してください。";
      return;
    }
    input.value = text;
    panel.open = true;
    search();
    panel.scrollIntoView({ block: "nearest", inline: "nearest" });
    selectionStatus.textContent = "選択した文字を検索欄に入力しました。";
  });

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
    try {
      const current = loadEntries();
      const previous = addCandidate.checked ? current.find(entry => entry.term === word) : undefined;
      const next = [...current.filter(entry => entry.term !== word),
        { term: word, readings: [...new Set([...(previous?.readings || []), reading])] }];
      saveEntries(next);
      form.hidden = true;
      search();
      status.textContent = "このブラウザの辞書に登録しました。";
    } catch {
      status.textContent = "辞書に保存できませんでした。";
    }
  });
  dictionaryExport.addEventListener("click", () => {
    try {
      const current = loadEntries();
      const payload = { format: dictionaryFormat, version: 1, entries: current };
      const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const date = new Date();
      const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")].join("-");
      link.download = `history-reading-dictionary-${day}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      dictionaryStatus.textContent = `${current.length}件の辞書を書き出しました。`;
    } catch {
      dictionaryStatus.textContent = "辞書を書き出せませんでした。";
    }
  });

  dictionaryImport.addEventListener("click", () => dictionaryFile.click());
  dictionaryFile.addEventListener("change", async () => {
    const file = dictionaryFile.files[0];
    if (!file) return;
    dictionaryImport.disabled = true;
    try {
      const payload = JSON.parse(await file.text());
      if (payload?.format !== dictionaryFormat || payload.version !== 1) {
        throw new Error("このツールで書き出した辞書JSONを選んでください。");
      }
      const incoming = normalizeEntries(payload.entries);
      const current = loadEntries();
      const merged = normalizeEntries([...current, ...incoming]);
      const previous = new Map(current.map(entry => [entry.term, new Set(entry.readings)]));
      const addedTerms = merged.length - current.length;
      const addedReadings = merged.reduce((count, entry) => count +
        entry.readings.filter(reading => !previous.get(entry.term)?.has(reading)).length, 0);
      saveEntries(merged);
      search();
      dictionaryStatus.textContent =
        `${incoming.length}件を取り込みました。追加用語 ${addedTerms}件、追加読み方 ${addedReadings}件。登録済み合計 ${merged.length}件。`;
    } catch (error) {
      dictionaryStatus.textContent = `辞書を取り込めませんでした。 ${error.message || "ファイルを確認してください。"}`;
    } finally {
      dictionaryFile.value = "";
      dictionaryImport.disabled = false;
    }
  });

  window.addEventListener("storage", event => {
    if (event.key !== storageKey && event.key !== null) return;
    try {
      entries = loadEntries();
      updateDictionaryCount();
      if (panel.open) search();
    } catch { /* Keep the current dictionary if the new data cannot be read. */ }
  });
})();
