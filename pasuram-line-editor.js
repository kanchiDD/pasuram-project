const API = "https://cdnaalayiram-api.kanchitrust.workers.dev/api/pasuram-line-editor";

let currentGlobal = 0;
let dirty = false;

// "pasuram" = normal pasuram (pasuram_line_master: add / split / merge / delete)
// "kootrirukkai" (2672) / "madal" (2673, 2674) = special sections: text edits only
let currentKind = "pasuram";

function isSpecial() {
    return currentKind !== "pasuram";
}

const txtGlobal = document.getElementById("global_no");
const btnLoad = document.getElementById("loadBtn");
const btnSave = document.getElementById("saveBtn");
const btnPrev = document.getElementById("prevBtn");
const btnNext = document.getElementById("nextBtn");

const lineContainer = document.getElementById("lineContainer");
const statusBar = document.getElementById("status");
const btnAddLine = document.getElementById("addLineBtn");

function setStatus(msg, color = "green") {
    statusBar.innerHTML = msg;
    statusBar.style.color = color;
}

// The other scripts are carried across on every save (worker). A line whose
// wording changed into words not yet converted keeps its earlier conversion
// until transliterate_db.py is run: the worker names those lines here.
function reviewNote(result) {
    const rv = (result && Array.isArray(result.review)) ? result.review : [];
    if (!rv.length) return "";
    return `<br>⚠ Other scripts: ${rv.join(", ")} — new wording, earlier conversion kept. Run transliterate_db.py to convert.`;
}

function reviewColour(result) {
    return (result && Array.isArray(result.review) && result.review.length) ? "darkorange" : "green";
}

function markDirty() {
    dirty = true;
}

// ---------------------------------------------------------------
// Helpers: card creation / behaviour attachment / renumbering
// ---------------------------------------------------------------

function getCards() {
    return Array.from(lineContainer.querySelectorAll(".line-card"));
}

