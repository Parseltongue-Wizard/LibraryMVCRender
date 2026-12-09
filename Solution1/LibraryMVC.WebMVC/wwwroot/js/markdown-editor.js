// Документ — плоский неявний список блоків, а не дерево вкладених списків.
// Послідовні пункти bullet/numbered виглядають як один список; номер рахується за місцем.
// Стан пишеться в localStorage і читається знову під час відкриття сторінки.
(function () {
    const STORAGE_KEY = "librarymvc.notes.v1";
    const MAX_BLOCKS = 800;

    const COMMANDS = [
        { type: "paragraph", label: "Текст", hint: "Звичайний абзац", kbd: "Aa", keys: "текст абзац paragraph text p" },
        { type: "h1", label: "Заголовок 1", hint: "Великий заголовок", kbd: "#", keys: "заголовок 1 h1 heading title #" },
        { type: "h2", label: "Заголовок 2", hint: "Секція", kbd: "##", keys: "заголовок 2 h2 ##" },
        { type: "h3", label: "Заголовок 3", hint: "Підсекція", kbd: "###", keys: "заголовок 3 h3 ###" },
        { type: "bullet", label: "Маркований список", hint: "Пункт без номера", kbd: "-", keys: "список маркер маркований bullet ul - *" },
        { type: "numbered", label: "Нумерований список", hint: "Пункт із номером", kbd: "1.", keys: "список номер нумерований numbered ol 1." },
        { type: "quote", label: "Цитата", hint: "Виділена цитата", kbd: ">", keys: "цитата quote >" },
        { type: "code", label: "Код", hint: "Моноширинний блок", kbd: "```", keys: "код code ```" },
        { type: "divider", label: "Роздільник", hint: "Горизонтальна лінія", kbd: "---", keys: "роздільник лінія divider hr ---" }
    ];

    const META = {
        paragraph: { placeholder: "Текст або / для вибору типу", label: "Абзац" },
        h1: { placeholder: "Заголовок 1", label: "Заголовок 1" },
        h2: { placeholder: "Заголовок 2", label: "Заголовок 2" },
        h3: { placeholder: "Заголовок 3", label: "Заголовок 3" },
        bullet: { placeholder: "Пункт списку", label: "Маркований пункт" },
        numbered: { placeholder: "Пункт списку", label: "Нумерований пункт" },
        quote: { placeholder: "Цитата", label: "Цитата" },
        code: { placeholder: "Код", label: "Код" },
        divider: { placeholder: "", label: "Роздільник" }
    };

    const TYPES = new Set(COMMANDS.map(function (command) { return command.type; }));
    const SHORTCUTS = [
        { re: /^(#{1,3}) $/, type: function (match) { return "h" + match[1].length; } },
        { re: /^[-*+] $/, type: function () { return "bullet"; } },
        { re: /^\d+[.)] $/, type: function () { return "numbered"; } },
        { re: /^> $/, type: function () { return "quote"; } },
        { re: /^```$/, type: function () { return "code"; } },
        { re: /^---$/, type: function () { return "divider"; } }
    ];

    const app = document.getElementById("md-app");
    const titleEl = document.getElementById("md-title");
    const blocksEl = document.getElementById("md-blocks");
    const paper = document.getElementById("md-paper");
    const previewEl = document.getElementById("md-preview");
    const sourceEl = document.getElementById("md-source");
    const statusEl = document.getElementById("md-status");
    const slashEl = document.getElementById("md-slash");
    const blockMenuEl = document.getElementById("md-block-menu");

    if (!app || !titleEl || !blocksEl) return;

    let doc = { title: "", blocks: [] };
    let undoStack = [];
    let redoStack = [];
    let historyLock = false;
    let saveTimer = 0;
    const ANIM_MS = 190;
    const DRAG_THRESHOLD = 4;
    let drag = null;
    let lastDragEnd = 0;
    const slash = { open: false, blockId: null, query: "", index: 0, items: [] };
    const blockMenu = { blockId: null };

    function uid() {
        if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
        return "b" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    }

    function make(type, text) {
        return { id: uid(), type: type, text: text || "" };
    }

    function sampleDoc() {
        return {
            title: "Нотатка кафедри",
            blocks: [
                make("paragraph", "Це динамічний Markdown-редактор. Документ — неявний список блоків: кожен абзац, заголовок і пункт списку є окремим елементом, а не вкладеним деревом."),
                make("h2", "Як редагувати"),
                make("bullet", "Enter створює наступний блок, Backspace на порожньому — прибирає його"),
                make("bullet", "Команда «/» відкриває тип: текст, заголовок, список, цитата, код"),
                make("bullet", "Скорочення на початку порожнього блока: #, ##, ###, -, 1. та >"),
                make("h3", "Номер рахується за місцем у списку"),
                make("paragraph", "Пункти нижче не зібрані в окрему вкладену структуру. Сусідні нумеровані блоки самі утворюють список, а лічильник скидається, щойно ланцюжок переривається."),
                make("numbered", "Перший пункт нумерованого списку"),
                make("numbered", "Другий пункт продовжує номер сам"),
                make("quote", "Закрийте браузер і відкрийте цю сторінку знову — нотатка відновиться з localStorage."),
                make("paragraph", "")
            ]
        };
    }

    function ukBlocks(count) {
        const n10 = count % 10;
        const n100 = count % 100;
        if (n10 === 1 && n100 !== 11) return "блок";
        if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return "блоки";
        return "блоків";
    }

    function setStatus(text, isError) {
        statusEl.textContent = text;
        statusEl.classList.toggle("is-error", !!isError);
    }

    function savedMessage(prefix) {
        const time = new Date().toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" });
        return prefix + " о " + time + " · " + doc.blocks.length + " " + ukBlocks(doc.blocks.length);
    }

    function restoredMessage(updatedAt) {
        const count = doc.blocks.length + " " + ukBlocks(doc.blocks.length);
        const date = updatedAt ? new Date(updatedAt) : null;
        if (date && !Number.isNaN(date.getTime())) {
            const formatted = date.toLocaleString("uk-UA", {
                day: "2-digit",
                month: "2-digit",
                hour: "2-digit",
                minute: "2-digit"
            });
            return "Відновлено з localStorage · збережено " + formatted + " · " + count;
        }
        return "Відновлено з localStorage · " + count;
    }

    function sanitize(raw) {
        if (!raw || typeof raw !== "object" || !Array.isArray(raw.blocks)) return null;
        const seen = new Set();
        const blocks = [];
        raw.blocks.forEach(function (item) {
            if (!item || !TYPES.has(item.type) || typeof item.text !== "string") return;
            let id = typeof item.id === "string" && item.id ? item.id : uid();
            if (seen.has(id)) id = uid();
            seen.add(id);
            blocks.push({
                id: id,
                type: item.type,
                text: item.type === "divider" ? "" : item.text
            });
        });
        if (!blocks.length) return null;
        return {
            title: typeof raw.title === "string" ? raw.title : "",
            blocks: blocks.slice(0, MAX_BLOCKS)
        };
    }

    function load() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            const next = sanitize(parsed);
            if (!next) return null;
            return { doc: next, updatedAt: parsed.updatedAt || null };
        } catch (error) {
            return null;
        }
    }

    function persist(showStatus) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({
                title: doc.title,
                blocks: doc.blocks,
                updatedAt: new Date().toISOString()
            }));
            if (showStatus) setStatus(savedMessage("Збережено в localStorage"));
            return true;
        } catch (error) {
            setStatus("Не вдалося записати документ у localStorage цього браузера", true);
            return false;
        }
    }

    function saveNow() {
        clearTimeout(saveTimer);
        saveTimer = 0;
        persist(true);
    }

    function scheduleSave() {
        if (!persist(false)) return;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(function () {
            setStatus(savedMessage("Збережено в localStorage"));
        }, 300);
    }

    function snapshot(focusId, caret) {
        return JSON.stringify({
            title: doc.title,
            blocks: doc.blocks,
            focusId: focusId || null,
            caret: caret == null ? null : caret
        });
    }

    function remember(focusId, caret) {
        if (historyLock) return;
        const snap = snapshot(focusId, caret);
        if (undoStack[undoStack.length - 1] === snap) return;
        undoStack.push(snap);
        if (undoStack.length > 200) undoStack.shift();
        redoStack = [];
        refreshHistoryButtons();
    }

    function restore(snap) {
        const data = JSON.parse(snap);
        const next = sanitize(data);
        if (!next) return;
        historyLock = true;
        doc = next;
        renderTitle();
        if (data.focusId === "title") {
            rebuild(null);
            titleEl.focus();
            setCaret(titleEl, data.caret || 0);
        } else if (data.focusId && doc.blocks.some(function (block) { return block.id === data.focusId; })) {
            rebuild({ id: data.focusId, caret: data.caret });
        } else {
            rebuild(null);
        }
        historyLock = false;
        refreshHistoryButtons();
        if (app.dataset.mode === "preview") previewEl.innerHTML = toPreviewHtml(doc);
        if (app.dataset.mode === "source") sourceEl.textContent = toMarkdown(doc);
        saveNow();
    }

    function undo() {
        if (undoStack.length < 2) return;
        redoStack.push(undoStack.pop());
        restore(undoStack[undoStack.length - 1]);
    }

    function redo() {
        if (!redoStack.length) return;
        const snap = redoStack.pop();
        undoStack.push(snap);
        restore(snap);
    }

    function refreshHistoryButtons() {
        const undoButton = document.getElementById("md-undo");
        const redoButton = document.getElementById("md-redo");
        if (undoButton) undoButton.disabled = undoStack.length < 2;
        if (redoButton) redoButton.disabled = redoStack.length === 0;
    }

    function indexOf(id) {
        return doc.blocks.findIndex(function (block) { return block.id === id; });
    }

    function escapeHtml(value) {
        return String(value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function inline(value) {
        let html = escapeHtml(value);
        html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
        html = html.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
        html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
        html = html.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
        return html.replace(/\n/g, "<br>");
    }

    function toPreviewHtml(current) {
        const parts = [];
        if (current.title.trim()) parts.push("<h1>" + inline(current.title.trim()) + "</h1>");
        let index = 0;
        while (index < current.blocks.length) {
            const block = current.blocks[index];
            if (block.type === "bullet" || block.type === "numbered") {
                const tag = block.type === "bullet" ? "ul" : "ol";
                const items = [];
                while (index < current.blocks.length && current.blocks[index].type === block.type) {
                    const body = current.blocks[index].text.length ? inline(current.blocks[index].text) : "<br>";
                    items.push("<li>" + body + "</li>");
                    index += 1;
                }
                parts.push("<" + tag + ">" + items.join("") + "</" + tag + ">");
                continue;
            }
            if (block.type === "divider") parts.push("<hr>");
            else if (block.type === "h1") parts.push("<h1>" + inline(block.text) + "</h1>");
            else if (block.type === "h2") parts.push("<h2>" + inline(block.text) + "</h2>");
            else if (block.type === "h3") parts.push("<h3>" + inline(block.text) + "</h3>");
            else if (block.type === "quote") parts.push("<blockquote>" + (block.text.length ? inline(block.text) : "<br>") + "</blockquote>");
            else if (block.type === "code") parts.push("<pre><code>" + escapeHtml(block.text) + "</code></pre>");
            else if (block.text.trim()) parts.push("<p>" + inline(block.text) + "</p>");
            index += 1;
        }
        return parts.join("") || '<p class="md-preview-empty">Порожня нотатка</p>';
    }

    function toMarkdown(current) {
        const lines = [];
        if (current.title.trim()) lines.push("# " + current.title.trim(), "");
        let index = 0;
        while (index < current.blocks.length) {
            const block = current.blocks[index];
            if (block.type === "bullet" || block.type === "numbered") {
                const numbered = block.type === "numbered";
                let number = 1;
                while (index < current.blocks.length && current.blocks[index].type === block.type) {
                    const prefix = numbered ? number + ". " : "- ";
                    const pad = " ".repeat(prefix.length);
                    lines.push(prefix + current.blocks[index].text.replace(/\n/g, "\n" + pad));
                    number += 1;
                    index += 1;
                }
                lines.push("");
                continue;
            }
            if (block.type === "divider") lines.push("---", "");
            else if (block.type === "h1") lines.push("# " + block.text, "");
            else if (block.type === "h2") lines.push("## " + block.text, "");
            else if (block.type === "h3") lines.push("### " + block.text, "");
            else if (block.type === "quote") lines.push(block.text.split("\n").map(function (line) { return "> " + line; }).join("\n"), "");
            else if (block.type === "code") {
                const fence = block.text.includes("```") ? "````" : "```";
                lines.push(fence, block.text, fence, "");
            } else if (block.text.trim()) lines.push(block.text, "");
            index += 1;
        }
        const markdown = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
        return markdown ? markdown + "\n" : "\n";
    }

    function fileName() {
        const base = doc.title.trim() || "нотатка";
        const clean = base.replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
        return (clean || "нотатка") + ".md";
    }

    function attrSelector(id) {
        return '[data-id="' + String(id).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"]';
    }

    function offsetOf(root, container, containerOffset) {
        if (!root.contains(container)) return 0;
        const range = document.createRange();
        range.selectNodeContents(root);
        try {
            range.setEnd(container, containerOffset);
        } catch (error) {
            return (root.textContent || "").length;
        }
        return range.toString().length;
    }

    function getCaret(el) {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return 0;
        const range = selection.getRangeAt(0);
        if (!el.contains(range.endContainer)) return 0;
        return offsetOf(el, range.endContainer, range.endOffset);
    }

    function getSelectionOffsets(el) {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return null;
        const range = selection.getRangeAt(0);
        if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
        return {
            start: offsetOf(el, range.startContainer, range.startOffset),
            end: offsetOf(el, range.endContainer, range.endOffset),
            collapsed: range.collapsed
        };
    }

    function setCaret(el, offset) {
        const selection = window.getSelection();
        if (!selection) return;
        const range = document.createRange();
        const nodes = Array.prototype.filter.call(el.childNodes, function (node) {
            return node.nodeType === Node.TEXT_NODE;
        });
        if (!nodes.length) {
            range.setStart(el, 0);
            range.collapse(true);
        } else {
            let left = Math.max(0, offset);
            let placed = false;
            for (let i = 0; i < nodes.length; i += 1) {
                const node = nodes[i];
                if (left <= node.textContent.length) {
                    range.setStart(node, left);
                    placed = true;
                    break;
                }
                left -= node.textContent.length;
            }
            if (!placed) {
                const last = nodes[nodes.length - 1];
                range.setStart(last, last.textContent.length);
            }
            range.collapse(true);
        }
        selection.removeAllRanges();
        selection.addRange(range);
    }

    function readRich(el) {
        const hasText = Array.prototype.some.call(el.childNodes, function (node) {
            return node.nodeType === Node.TEXT_NODE && node.textContent.replace(/\u00a0/g, " ").trim() !== "";
        });
        if (!hasText && el.querySelector("br, div, p")) {
            const nestedText = (el.textContent || "").replace(/\u00a0/g, " ").trim();
            if (!nestedText) return "";
        }
        const parts = [];
        Array.prototype.forEach.call(el.childNodes, function (node) {
            if (node.nodeName === "DIV" || node.nodeName === "P") {
                if (parts.length) parts.push("\n");
                parts.push((node.textContent || "").replace(/\u00a0/g, " "));
            } else if (node.nodeName === "BR") {
                parts.push("\n");
            } else {
                parts.push((node.textContent || "").replace(/\u00a0/g, " "));
            }
        });
        return parts.join("");
    }

    function numberMap(blocks) {
        const map = new Map();
        let number = 0;
        blocks.forEach(function (block) {
            if (block.type === "numbered") {
                number += 1;
                map.set(block.id, number);
            } else {
                number = 0;
            }
        });
        return map;
    }

    function renderTitle() {
        titleEl.textContent = doc.title;
        titleEl.classList.toggle("is-empty", doc.title.trim().length === 0);
    }

    function closeSlash() {
        slash.open = false;
        slash.blockId = null;
        slash.query = "";
        slash.index = 0;
        slash.items = [];
        slashEl.classList.add("d-none");
        slashEl.replaceChildren();
    }

    function closeBlockMenu() {
        blockMenu.blockId = null;
        blockMenuEl.classList.add("d-none");
        blockMenuEl.replaceChildren();
    }

    function closeMenus() {
        closeSlash();
        closeBlockMenu();
    }

    function placeMenu(menu, x, y) {
        menu.classList.remove("d-none");
        menu.style.visibility = "hidden";
        menu.style.left = "0px";
        menu.style.top = "0px";
        const rect = menu.getBoundingClientRect();
        const left = Math.min(Math.max(8, x), Math.max(8, window.innerWidth - rect.width - 8));
        let top = y;
        if (top + rect.height > window.innerHeight - 8) top = Math.max(8, y - rect.height - 8);
        menu.style.left = left + "px";
        menu.style.top = top + "px";
        menu.style.visibility = "visible";
    }

    function menuButton(label, hint, extra) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "md-menu-item" + (extra.active ? " is-active" : "") + (extra.current ? " is-current" : "");
        button.disabled = !!extra.disabled;
        if (extra.role) button.setAttribute("role", extra.role);
        const text = document.createElement("span");
        const title = document.createElement("span");
        title.className = "md-menu-label";
        title.textContent = label;
        text.appendChild(title);
        if (hint) {
            const sub = document.createElement("span");
            sub.className = "md-menu-hint";
            sub.textContent = hint;
            text.appendChild(sub);
        }
        button.appendChild(text);
        if (extra.kbd) {
            const kbd = document.createElement("kbd");
            kbd.textContent = extra.kbd;
            button.appendChild(kbd);
        }
        button.addEventListener("mousedown", function (event) {
            event.preventDefault();
            event.stopPropagation();
            if (button.disabled) return;
            extra.onSelect();
        });
        return button;
    }

    function caption(text) {
        const node = document.createElement("div");
        node.className = "md-menu-caption";
        node.textContent = text;
        return node;
    }

    function separator() {
        const node = document.createElement("div");
        node.className = "md-menu-sep";
        return node;
    }

    function renderSlash() {
        slashEl.replaceChildren();
        if (!slash.items.length) {
            const empty = document.createElement("div");
            empty.className = "md-menu-empty";
            empty.textContent = "Немає такого типу";
            slashEl.appendChild(empty);
            return;
        }
        slash.items.forEach(function (command, index) {
            const button = menuButton(command.label, command.hint, {
                kbd: command.kbd,
                active: index === slash.index,
                role: "option",
                onSelect: function () { applyCommand(command.type); }
            });
            button.setAttribute("aria-selected", index === slash.index ? "true" : "false");
            button.addEventListener("mouseenter", function () {
                slash.index = index;
                Array.prototype.forEach.call(slashEl.querySelectorAll(".md-menu-item"), function (item, itemIndex) {
                    const active = itemIndex === index;
                    item.classList.toggle("is-active", active);
                    item.setAttribute("aria-selected", active ? "true" : "false");
                });
            });
            slashEl.appendChild(button);
        });
        const active = slashEl.querySelector(".is-active");
        if (active && active.scrollIntoView) active.scrollIntoView({ block: "nearest" });
    }

    function caretRect(fallback) {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return fallback;
        const range = selection.getRangeAt(0);
        const rect = (range.getClientRects()[0]) || range.getBoundingClientRect();
        if (!rect || (rect.top === 0 && rect.bottom === 0)) return fallback;
        return rect;
    }

    function updateSlash(block, el) {
        if (!block || block.type === "code" || block.type === "divider") {
            closeSlash();
            return;
        }
        const match = /^\/([^\n]*)$/.exec(block.text);
        if (!match) {
            closeSlash();
            return;
        }
        const query = match[1].trim().toLowerCase();
        if (slash.blockId !== block.id || slash.query !== query) slash.index = 0;
        slash.open = true;
        slash.blockId = block.id;
        slash.query = query;
        slash.items = COMMANDS.filter(function (command) {
            if (!query) return true;
            return command.label.toLowerCase().indexOf(query) !== -1 || command.keys.indexOf(query) !== -1;
        });
        if (slash.index >= slash.items.length) slash.index = Math.max(0, slash.items.length - 1);
        renderSlash();
        const rect = caretRect(el.getBoundingClientRect());
        placeMenu(slashEl, rect.left, rect.bottom + 6);
    }

    function moveSlash(delta) {
        if (!slash.items.length) return;
        slash.index = Math.max(0, Math.min(slash.items.length - 1, slash.index + delta));
        renderSlash();
    }

    function focusBlock(id, caret) {
        const block = doc.blocks.find(function (item) { return item.id === id; });
        if (!block) return;
        const row = blocksEl.querySelector(attrSelector(id));
        if (!row) return;
        if (block.type === "divider") {
            closeSlash();
            row.focus();
            return;
        }
        const content = row.querySelector(".md-content");
        if (!content) return;
        content.focus();
        const length = block.text.length;
        setCaret(content, caret == null ? length : Math.max(0, Math.min(caret, length)));
        updateSlash(block, content);
    }

    function rebuild(focus) {
        closeMenus();
        const numbers = numberMap(doc.blocks);
        blocksEl.replaceChildren();
        doc.blocks.forEach(function (block) {
            blocksEl.appendChild(createBlock(block, numbers));
        });
        if (focus) focusBlock(focus.id, focus.caret);
    }

    function setType(block, type, caret) {
        block.type = type;
        if (type === "divider") block.text = "";
        const nextCaret = type === "divider" ? 0 : (caret == null ? block.text.length : caret);
        remember(block.id, nextCaret);
        rebuild({ id: block.id, caret: nextCaret });
        saveNow();
    }

    function applyCommand(type) {
        const block = doc.blocks.find(function (item) { return item.id === slash.blockId; });
        if (!block) return;
        block.text = "";
        closeSlash();
        setType(block, type, 0);
    }

    function tryShortcut(block, el) {
        if (block.type === "code") return false;
        if (getCaret(el) !== block.text.length) return false;
        for (let i = 0; i < SHORTCUTS.length; i += 1) {
            const rule = SHORTCUTS[i];
            const match = rule.re.exec(block.text);
            if (!match) continue;
            block.type = rule.type(match);
            block.text = "";
            closeSlash();
            remember(block.id, 0);
            rebuild({ id: block.id, caret: 0 });
            saveNow();
            return true;
        }
        return false;
    }

    function splitBlock(block, start, end) {
        if (doc.blocks.length >= MAX_BLOCKS) {
            setStatus("Досягнуто межі в " + MAX_BLOCKS + " блоків", true);
            return;
        }
        const before = block.text.slice(0, start);
        const after = block.text.slice(end);
        block.text = before;
        let nextType = "paragraph";
        if (block.type === "bullet" || block.type === "numbered" || block.type === "quote") nextType = block.type;
        const next = make(nextType, after);
        doc.blocks.splice(indexOf(block.id) + 1, 0, next);
        remember(next.id, 0);
        rebuild({ id: next.id, caret: 0 });
        saveNow();
    }

    function handleCodeEnter(block, content, selection) {
        const before = block.text.slice(0, selection.start);
        const after = block.text.slice(selection.end);
        if (after.length === 0 && before.endsWith("\n")) {
            block.text = before.slice(0, -1);
            if (doc.blocks.length >= MAX_BLOCKS) {
                setStatus("Досягнуто межі в " + MAX_BLOCKS + " блоків", true);
                return;
            }
            const next = make("paragraph", "");
            doc.blocks.splice(indexOf(block.id) + 1, 0, next);
            remember(next.id, 0);
            rebuild({ id: next.id, caret: 0 });
            saveNow();
            return;
        }
        const nextText = before + "\n" + after;
        block.text = nextText;
        content.textContent = nextText;
        setCaret(content, before.length + 1);
        content.classList.toggle("is-empty", nextText.length === 0);
        remember(block.id, before.length + 1);
        scheduleSave();
    }

    function removeBlock(block) {
        const index = indexOf(block.id);
        if (index < 0) return;
        const previous = doc.blocks[index - 1];
        doc.blocks.splice(index, 1);
        if (!doc.blocks.length) doc.blocks.push(make("paragraph", ""));
        const focus = previous || doc.blocks[0];
        const caret = previous ? previous.text.length : 0;
        remember(focus.id, caret);
        rebuild({ id: focus.id, caret: caret });
        saveNow();
    }

    function mergeBackward(block) {
        const index = indexOf(block.id);
        if (index < 0) return;
        if (block.text.length === 0 && block.type !== "paragraph") {
            setType(block, "paragraph", 0);
            return;
        }
        if (index === 0) {
            if (block.type !== "paragraph") setType(block, "paragraph", 0);
            return;
        }
        const previous = doc.blocks[index - 1];
        if (previous.type === "divider") {
            doc.blocks.splice(index - 1, 1);
            remember(block.id, 0);
            rebuild({ id: block.id, caret: 0 });
            saveNow();
            return;
        }
        if (block.text.length === 0) {
            doc.blocks.splice(index, 1);
            remember(previous.id, previous.text.length);
            rebuild({ id: previous.id, caret: previous.text.length });
            saveNow();
            return;
        }
        const caret = previous.text.length;
        previous.text += block.text;
        doc.blocks.splice(index, 1);
        remember(previous.id, caret);
        rebuild({ id: previous.id, caret: caret });
        saveNow();
    }

    function mergeForward(block) {
        const index = indexOf(block.id);
        if (index < 0 || index === doc.blocks.length - 1) return;
        const next = doc.blocks[index + 1];
        if (next.type === "divider") {
            doc.blocks.splice(index + 1, 1);
            remember(block.id, block.text.length);
            rebuild({ id: block.id, caret: block.text.length });
            saveNow();
            return;
        }
        const caret = block.text.length;
        block.text += next.text;
        doc.blocks.splice(index + 1, 1);
        remember(block.id, caret);
        rebuild({ id: block.id, caret: caret });
        saveNow();
    }

    function neighbor(block, direction, edge) {
        const index = indexOf(block.id) + direction;
        if (index < 0 || index >= doc.blocks.length) return;
        const target = doc.blocks[index];
        const caret = target.type === "divider" ? 0 : (edge === "end" ? target.text.length : 0);
        focusBlock(target.id, caret);
    }

    function duplicateBlock(block) {
        if (doc.blocks.length >= MAX_BLOCKS) {
            setStatus("Досягнуто межі в " + MAX_BLOCKS + " блоків", true);
            return;
        }
        const copy = make(block.type, block.text);
        doc.blocks.splice(indexOf(block.id) + 1, 0, copy);
        const caret = copy.type === "divider" ? 0 : copy.text.length;
        remember(copy.id, caret);
        rebuild({ id: copy.id, caret: caret });
        saveNow();
    }

    // ---- Сортування
    function prefersReducedMotion() {
        return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    }

    function rowsOf() {
        return Array.prototype.slice.call(blocksEl.children);
    }

    function captureTops() {
        const tops = new Map();
        rowsOf().forEach(function (row) { tops.set(row, row.getBoundingClientRect().top); });
        return tops;
    }

    function playFlip(before) {
        const rows = rowsOf();
        rows.forEach(function (row) {
            row.style.transition = "none";
            row.style.transform = "";
        });
        if (prefersReducedMotion()) return;
        const moved = [];
        rows.forEach(function (row) {
            const previous = before.get(row);
            if (previous == null) return;
            const delta = previous - row.getBoundingClientRect().top;
            if (Math.abs(delta) >= 1) moved.push({ row: row, delta: delta });
        });
        if (!moved.length) return;
        moved.forEach(function (item) { item.row.style.transform = "translateY(" + item.delta + "px)"; });
        void blocksEl.offsetHeight;
        moved.forEach(function (item) {
            item.row.style.transition = "transform " + ANIM_MS + "ms cubic-bezier(0.2, 0.8, 0.2, 1)";
            item.row.style.transform = "";
        });
    }

    // Номери нумерованих пунктів рахуються за порядком у DOM, тож оновлюються вже під час перетягування.
    function refreshMarkers() {
        const byId = new Map(doc.blocks.map(function (block) { return [block.id, block]; }));
        let number = 0;
        rowsOf().forEach(function (row) {
            const block = byId.get(row.dataset.id);
            if (!block) return;
            if (block.type === "numbered") {
                number += 1;
                const marker = row.querySelector(".md-marker");
                if (marker) marker.textContent = number + ".";
            } else {
                number = 0;
            }
        });
    }

    function moveBlock(block, direction) {
        const index = indexOf(block.id);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= doc.blocks.length) return;
        const row = blocksEl.querySelector(attrSelector(block.id));
        const active = document.activeElement;
        const hadFocus = !!(row && active && row.contains(active) && active.classList.contains("md-content"));
        const caret = hadFocus ? getCaret(active) : 0;
        closeMenus();
        const item = doc.blocks.splice(index, 1)[0];
        doc.blocks.splice(target, 0, item);
        if (row) {
            const sibling = direction < 0 ? row.previousElementSibling : row.nextElementSibling;
            if (sibling) {
                const before = captureTops();
                if (direction < 0) blocksEl.insertBefore(row, sibling);
                else blocksEl.insertBefore(sibling, row);
                refreshMarkers();
                playFlip(before);
            }
            remember(item.id, caret);
            focusBlock(item.id, caret);
        } else {
            remember(item.id, 0);
            rebuild({ id: item.id, caret: 0 });
        }
        saveNow();
    }

    function preventDefaultHandler(event) {
        event.preventDefault();
    }

    function beginPress(event, row, block) {
        if (event.button !== 0 || drag) return;
        drag = {
            id: block.id,
            row: row,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            clientX: event.clientX,
            clientY: event.clientY,
            offsetY: 0,
            originNext: row.nextElementSibling,
            ghost: null,
            raf: 0,
            active: false
        };
        document.addEventListener("pointermove", onDragMove);
        document.addEventListener("pointerup", onDragEnd);
        document.addEventListener("pointercancel", onDragCancel);
        document.addEventListener("keydown", onDragKey, true);
    }

    function activateDrag() {
        const rect = drag.row.getBoundingClientRect();
        drag.offsetY = drag.startY - rect.top;
        const ghost = drag.row.cloneNode(true);
        ghost.classList.add("md-ghost");
        ghost.removeAttribute("data-id");
        ghost.removeAttribute("tabindex");
        ghost.setAttribute("aria-hidden", "true");
        Array.prototype.forEach.call(ghost.querySelectorAll("[contenteditable]"), function (node) {
            node.removeAttribute("contenteditable");
        });
        Array.prototype.forEach.call(ghost.querySelectorAll("button"), function (node) { node.tabIndex = -1; });
        ghost.style.width = rect.width + "px";
        ghost.style.left = rect.left + "px";
        ghost.style.top = rect.top + "px";
        document.body.appendChild(ghost);
        drag.ghost = ghost;
        drag.row.classList.add("is-placeholder");
        document.body.classList.add("md-sorting");
        closeMenus();
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        const selection = window.getSelection();
        if (selection) selection.removeAllRanges();
        document.addEventListener("selectstart", preventDefaultHandler);
        drag.active = true;
        drag.raf = requestAnimationFrame(dragTick);
    }

    function updateDrag() {
        if (!drag || !drag.active) return;
        if (!drag.row.isConnected) {
            finishDrag(true);
            return;
        }
        drag.ghost.style.top = (drag.clientY - drag.offsetY) + "px";
        const pointerY = drag.clientY - blocksEl.getBoundingClientRect().top;
        let beforeNode = null;
        const rows = rowsOf();
        for (let i = 0; i < rows.length; i += 1) {
            const candidate = rows[i];
            if (candidate === drag.row) continue;
            if (candidate.offsetTop + candidate.offsetHeight / 2 > pointerY) {
                beforeNode = candidate;
                break;
            }
        }
        if (drag.row.nextElementSibling === beforeNode) return;
        const before = captureTops();
        blocksEl.insertBefore(drag.row, beforeNode);
        refreshMarkers();
        playFlip(before);
    }

    // Автопрокрутка біля країв вікна, поки блок «тримають» мишею/пальцем.
    function dragTick() {
        if (!drag || !drag.active) return;
        const edge = 72;
        let step = 0;
        if (drag.clientY < edge) step = -Math.min(18, Math.ceil((edge - drag.clientY) / 4));
        else if (drag.clientY > window.innerHeight - edge) step = Math.min(18, Math.ceil((drag.clientY - (window.innerHeight - edge)) / 4));
        if (step) {
            window.scrollBy(0, step);
            updateDrag();
        }
        if (drag) drag.raf = requestAnimationFrame(dragTick);
    }

    function onDragMove(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        drag.clientX = event.clientX;
        drag.clientY = event.clientY;
        if (!drag.active) {
            if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return;
            activateDrag();
        }
        updateDrag();
    }

    function onDragEnd(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        finishDrag(false);
    }

    function onDragCancel(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        finishDrag(true);
    }

    function onDragKey(event) {
        if (event.key !== "Escape" || !drag || !drag.active) return;
        event.preventDefault();
        event.stopPropagation();
        finishDrag(true);
    }

    function commitOrder(id) {
        const byId = new Map(doc.blocks.map(function (block) { return [block.id, block]; }));
        const next = rowsOf().map(function (row) { return byId.get(row.dataset.id); }).filter(Boolean);
        if (next.length !== doc.blocks.length) {
            rebuild(null);
            return;
        }
        const changed = next.some(function (block, index) { return block !== doc.blocks[index]; });
        if (!changed) return;
        doc.blocks = next;
        remember(id, 0);
        saveNow();
    }

    function landGhost(row, ghost) {
        document.body.classList.remove("md-sorting");
        const cleanup = function () {
            if (ghost.parentNode) ghost.remove();
            row.classList.remove("is-placeholder");
        };
        if (prefersReducedMotion() || !row.isConnected) {
            cleanup();
            return;
        }
        // Позиція за layout (без урахування ще незавершених transform-анімацій сусідів).
        const listRect = blocksEl.getBoundingClientRect();
        ghost.classList.add("is-landing");
        ghost.style.top = (listRect.top + row.offsetTop) + "px";
        ghost.style.left = (listRect.left + row.offsetLeft) + "px";
        setTimeout(cleanup, ANIM_MS + 60);
    }

    function finishDrag(cancel) {
        const current = drag;
        if (!current) return;
        drag = null;
        document.removeEventListener("pointermove", onDragMove);
        document.removeEventListener("pointerup", onDragEnd);
        document.removeEventListener("pointercancel", onDragCancel);
        document.removeEventListener("keydown", onDragKey, true);
        cancelAnimationFrame(current.raf);
        if (!current.active) return;
        document.removeEventListener("selectstart", preventDefaultHandler);
        lastDragEnd = Date.now();
        if (!current.row.isConnected) {
            document.body.classList.remove("md-sorting");
            if (current.ghost && current.ghost.parentNode) current.ghost.remove();
            return;
        }
        if (cancel) {
            const before = captureTops();
            blocksEl.insertBefore(current.row, current.originNext);
            refreshMarkers();
            playFlip(before);
        } else {
            commitOrder(current.id);
        }
        landGhost(current.row, current.ghost);
    }

    function insertInto(block, el, text) {
        const selection = getSelectionOffsets(el) || { start: block.text.length, end: block.text.length, collapsed: true };
        const next = block.text.slice(0, selection.start) + text + block.text.slice(selection.end);
        block.text = next;
        el.textContent = next;
        const caret = selection.start + text.length;
        setCaret(el, caret);
        el.classList.toggle("is-empty", next.length === 0);
        if (block.type !== "code" && tryShortcut(block, el)) return;
        updateSlash(block, el);
        remember(block.id, getCaret(el));
        scheduleSave();
    }

    function parseLine(line, inherit) {
        let match = /^(#{1,3})\s+(.*)$/.exec(line);
        if (match) return { type: "h" + match[1].length, text: match[2] };
        if (/^```\s*$/.test(line)) return { type: "code", text: "" };
        if (/^-{3,}\s*$/.test(line)) return { type: "divider", text: "" };
        match = /^[-*+]\s+(.*)$/.exec(line);
        if (match) return { type: "bullet", text: match[1] };
        match = /^\d+[.)]\s+(.*)$/.exec(line);
        if (match) return { type: "numbered", text: match[1] };
        match = /^>\s?(.*)$/.exec(line);
        if (match) return { type: "quote", text: match[1] };
        return { type: inherit || "paragraph", text: line };
    }

    function pasteLines(block, el, text) {
        const selection = getSelectionOffsets(el) || { start: block.text.length, end: block.text.length };
        const before = block.text.slice(0, selection.start);
        const after = block.text.slice(selection.end);
        const room = MAX_BLOCKS - doc.blocks.length;
        if (room <= 0) {
            setStatus("Досягнуто межі в " + MAX_BLOCKS + " блоків", true);
            return;
        }
        const lines = text.split("\n").slice(0, room + 1);
        const inherit = (block.type === "bullet" || block.type === "numbered" || block.type === "quote") ? block.type : "paragraph";
        if (before.length === 0) {
            const first = parseLine(lines[0], inherit);
            block.type = first.type;
            block.text = first.text;
        } else {
            block.text = before + lines[0];
        }
        const created = [];
        for (let i = 1; i < lines.length; i += 1) {
            const parsed = parseLine(lines[i], inherit);
            created.push(make(parsed.type, parsed.text));
        }
        if (created.length) {
            const last = created[created.length - 1];
            if (last.type === "divider") {
                if (after) created.push(make("paragraph", after));
            } else {
                last.text += after;
            }
        } else {
            block.text += after;
        }
        doc.blocks.splice(indexOf(block.id) + 1, 0, ...created);
        const focus = created.length ? created[created.length - 1] : block;
        const caret = focus.type === "divider" ? 0 : focus.text.length;
        remember(focus.id, caret);
        rebuild({ id: focus.id, caret: caret });
        saveNow();
    }

    function onPaste(block, el, event) {
        const clipboard = event.clipboardData || window.clipboardData;
        if (!clipboard) return;
        const text = clipboard.getData("text/plain");
        if (text == null) return;
        event.preventDefault();
        const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        if (block.type !== "code" && !normalized.includes("\n")) {
            const selection = getSelectionOffsets(el) || { start: block.text.length, end: block.text.length };
            const replacingAll = selection.start === 0 && selection.end === block.text.length;
            if ((block.text.length === 0 || replacingAll)) {
                const parsed = parseLine(normalized, "paragraph");
                if (parsed.type !== "paragraph") {
                    block.type = parsed.type;
                    block.text = parsed.text;
                    const caret = block.text.length;
                    remember(block.id, caret);
                    rebuild({ id: block.id, caret: caret });
                    saveNow();
                    return;
                }
            }
        }
        if (block.type === "code" || !normalized.includes("\n")) {
            insertInto(block, el, normalized);
            return;
        }
        pasteLines(block, el, normalized);
    }

    function onBlockInput(block, el) {
        if (!el.isConnected) return;
        const caret = getCaret(el);
        const rich = Array.prototype.some.call(el.childNodes, function (node) {
            return node.nodeType !== Node.TEXT_NODE;
        });
        if (rich) {
            const text = readRich(el);
            el.textContent = text;
            setCaret(el, Math.min(caret, text.length));
        }
        block.text = (el.textContent || "").replace(/\u00a0/g, " ");
        el.classList.toggle("is-empty", block.text.length === 0);
        if (tryShortcut(block, el)) return;
        updateSlash(block, el);
        remember(block.id, getCaret(el));
        scheduleSave();
    }

    function onContentKeyDown(event, block, content) {
        if (event.isComposing || event.keyCode === 229) return;
        const meta = event.ctrlKey || event.metaKey;
        if (meta && ["b", "i", "u"].indexOf(event.key.toLowerCase()) !== -1) {
            event.preventDefault();
            return;
        }
        if (event.altKey && !meta && !event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            moveBlock(block, event.key === "ArrowUp" ? -1 : 1);
            return;
        }
        if (slash.open && slash.blockId === block.id) {
            if (event.key === "ArrowDown") {
                event.preventDefault();
                moveSlash(1);
                return;
            }
            if (event.key === "ArrowUp") {
                event.preventDefault();
                moveSlash(-1);
                return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (slash.items.length) applyCommand(slash.items[slash.index].type);
                return;
            }
            if (event.key === "Escape") {
                event.preventDefault();
                closeSlash();
                return;
            }
        }
        if (event.key === "Enter" && event.shiftKey) {
            event.preventDefault();
            insertInto(block, content, "\n");
            return;
        }
        if (event.key === "Enter") {
            event.preventDefault();
            const selection = getSelectionOffsets(content) || { start: block.text.length, end: block.text.length, collapsed: true };
            if (block.type === "code" && block.text.length > 0) {
                handleCodeEnter(block, content, selection);
                return;
            }
            if (block.text.length === 0 && block.type !== "paragraph") {
                setType(block, "paragraph", 0);
                return;
            }
            splitBlock(block, selection.start, selection.end);
            return;
        }
        if (event.key === "Backspace") {
            const selection = getSelectionOffsets(content);
            if (!selection || !selection.collapsed || selection.start > 0) return;
            event.preventDefault();
            mergeBackward(block);
            return;
        }
        if (event.key === "Delete") {
            const selection = getSelectionOffsets(content);
            if (!selection || !selection.collapsed || selection.end < block.text.length) return;
            event.preventDefault();
            mergeForward(block);
            return;
        }
        if (event.shiftKey || event.altKey || meta) return;
        if (event.key === "ArrowUp") {
            const selection = getSelectionOffsets(content);
            if (selection && selection.collapsed && selection.start === 0) {
                event.preventDefault();
                neighbor(block, -1, "end");
            }
        } else if (event.key === "ArrowDown") {
            const selection = getSelectionOffsets(content);
            if (selection && selection.collapsed && selection.end === block.text.length) {
                event.preventDefault();
                neighbor(block, 1, "start");
            }
        } else if (event.key === "ArrowLeft") {
            const selection = getSelectionOffsets(content);
            if (selection && selection.collapsed && selection.start === 0) {
                event.preventDefault();
                neighbor(block, -1, "end");
            }
        } else if (event.key === "ArrowRight") {
            const selection = getSelectionOffsets(content);
            if (selection && selection.collapsed && selection.end === block.text.length) {
                event.preventDefault();
                neighbor(block, 1, "start");
            }
        }
    }

    function onDividerKey(event, block) {
        if (event.isComposing) return;
        if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            moveBlock(block, event.key === "ArrowUp" ? -1 : 1);
            return;
        }
        if (event.key === "Backspace" || event.key === "Delete") {
            event.preventDefault();
            removeBlock(block);
        } else if (event.key === "Enter") {
            event.preventDefault();
            if (doc.blocks.length >= MAX_BLOCKS) return;
            const next = make("paragraph", "");
            doc.blocks.splice(indexOf(block.id) + 1, 0, next);
            remember(next.id, 0);
            rebuild({ id: next.id, caret: 0 });
            saveNow();
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            neighbor(block, -1, "end");
        } else if (event.key === "ArrowDown") {
            event.preventDefault();
            neighbor(block, 1, "start");
        }
    }

    function openBlockMenu(block, anchor) {
        closeSlash();
        blockMenu.blockId = block.id;
        const index = indexOf(block.id);
        blockMenuEl.replaceChildren();
        blockMenuEl.appendChild(caption("Перетворити"));
        COMMANDS.forEach(function (command) {
            blockMenuEl.appendChild(menuButton(command.label, command.hint, {
                kbd: block.type === command.type ? "✓" : command.kbd,
                current: block.type === command.type,
                role: "menuitem",
                onSelect: function () {
                    closeBlockMenu();
                    if (block.type !== command.type) setType(block, command.type, block.text.length);
                }
            }));
        });
        blockMenuEl.appendChild(separator());
        blockMenuEl.appendChild(caption("Дії"));
        blockMenuEl.appendChild(menuButton("Дублювати", "Копія одразу під блоком", {
            role: "menuitem",
            onSelect: function () { closeBlockMenu(); duplicateBlock(block); }
        }));
        blockMenuEl.appendChild(menuButton("Вгору", "Поміняти місцями з попереднім", {
            role: "menuitem",
            disabled: index <= 0,
            onSelect: function () { closeBlockMenu(); moveBlock(block, -1); }
        }));
        blockMenuEl.appendChild(menuButton("Вниз", "Поміняти місцями з наступним", {
            role: "menuitem",
            disabled: index < 0 || index >= doc.blocks.length - 1,
            onSelect: function () { closeBlockMenu(); moveBlock(block, 1); }
        }));
        blockMenuEl.appendChild(menuButton("Видалити", "Прибрати блок зі списку", {
            role: "menuitem",
            onSelect: function () { closeBlockMenu(); removeBlock(block); }
        }));
        const rect = anchor.getBoundingClientRect();
        placeMenu(blockMenuEl, rect.left, rect.bottom + 4);
    }

    function createBlock(block, numbers) {
        const row = document.createElement("li");
        row.className = "md-block md-type-" + block.type;
        row.dataset.id = block.id;
        row.dataset.type = block.type;
        if (block.type === "divider") row.tabIndex = 0;

        const handle = document.createElement("button");
        handle.type = "button";
        handle.className = "md-handle";
        handle.tabIndex = -1;
        handle.title = "Потягніть, щоб змінити порядок, або клацніть для меню";
        handle.setAttribute("aria-label", "Меню блока. Перетягніть, щоб змінити порядок");
        handle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="5" cy="3" r="1.2"/><circle cx="11" cy="3" r="1.2"/><circle cx="5" cy="8" r="1.2"/><circle cx="11" cy="8" r="1.2"/><circle cx="5" cy="13" r="1.2"/><circle cx="11" cy="13" r="1.2"/></svg>';
        let pressX = 0;
        let pressY = 0;
        handle.addEventListener("pointerdown", function (event) {
            pressX = event.clientX;
            pressY = event.clientY;
            beginPress(event, row, block);
        });
        handle.addEventListener("dragstart", function (event) { event.preventDefault(); });
        handle.addEventListener("click", function (event) {
            event.stopPropagation();
            if (Date.now() - lastDragEnd < 350) return;
            if (Math.abs(event.clientX - pressX) > DRAG_THRESHOLD || Math.abs(event.clientY - pressY) > DRAG_THRESHOLD) return;
            if (blockMenu.blockId === block.id && !blockMenuEl.classList.contains("d-none")) closeBlockMenu();
            else openBlockMenu(block, handle);
        });
        row.appendChild(handle);

        if (block.type === "divider") {
            const rule = document.createElement("hr");
            rule.className = "md-rule";
            row.appendChild(rule);
            row.addEventListener("keydown", function (event) { onDividerKey(event, block); });
        } else {
            const marker = document.createElement("span");
            marker.className = "md-marker";
            marker.setAttribute("aria-hidden", "true");
            if (block.type === "bullet") marker.textContent = "•";
            else if (block.type === "numbered") marker.textContent = numbers.get(block.id) + ".";
            row.appendChild(marker);

            const content = document.createElement("div");
            content.className = "md-content" + (block.text.length ? "" : " is-empty");
            content.contentEditable = "true";
            content.spellcheck = block.type !== "code";
            content.dataset.placeholder = META[block.type].placeholder;
            content.setAttribute("role", "textbox");
            content.setAttribute("aria-multiline", "true");
            content.setAttribute("aria-label", META[block.type].label);
            content.textContent = block.text;
            content.addEventListener("beforeinput", function (event) {
                if (typeof event.inputType === "string" && event.inputType.indexOf("format") === 0) event.preventDefault();
            });
            content.addEventListener("keydown", function (event) { onContentKeyDown(event, block, content); });
            content.addEventListener("input", function (event) {
                if (event.isComposing) return;
                onBlockInput(block, content);
            });
            content.addEventListener("compositionend", function () { onBlockInput(block, content); });
            content.addEventListener("paste", function (event) { onPaste(block, content, event); });
            row.appendChild(content);
        }

        return row;
    }

    function onTitleInput() {
        const rich = Array.prototype.some.call(titleEl.childNodes, function (node) {
            return node.nodeType !== Node.TEXT_NODE;
        });
        if (rich || (titleEl.textContent || "").indexOf("\n") !== -1) {
            const caret = getCaret(titleEl);
            const text = (titleEl.textContent || "").replace(/\u00a0/g, " ").replace(/\n/g, " ");
            titleEl.textContent = text;
            setCaret(titleEl, Math.min(caret, text.length));
        }
        doc.title = (titleEl.textContent || "").replace(/\u00a0/g, " ");
        titleEl.classList.toggle("is-empty", doc.title.trim().length === 0);
        remember("title", getCaret(titleEl));
        scheduleSave();
    }

    function setMode(mode) {
        if (["edit", "preview", "source"].indexOf(mode) === -1) return;
        app.dataset.mode = mode;
        Array.prototype.forEach.call(app.querySelectorAll("[data-mode]"), function (button) {
            const active = button.dataset.mode === mode;
            button.classList.toggle("btn-library", active);
            button.classList.toggle("btn-outline-secondary", !active);
            button.setAttribute("aria-pressed", active ? "true" : "false");
        });
        if (mode === "preview") previewEl.innerHTML = toPreviewHtml(doc);
        if (mode === "source") sourceEl.textContent = toMarkdown(doc);
        closeMenus();
    }

    async function copyMarkdown() {
        const markdown = toMarkdown(doc);
        try {
            await navigator.clipboard.writeText(markdown);
            setStatus("Markdown скопійовано в буфер обміну");
        } catch (error) {
            const area = document.createElement("textarea");
            area.value = markdown;
            area.setAttribute("readonly", "");
            area.style.position = "fixed";
            area.style.left = "-9999px";
            document.body.appendChild(area);
            area.select();
            document.execCommand("copy");
            area.remove();
            setStatus("Markdown скопійовано в буфер обміну");
        }
    }

    function downloadMarkdown() {
        const blob = new Blob([toMarkdown(doc)], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName();
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        setStatus("Файл Markdown завантажено");
    }

    function clearDocument() {
        if (!window.confirm("Очистити нотатку? Текст у localStorage цього браузера буде замінено порожнім документом.")) return;
        doc = { title: "", blocks: [make("paragraph", "")] };
        remember(doc.blocks[0].id, 0);
        renderTitle();
        if (app.dataset.mode !== "edit") setMode("edit");
        rebuild({ id: doc.blocks[0].id, caret: 0 });
        saveNow();
    }

    function applyLoaded(next, message) {
        doc = next;
        undoStack = [snapshot(null, null)];
        redoStack = [];
        renderTitle();
        rebuild(null);
        refreshHistoryButtons();
        if (app.dataset.mode === "preview") previewEl.innerHTML = toPreviewHtml(doc);
        if (app.dataset.mode === "source") sourceEl.textContent = toMarkdown(doc);
        setStatus(message);
    }

    titleEl.addEventListener("input", onTitleInput);
    titleEl.addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
            event.preventDefault();
            if (!doc.blocks.length) doc.blocks.push(make("paragraph", ""));
            const first = doc.blocks[0];
            rebuild({ id: first.id, caret: 0 });
        }
    });
    titleEl.addEventListener("paste", function (event) {
        const clipboard = event.clipboardData || window.clipboardData;
        if (!clipboard) return;
        event.preventDefault();
        const text = (clipboard.getData("text/plain") || "").replace(/\s+/g, " ").trim();
        const selection = getSelectionOffsets(titleEl) || { start: doc.title.length, end: doc.title.length };
        const next = doc.title.slice(0, selection.start) + text + doc.title.slice(selection.end);
        doc.title = next;
        renderTitle();
        titleEl.focus();
        setCaret(titleEl, selection.start + text.length);
        remember("title", selection.start + text.length);
        scheduleSave();
    });

    paper.addEventListener("click", function (event) {
        if (event.target !== paper && event.target !== blocksEl) return;
        const last = doc.blocks[doc.blocks.length - 1];
        if (last && last.type === "paragraph" && last.text.length === 0) {
            focusBlock(last.id, 0);
            return;
        }
        if (doc.blocks.length >= MAX_BLOCKS) {
            setStatus("Досягнуто межі в " + MAX_BLOCKS + " блоків", true);
            return;
        }
        const block = make("paragraph", "");
        doc.blocks.push(block);
        remember(block.id, 0);
        rebuild({ id: block.id, caret: 0 });
        saveNow();
    });

    app.addEventListener("keydown", function (event) {
        const meta = event.ctrlKey || event.metaKey;
        if (!meta) return;
        const key = event.key.toLowerCase();
        if (key === "z" && !event.shiftKey) {
            event.preventDefault();
            undo();
        } else if ((key === "z" && event.shiftKey) || key === "y") {
            event.preventDefault();
            redo();
        } else if (key === "s") {
            event.preventDefault();
            saveNow();
        }
    });

    Array.prototype.forEach.call(app.querySelectorAll("[data-mode]"), function (button) {
        button.addEventListener("click", function () { setMode(button.dataset.mode); });
    });
    document.getElementById("md-undo").addEventListener("click", undo);
    document.getElementById("md-redo").addEventListener("click", redo);
    document.getElementById("md-copy").addEventListener("click", function () { copyMarkdown(); });
    document.getElementById("md-download").addEventListener("click", downloadMarkdown);
    document.getElementById("md-clear").addEventListener("click", clearDocument);

    document.addEventListener("mousedown", function (event) {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest(".md-menu") || target.closest(".md-handle")) return;
        if (slash.blockId && target.closest(attrSelector(slash.blockId))) return;
        closeMenus();
    });
    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape") closeMenus();
    });
    window.addEventListener("resize", closeMenus);
    document.addEventListener("scroll", function (event) {
        const target = event.target;
        if (target instanceof Element && target.closest(".md-menu")) return;
        closeMenus();
    }, true);

    window.addEventListener("pagehide", saveNow);
    window.addEventListener("beforeunload", saveNow);
    document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "hidden") saveNow();
    });
    window.addEventListener("storage", function (event) {
        if (event.key !== STORAGE_KEY || !event.newValue) return;
        const loaded = load();
        if (!loaded) return;
        applyLoaded(loaded.doc, "Оновлено з іншої вкладки");
    });
    window.addEventListener("pageshow", function (event) {
        if (!event.persisted) return;
        const loaded = load();
        if (!loaded) return;
        applyLoaded(loaded.doc, restoredMessage(loaded.updatedAt));
    });

    const loaded = load();
    if (loaded) {
        doc = loaded.doc;
        undoStack = [snapshot(null, null)];
        renderTitle();
        rebuild(null);
        refreshHistoryButtons();
        setStatus(restoredMessage(loaded.updatedAt));
    } else {
        doc = sampleDoc();
        undoStack = [snapshot(null, null)];
        renderTitle();
        rebuild(null);
        refreshHistoryButtons();
        saveNow();
    }
})();