function escapeHtml(t) {
    return String(t ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

// Special sections (2672 / 2673 / 2674): label + text only.
// The row id and column are kept on the card so Save updates that exact line.
function createSpecialCard(line) {

    const card = document.createElement("div");
    card.className = "line-card special";
    card.dataset.refId = line.ref_id;
    card.dataset.col = line.col;

    card.innerHTML = `
        <div class="line-header">
            <div class="line-title">${escapeHtml(line.label)}</div>
        </div>

        <textarea
            class="line-text"
            spellcheck="false">${escapeHtml(line.line_text)}</textarea>

        <div class="line-buttons">
            <button type="button" class="btn-add-note">¹ Add Note</button>
        </div>
    `;

    // what the line had when loaded - Save sends only lines that differ
    card.querySelector(".line-text").dataset.original = line.line_text ?? "";

    return card;

}

function createLineCard(line) {

    const card = document.createElement("div");
    card.className = "line-card";
    card.dataset.line = line.line_no;

    card.innerHTML = `
        <div class="line-header">

            <div class="line-title">
                Line ${line.line_no}
            </div>

            <div class="group-box">

                <label>Recital Group</label>

                <input
                    type="number"
                    class="recital-group"
                    value="${line.recital_group}"
                    data-line="${line.line_no}">

            </div>

        </div>

        <textarea
            class="line-text"
            data-line="${line.line_no}"
            spellcheck="false">${line.line_text ?? ""}</textarea>

        <div class="line-buttons">
            <button type="button" class="btn-add-below">➕ Add Below</button>
            <button type="button" class="btn-split">✂ Split</button>
            <button type="button" class="btn-merge-next">⇅ Merge Next</button>
            <button type="button" class="btn-delete">🗑 Delete</button>
            <button type="button" class="btn-add-note">¹ Add Note</button>
        </div>
    `;

    return card;

}

function attachCardBehaviors(card) {

    card
        .querySelectorAll(".line-text,.recital-group")
        .forEach(x => x.addEventListener("input", markDirty));

}

function attachTamilVisaiToCard(card) {

    if (!window.TamilVisai)
        return;

    const t = card.querySelector(".line-text");

    if (t)
        TamilVisai.attach(t, { layout: "phonetic" });

}

function renumberLines() {

    getCards().forEach((card, idx) => {

        const num = idx + 1;

        card.dataset.line = num;

        const title = card.querySelector(".line-title");
        const textarea = card.querySelector(".line-text");
        const group = card.querySelector(".recital-group");

        if (title)
            title.textContent = `Line ${num}`;

        if (textarea)
            textarea.dataset.line = num;

        if (group)
            group.dataset.line = num;

    });

}

// ---------------------------------------------------------------
// Line operations: Add / Split / Merge / Delete
// ---------------------------------------------------------------

function addLineBelow(card) {


    const groupInput = card.querySelector(".recital-group");
    const groupValue = groupInput ? groupInput.value : 1;

    const newCard = createLineCard({
        line_no: 0,
        recital_group: groupValue,
        line_text: ""
    });

    attachCardBehaviors(newCard);
    attachTamilVisaiToCard(newCard);

    card.after(newCard);

    renumberLines();
    markDirty();

    const newTextarea = newCard.querySelector(".line-text");

    if (newTextarea)
        newTextarea.focus();

}

function splitLine(card) {

    const textarea = card.querySelector(".line-text");

    if (!textarea)
        return;

    const pos = textarea.selectionStart ?? textarea.value.length;

    const before = textarea.value.slice(0, pos);
    const after = textarea.value.slice(pos);

    const groupInput = card.querySelector(".recital-group");
    const groupValue = groupInput ? groupInput.value : 1;

    textarea.value = before;

    const newCard = createLineCard({
        line_no: 0,
        recital_group: groupValue,
        line_text: after
    });

    attachCardBehaviors(newCard);
    attachTamilVisaiToCard(newCard);

    card.after(newCard);

    renumberLines();
    markDirty();

    const newTextarea = newCard.querySelector(".line-text");

    if (newTextarea) {

        newTextarea.focus();

        newTextarea.setSelectionRange(0, 0);

    }

}

function mergeNext(card) {

    const next = card.nextElementSibling;

    if (!next || !next.classList.contains("line-card")) {
        alert("Cannot merge last line.");
        return;
    }

    const textarea = card.querySelector(".line-text");
    const nextTextarea = next.querySelector(".line-text");

    if (!textarea || !nextTextarea)
        return;

    textarea.value = textarea.value + nextTextarea.value;

    next.remove();

    renumberLines();
    markDirty();

    textarea.focus();

}

function deleteLine(card) {

    const textarea = card.querySelector(".line-text");

    if (textarea && textarea.value.trim() !== "") {
        alert("Only empty lines can be deleted.");
        return;
    }

    if (getCards().length <= 1) {
        alert("Cannot delete final remaining line.");
        return;
    }

    const next = card.nextElementSibling;
    const prev = card.previousElementSibling;

    card.remove();

    renumberLines();
    markDirty();

    const focusCard =
        (next && next.classList.contains("line-card")) ? next :
        (prev && prev.classList.contains("line-card")) ? prev :
        null;

    if (focusCard) {

        const focusTextarea = focusCard.querySelector(".line-text");

        if (focusTextarea)
            focusTextarea.focus();

    }

}

function addLineAtEnd() {

    const cards = getCards();

    let groupValue = 1;

    if (cards.length) {

        const lastGroupInput = cards[cards.length - 1].querySelector(".recital-group");

        if (lastGroupInput)
            groupValue = lastGroupInput.value;

    }

    const newCard = createLineCard({
        line_no: 0,
        recital_group: groupValue,
        line_text: ""
    });

    attachCardBehaviors(newCard);
    attachTamilVisaiToCard(newCard);

    lineContainer.appendChild(newCard);

    renumberLines();
    markDirty();

    const newTextarea = newCard.querySelector(".line-text");

    if (newTextarea)
        newTextarea.focus();

}

if (btnAddLine) {

    btnAddLine.addEventListener("click", () => {

        if (currentGlobal === 0) {
            alert("Load a record first.");
            return;
        }

        addLineAtEnd();

    });

}

// Single delegated listener handles all per-card action buttons,
// so newly added/split cards work without re-binding anything.
lineContainer.addEventListener("click", function (e) {

    const card = e.target.closest(".line-card");

    if (!card)
        return;

    if (e.target.classList.contains("btn-add-below")) {
        addLineBelow(card);
    }
    else if (e.target.classList.contains("btn-split")) {
        splitLine(card);
    }
    else if (e.target.classList.contains("btn-merge-next")) {
        mergeNext(card);
    }
    else if (e.target.classList.contains("btn-delete")) {
        deleteLine(card);
    }
    else if (e.target.classList.contains("btn-add-note")) {
        addNote(card);
    }

});

// ---------------------------------------------------------------
// Pasuram notes: ¹ ² ³ marks in the line text + one note per mark.
// Marks always count 1, 2, 3 in the order they appear in the pasuram.
// "(பா)" ticked = recital note (பாடாந்தரம்); unticked = information note.
// One Save writes the lines and the notes together.
// ---------------------------------------------------------------

const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const MARK_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g;

const notesPanel = document.getElementById("notesPanel");
const notesList = document.getElementById("notesList");

let notesOriginal = "[]";

function toSup(n) {
    return String(n).split("").map(d => SUP[+d]).join("");
}

function fromSup(s) {
    return parseInt(s.split("").map(c => SUP.indexOf(c)).join(""), 10);
}

function lineTextareas() {
    return Array.from(lineContainer.querySelectorAll(".line-text"));
}

// every mark in the pasuram, in reading order: [{n, ta, start, end}]
function marksInText() {
    const out = [];
    lineTextareas().forEach(ta => {
        let m;
        MARK_RE.lastIndex = 0;
        while ((m = MARK_RE.exec(ta.value)) !== null)
            out.push({ n: fromSup(m[0]), ta, start: m.index, end: m.index + m[0].length });
    });
    return out;
}

function noteRows() {
    return Array.from(notesList.querySelectorAll(".note-row"));
}

function createNoteRow(note) {
    const row = document.createElement("div");
    row.className = "note-row";
    row.dataset.no = note.note_no;
    row.innerHTML = `
        <div class="note-no">${toSup(note.note_no)}</div>
        <label class="note-paa"><input type="checkbox" class="note-kind" ${note.note_kind === "பா" ? "checked" : ""}> (பா)</label>
        <textarea class="note-text" rows="1" spellcheck="false" placeholder="Type the note">${escapeHtml(note.note_text ?? "")}</textarea>
        <button type="button" class="btn-note-del" title="Remove this note and its mark">🗑</button>
    `;
    row.querySelectorAll(".note-kind,.note-text").forEach(x => x.addEventListener("input", markDirty));
    row.querySelector(".note-kind").addEventListener("change", markDirty);
    if (window.TamilVisai)
        TamilVisai.attach(row.querySelector(".note-text"), { layout: "phonetic" });
    return row;
}

function showNotesPanel() {
    notesPanel.style.display = noteRows().length ? "" : "none";
}

function renderNotes(notes) {
    notesList.innerHTML = "";
    (notes || []).forEach(n => notesList.appendChild(createNoteRow(n)));
    showNotesPanel();
}

// Renumber marks 1, 2, 3 ... in reading order, and move the note rows with them.
function renumberNotes() {
    const marks = marksInText();
    const map = new Map();
    marks.forEach(m => { if (!map.has(m.n)) map.set(m.n, map.size + 1); });

    // rewrite the marks in each textarea (from the end, so positions stay valid)
    lineTextareas().forEach(ta => {
        const own = marks.filter(m => m.ta === ta).sort((a, b) => b.start - a.start);
        let v = ta.value;
        own.forEach(m => { v = v.slice(0, m.start) + toSup(map.get(m.n)) + v.slice(m.end); });
        ta.value = v;
    });

    // renumber and reorder the rows; rows whose mark is gone keep a number after the rest
    let extra = map.size;
    const rows = noteRows();
    rows.forEach(r => {
        const old = parseInt(r.dataset.no, 10);
        const nn = map.has(old) ? map.get(old) : ++extra;
        r.dataset.no = nn;
        r.querySelector(".note-no").textContent = toSup(nn);
        r.classList.toggle("note-orphan", !map.has(old));
    });
    rows.sort((a, b) => a.dataset.no - b.dataset.no).forEach(r => notesList.appendChild(r));
}

function addNote(card) {
    const ta = card.querySelector(".line-text");
    if (!ta) return;

    const used = [...marksInText().map(m => m.n), ...noteRows().map(r => +r.dataset.no)];
    const tmp = (used.length ? Math.max(...used) : 0) + 1;

    const pos = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, pos) + toSup(tmp) + ta.value.slice(pos);

    const row = createNoteRow({ note_no: tmp, note_kind: "பா", note_text: "" });
    notesList.appendChild(row);

    renumberNotes();
    showNotesPanel();
    markDirty();

    row.querySelector(".note-text").focus();
}

function deleteNote(row) {
    const no = parseInt(row.dataset.no, 10);
    const txt = row.querySelector(".note-text").value.trim();
    if (txt && !confirm(`Remove note ${toSup(no)} and its mark from the text?`)) return;

    marksInText().filter(m => m.n === no).sort((a, b) => b.start - a.start).forEach(m => {
        m.ta.value = m.ta.value.slice(0, m.start) + m.ta.value.slice(m.end);
    });
    row.remove();

    renumberNotes();
    showNotesPanel();
    markDirty();
}

notesList.addEventListener("click", e => {
    const row = e.target.closest(".note-row");
    if (row && e.target.classList.contains("btn-note-del")) deleteNote(row);
});

// Collect the notes for Save, after checking that marks and notes match.
// Returns {notes} or {error}.
function collectNotes() {
    renumberNotes();

    const marks = marksInText();
    const counts = {};
    marks.forEach(m => counts[m.n] = (counts[m.n] || 0) + 1);
    const twice = Object.keys(counts).filter(n => counts[n] > 1);
    if (twice.length)
        return { error: "The mark " + twice.map(n => toSup(n)).join(" ") + " appears more than once in the text." };

    const rows = noteRows();
    const rowNos = new Set(rows.map(r => +r.dataset.no));
    const noNote = marks.filter(m => !rowNos.has(m.n)).map(m => toSup(m.n));
    if (noNote.length)
        return { error: "The mark " + noNote.join(" ") + " has no note. Add the note, or remove the mark from the text." };

    const orphan = rows.filter(r => r.classList.contains("note-orphan")).map(r => toSup(r.dataset.no));
    if (orphan.length)
        return { error: "Note " + orphan.join(" ") + " has lost its mark in the text. Delete the note (🗑) or put the mark back." };

    const notes = rows.map(r => ({
        note_no: +r.dataset.no,
        note_kind: r.querySelector(".note-kind").checked ? "பா" : null,
        note_text: r.querySelector(".note-text").value.trim()
    }));

    const empty = notes.filter(n => !n.note_text).map(n => toSup(n.note_no));
    if (empty.length)
        return { error: "Note " + empty.join(" ") + " is empty. Type the note, or delete it." };

    return { notes };
}

// ---------------------------------------------------------------
// Load / Save / Navigation
// ---------------------------------------------------------------

async function loadRecord(globalNo) {

    if (!globalNo || globalNo <= 0) {
        alert("Enter a valid Global Number.");
        txtGlobal.focus();
        return;
    }

    setStatus("Loading...", "blue");

    try {

        const response = await fetch(
            `${API}?global_no=${globalNo}`,
            {
                cache: "no-store"
            }
        );

        if (!response.ok)
            throw new Error("HTTP " + response.status);

        const data = await response.json();

        lineContainer.innerHTML = "";

        currentKind = data.kind || "pasuram";

        data.lines.forEach(line => {

            const card = isSpecial() ? createSpecialCard(line) : createLineCard(line);

            lineContainer.appendChild(card);

        });

        // Add Line only for normal pasurams
        if (btnAddLine)
            btnAddLine.style.display = isSpecial() ? "none" : "";

        getCards().forEach(card => {

            attachCardBehaviors(card);
            attachTamilVisaiToCard(card);

        });

        renderNotes(data.notes || []);
        notesOriginal = JSON.stringify(data.notes || []);

        currentGlobal = globalNo;

        txtGlobal.value = currentGlobal;

        dirty = false;

        if (isSpecial())
            setStatus(`✓ ${escapeHtml(data.title || "")} — ${data.lines.length} lines · text edits only`);
        else
            setStatus("✓ Record Loaded");

        const first = document.querySelector(".line-text");

        if (first)
            first.focus();

    }
    catch (err) {

        console.error(err);

        setStatus(err.message, "red");

        alert(err.message);

    }

}

async function saveRecord() {

    if (currentGlobal === 0) {
        alert("Load a record first.");
        return;
    }

    if (isSpecial()) {
        await saveSpecial();
        return;
    }

    const nj = collectNotes();

    if (nj.error) {
        setStatus(nj.error, "red");
        alert(nj.error);
        return;
    }

    setStatus("Saving...", "orange");

    try {

        const lines = [];

        getCards().forEach((card, idx) => {

            const txt = card.querySelector(".line-text");
            const group = card.querySelector(".recital-group");

            lines.push({

                line_no: idx + 1,

                line_text: txt ? txt.value.trim() : "",

                recital_group: (group && parseInt(group.value)) || 1

            });

        });

console.log("Lines to save:", lines.length);
console.table(lines);

        const response = await fetch(API, {

            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify({

                global_no: currentGlobal,

                lines: lines,

                notes: nj.notes

            })

        });

        if (!response.ok)
            throw new Error("HTTP " + response.status);

        const result = await response.json();

        if (!result.success)
            throw new Error(result.error || "Save Failed");

        notesOriginal = JSON.stringify(nj.notes);

        dirty = false;

        setStatus(`✓ Saved Successfully` + (nj.notes.length ? ` · ${nj.notes.length} note(s)` : "") + reviewNote(result),
                  reviewColour(result));

    }
    catch (err) {

        console.error(err);

        setStatus(err.message, "red");

        alert(err.message);

    }

}

// Special sections: send only the lines whose text changed, by row id + column.
async function saveSpecial() {

    const nj = collectNotes();

    if (nj.error) {
        setStatus(nj.error, "red");
        alert(nj.error);
        return;
    }

    const notesChanged = JSON.stringify(nj.notes) !== notesOriginal;

    const lines = [];

    getCards().forEach(card => {

        const txt = card.querySelector(".line-text");

        if (!txt || txt.value === txt.dataset.original)
            return;

        lines.push({
            ref_id: parseInt(card.dataset.refId),
            col: card.dataset.col,
            line_text: txt.value.trim()
        });

    });

    if (!lines.length && !notesChanged) {
        dirty = false;
        setStatus("No changes to save");
        return;
    }

    if (lines.some(l => !l.line_text)) {
        alert("A line cannot be left empty here.");
        return;
    }

    setStatus("Saving...", "orange");

    try {

        console.table(lines);

        const response = await fetch(API, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                global_no: currentGlobal,
                kind: currentKind,
                lines: lines,
                notes: nj.notes
            })
        });

        const result = await response.json().catch(() => ({}));

        if (!response.ok || !result.success)
            throw new Error(result.error || ("HTTP " + response.status));

        // the saved text is now the original
        getCards().forEach(card => {
            const txt = card.querySelector(".line-text");
            if (txt) {
                txt.value = txt.value === txt.dataset.original ? txt.value : txt.value.trim();
                txt.dataset.original = txt.value;
            }
        });

        notesOriginal = JSON.stringify(nj.notes);

        dirty = false;

        setStatus(`✓ Saved ${result.updated} line(s)` + (nj.notes.length ? ` · ${nj.notes.length} note(s)` : "") + reviewNote(result),
                  reviewColour(result));

    }
    catch (err) {

        console.error(err);

        setStatus(err.message, "red");

        alert(err.message);

    }

}

function previousRecord() {

    if (currentGlobal <= 1) {
        alert("Already first record.");
        return;
    }

    if (dirty) {
        if (!confirm("Unsaved changes.\nContinue?"))
            return;
    }

    const prev = currentGlobal - 1;

    txtGlobal.value = prev;

    loadRecord(prev);

}

function nextRecord() {

    if (dirty) {
        if (!confirm("Unsaved changes.\nContinue?"))
            return;
    }

    const next = currentGlobal + 1;

    txtGlobal.value = next;

    loadRecord(next);

}

btnLoad.addEventListener("click", () => {
    loadRecord(parseInt(txtGlobal.value));
});

btnSave.addEventListener("click", saveRecord);

btnPrev.addEventListener("click", previousRecord);

btnNext.addEventListener("click", nextRecord);

txtGlobal.addEventListener("keydown", function (e) {

    if (e.key === "Enter")
        loadRecord(parseInt(txtGlobal.value));

});

document.addEventListener("keydown", function (e) {

    if (e.ctrlKey && e.key.toLowerCase() === "s") {

        e.preventDefault();

        saveRecord();

    }

});

document.addEventListener("keydown", function (e) {

    if (e.ctrlKey && e.key === "Enter") {

        e.preventDefault();

        saveRecord();

    }

});

window.addEventListener("beforeunload", function (e) {

    if (dirty) {

        e.preventDefault();

        e.returnValue = "";

    }

});

setStatus("Ready");

txtGlobal.focus();