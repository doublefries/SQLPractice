const $ = id => document.getElementById(id);
const make = (tag, label) => {
  const node = document.createElement(tag);
  if (label !== undefined) node.textContent = label;
  return node;
};
const storageKey = "se3309-unit8-sql-lab-v1";
let saved = {};
try { saved = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch {}
const drafts = saved.drafts || {};
const solved = new Set((saved.solved || []).filter(i => Number.isInteger(i) && exercises[i]));
const skipped = new Set((saved.skipped || []).filter(i => Number.isInteger(i) && exercises[i] && !solved.has(i)));
const lastCheck = new Map();
const expected = new Map();
const lessonButtons = [];
let current = exercises[saved.current] ? Number(saved.current) : 0;
let help = "";
let worker;
let serial = 0;
let pending;

function save() {
  try { localStorage.setItem(storageKey, JSON.stringify({drafts, solved:[...solved], skipped:[...skipped], current})); } catch {}
}

function renderProgress() {
  $("progress").max = exercises.length;
  $("progress").value = solved.size;
  $("score").textContent = solved.size + "/" + exercises.length + " solved";
  $("skipped-count").textContent = skipped.size + " skipped";
  $("remaining-count").textContent = (exercises.length - solved.size - skipped.size) + " remaining";
  $("skip").disabled = solved.has(current) || (current === exercises.length - 1 && skipped.has(current));
  lessonButtons.forEach((button, i) => {
    const status = solved.has(i) ? "solved" : skipped.has(i) ? "skipped" : "";
    button.classList.toggle("completed", status === "solved");
    button.classList.toggle("skipped", status === "skipped");
    button.firstChild.textContent = status === "solved" ? "✓" : status === "skipped" ? "–" : String(i + 1).padStart(2, "0");
    button.setAttribute("aria-current", String(current === i));
    button.setAttribute("aria-label", (i + 1) + ". " + exercises[i].title + (status ? ", " + status : ""));
    $("lesson-select").options[i].textContent = (i + 1) + ". " + exercises[i].title + (status ? " (" + status + ")" : "");
  });
}

let index = 0;
const topicGroups = [];
for (const [topic, items] of groups) {
  const firstIndex = index;
  const section = make("div");
  section.setAttribute("aria-label", topic);
  $("curriculum").append(section);
  const topicOption = make("option", topic);
  topicOption.value = topic;
  $("topic-select").append(topicOption);
  const options = make("optgroup");
  options.label = topic;
  for (const [name] of items) {
    const i = index++;
    const button = make("button");
    button.className = "lesson";
    const badge = make("span");
    badge.className = "index";
    badge.setAttribute("aria-hidden","true");
    button.append(badge, make("span", name));
    button.onclick = () => openExercise(i);
    section.append(button);
    lessonButtons.push(button);
    const option = make("option", (i + 1) + ". " + name);
    option.value = i;
    options.append(option);
  }
  $("lesson-select").append(options);
  topicGroups.push({topic, section, options, firstIndex});
}
$("topic-select").onchange = event => {
  const group = topicGroups.find(item => item.topic === event.target.value);
  if (group) openExercise(group.firstIndex);
};
$("lesson-select").onchange = event => openExercise(Number(event.target.value));

function renderTable(container, columns, rows, rowChanges = new Map(), columnChanges = new Set()) {
  const wrapper = make("div");
  wrapper.className = "table-wrap";
  const table = make("table");
  const head = table.createTHead().insertRow();
  for (const [i, column] of columns.entries()) {
    const cell = make("th", column);
    if (columnChanges.has(i)) cell.dataset.diff = "columns";
    cell.scope = "col";
    head.append(cell);
  }
  const body = table.createTBody();
  for (const [i, values] of rows.entries()) {
    const row = body.insertRow();
    if (rowChanges.has(i)) row.dataset.diff = rowChanges.get(i);
    for (const value of values) {
      const cell = row.insertCell();
      cell.textContent = value === null ? "NULL" : value === "" ? "''" : String(value);
      if (value === null) cell.className = "null";
    }
  }
  wrapper.append(table);
  container.replaceChildren(wrapper);
}

for (const [name, table] of Object.entries({...tables, ...hotelTables})) {
  const details = make("details");
  details.dataset.table = name;
  const summary = make("summary");
  summary.append(make("code", name));
  const list = make("ul");
  for (const [column, type] of Object.entries(table.columns)) {
    const line = make("li", column);
    line.append(make("span", type));
    list.append(line);
  }
  const preview = make("button", "View rows");
  preview.className = "btn rows";
  preview.onclick = () => {
    $("data-title").textContent = name + " · " + table.rows.length + " rows";
    renderTable($("data-content"), Object.keys(table.columns), table.rows);
    $("data-dialog").showModal();
  };
  details.append(summary, list, preview);
  $("schema").append(details);
}

function formatSql(sql) {
  // Keep comments, quoted values, identifiers, and parameter names indivisible.
  const tokens = sql.match(/--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*(?:'|$)|"(?:""|[^"])*(?:"|$)|`(?:``|[^`])*(?:`|$)|\[[^\]]*(?:\]|$)|[:@$][\w$\u0080-\uffff]+(?:::[\w$\u0080-\uffff]+)*(?:\([^)]*\))?|[ \t\r\n\f]+|[a-z_\u0080-\uffff][\w$\u0080-\uffff]*|[\s\S]/gi) || [];
  const clauses = new Set(["SELECT", "FROM", "WHERE", "GROUP BY", "HAVING", "ORDER BY",
    "LIMIT", "OFFSET", "UNION", "INTERSECT", "EXCEPT"]);
  const frames = [{query: false, filter: false, between: false}];
  let result = "";
  let gap = "";
  let previous = "";
  let atLineComment = false;

  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i];
    if (/^[ \t\r\n\f]+$/.test(token)) {
      gap = token;
      continue;
    }

    let word = token.toUpperCase();
    const following = tokens[i + 2]?.toUpperCase();
    if ((word === "GROUP" || word === "ORDER") && /^[ \t\r\n\f]+$/.test(tokens[i + 1] || "") && following === "BY") {
      word += " BY";
      token = word;
      i += 2;
    }

    let depth = frames.length - 1;
    let frame = frames[depth];
    const comment = token.startsWith("--") || token.startsWith("/*");
    const newQuery = word === "SELECT" && (depth === 0 || previous === "(" || frame.query);
    const closesQuery = token === ")" && depth > 0 && frame.query;
    if (newQuery) frame.query = true;
    if (token === ")" && depth > 0) {
      frames.pop();
      depth--;
    }

    const clause = frame.query && clauses.has(word) && !(word === "FROM" && previous === "DISTINCT");
    const continuation = frame.filter && (word === "OR" || (word === "AND" && !frame.between));
    const afterSetOperator = word === "SELECT" && ["UNION", "INTERSECT", "EXCEPT", "ALL"].includes(previous);
    const selectModifier = frame.clause === "SELECT" && previous === "SELECT" &&
      (word === "ALL" || word === "DISTINCT");
    const selectItem = frame.clause === "SELECT" && ["SELECT", "ALL", "DISTINCT", ","].includes(previous);
    const fromItem = frame.clause === "FROM" && (previous === "FROM" || previous === ",");
    const listItem = !comment && !clause && !selectModifier && (selectItem || fromItem);
    const startLine = atLineComment || (comment && gap.includes("\n")) ||
      (clause && !afterSetOperator) || closesQuery || continuation || listItem;
    if (result) {
      const indent = depth + Number(continuation || listItem);
      result += startLine ? "\n" + "  ".repeat(indent) : (gap || previous === ",") ? " " : "";
    }
    result += clause || continuation || selectModifier ? word : token;

    if (clause) {
      frame.clause = word;
      frame.filter = word === "WHERE" || word === "HAVING";
      frame.between = false;
    }
    if (frame.filter && word === "BETWEEN") frame.between = true;
    if (frame.filter && word === "AND") frame.between = false;
    if (token === "(") frames.push({query: false, filter: false, between: false});
    if (!comment) previous = word;
    atLineComment = token.startsWith("--");
    gap = "";
  }
  return result;
}

function updateLines() {
  const textarea = $("query");
  const lines = textarea.value.split("\n");
  textarea.style.setProperty("--editor-rows", Math.max(7, lines.length));
  $("lines").textContent = lines.map((_, i) => i + 1).join("\n");
  syncLineScroll();
}

function syncLineScroll() {
  $("lines").scrollTop = $("query").scrollTop;
}

function showHelp(nextHelp) {
  help = help === nextHelp ? "" : nextHelp;
  const exercise = exercises[current];
  $("support").hidden = !help;
  $("support-text").textContent = help === "hint" ? exercise.hint : "One way to solve this exercise.";
  $("support-sql").hidden = help !== "solution";
  $("support-sql").textContent = exercise.sql;
  $("load-solution").hidden = help !== "solution";
  for (const name of ["hint","solution"]) $(name).setAttribute("aria-expanded", String(help === name));
}

function feedback(message, state = "") {
  $("feedback").hidden = !message;
  $("feedback").dataset.state = state;
  $("feedback").textContent = message;
}

function diffOutputs(actual, target, ordered) {
  const actualRows = new Map();
  const targetRows = new Map();
  const actualColumns = new Set();
  const targetColumns = new Set();
  const counts = {extra: 0, missing: 0, moved: 0, columns: 0};

  for (let i = 0; i < Math.max(actual.columns.length, target.columns.length); i++) {
    if (actual.columns[i]?.toLowerCase() !== target.columns[i]?.toLowerCase()) {
      if (i < actual.columns.length) actualColumns.add(i);
      if (i < target.columns.length) targetColumns.add(i);
      counts.columns++;
    }
  }

  const unmatched = new Set(target.rows.keys());
  const matches = [];
  actual.rows.forEach((row, actualIndex) => {
    for (const targetIndex of unmatched) {
      if (!equalRow(row, target.rows[targetIndex])) continue;
      unmatched.delete(targetIndex);
      matches.push([actualIndex, targetIndex]);
      return;
    }
    actualRows.set(actualIndex, "extra");
    counts.extra++;
  });
  for (const targetIndex of unmatched) targetRows.set(targetIndex, "missing");
  counts.missing = unmatched.size;

  if (ordered) {
    const sorted = matches.map(([, targetIndex]) => targetIndex).sort((a, b) => a - b);
    matches.forEach(([actualIndex, targetIndex], i) => {
      if (targetIndex === sorted[i]) return;
      actualRows.set(actualIndex, "moved");
      targetRows.set(targetIndex, "moved");
      counts.moved++;
    });
  }
  return {actualRows, targetRows, actualColumns, targetColumns, counts};
}

function renderResult() {
  const actual = lastCheck.get(current)?.actual;
  const target = expected.get(current);
  const diff = actual && target ? diffOutputs(actual, target, exercises[current].ordered) : null;
  const panes = [
    {key: "actual", output: actual, rows: diff?.actualRows, columns: diff?.actualColumns,
      empty: "Run a query to see your output."},
    {key: "expected", output: target, rows: diff?.targetRows, columns: diff?.targetColumns,
      empty: "Expected output will appear when SQLite is ready."}
  ];

  for (const {key, output, rows, columns, empty} of panes) {
    $(key + "-count").textContent = output ? output.rows.length + (output.rows.length === 1 ? " row" : " rows") : "";
    if (output) {
      renderTable($(key + "-output"), output.columns, output.rows, rows, columns);
    } else {
      const message = make("p", empty);
      message.className = "empty";
      $(key + "-output").replaceChildren(message);
    }
  }
  const labels = [
    ["extra", "extra row", "extra rows"], ["missing", "missing row", "missing rows"],
    ["moved", "row out of order", "rows out of order"], ["columns", "column difference", "column differences"]
  ];
  const legend = $("diff-legend");
  legend.replaceChildren();
  for (const [kind, singular, plural] of labels) {
    const count = diff?.counts[kind] || 0;
    if (!count) continue;
    const item = make("span", count + " " + (count === 1 ? singular : plural));
    item.dataset.diff = kind;
    legend.append(item);
  }
  legend.hidden = !legend.childElementCount;
}

function compatibilityNote(exercise) {
  if (exercise.operation?.quiz) return "";
  if (exercise.topic.startsWith("More practice")) {
    let note = "The displayed hotel rows come from your supplied course script; a second dataset adds rows for checking. Date columns use SQLite's date functions and text representation, which can differ from ISO SQL. Your answer is checked by its result, so a different technique may also pass.";
    if (exercise.title.includes("account") || exercise.title === "Completed stay charges by hotel") note += " SQLite uses julianday for day differences; course SQL date arithmetic can use different syntax. Both versions here exclude stays with NULL dateTo.";
    if (exercise.title === "Create the c2c3 index") note += " The course example uses MySQL ALTER TABLE ADD INDEX; SQLite requires CREATE INDEX. The checker inspects the index column order.";
    if (exercise.operation?.kind === "CREATE VIEW") note += " The checker queries the created view; it does not test every possible future change to underlying data.";
    if (exercise.title.includes("Grosvenor guests") || exercise.title.includes("HotelData") || exercise.title === "Resolve the HotelData view") note += " A fixed date makes these course questions reproducible; the original sheet asks for guests currently staying.";
    return note;
  }
  const title = exercise.title;
  if (exercise.operation?.syntax) {
    const detail = {
      "Grant read access": "The checker recognizes the requested GRANT statement but does not create a user or grant access.",
      "Revoke read access": "The checker recognizes the requested REVOKE statement but does not remove any real privilege.",
      "Define a reusable domain": "The checker checks the requested RoomCount definition; SQLite does not create a domain or enforce its range.",
      "Create a view with a check option": "The checker recognizes the requested view definition but does not create the view or test whether the check option blocks an update.",
      "Write an ISO-style trigger": "The checker looks for the requested ISO trigger form; it does not create or fire the trigger."
    };
    return (detail[title] || "This statement is not executed.") + " The syntax checker recognizes only a limited form, so it may reject equivalent valid ISO SQL. Use the slides for exam syntax.";
  }
  if (exercise.operation?.translated) return "Your ANY, SOME, or ALL comparison is converted to SQLite before it runs. For this question, simple unquoted column comparisons to a SELECT are supported; more complex expressions may be rejected even if valid ISO SQL. The translation handles empty results and NULL values, but the checker compares results and does not require you to use the operator named in the prompt.";
  if (title === "Log new viewings") return "Write SQLite trigger syntax here: the checker creates your trigger, inserts one viewing, and checks the log. The course uses a different ISO trigger form, so practice that form in ‘Write an ISO-style trigger’ before the exam. Passing this test only shows that the trigger worked for the test insert.";
  if (title === "Define a foreign key") return "The checker inspects the declared parent, columns, and ON DELETE action. Foreign-key enforcement is disabled in this practice database, so it does not actually test a cascading deletion or whether the constraint prevents invalid references.";
  if (title === "Define a primary key") return "The checker inspects the declared column names, types, NOT NULL flags, and primary key. It does not try inserting invalid rows. SQLite's type and primary-key behavior can differ from the course's ISO rules.";
  if (title === "Create a composite index") return "The checker inspects the indexed columns and their order. It does not test query performance or verify every index property. The lecture notes describe CREATE INDEX as database-specific rather than standard ISO SQL.";
  if (title === "Create a table" || title === "Define a primary key" || title === "Define a foreign key" || title === "Add a column") return "The checker compares the declared column types and schema using SQLite. VARCHAR(n) matches the course examples; SQLite records the declaration but does not enforce the length limit or rigidly enforce types.";
  if (exercise.topic === "Views") return "The checker creates the view and compares the rows and columns it returns. It does not test updates through the view or WITH CHECK OPTION, which SQLite does not support. For grouped views, group every selected non-aggregate column as taught in class.";
  if (exercise.topic === "Transactions") return "Write START TRANSACTION or configure the transaction with SET TRANSACTION, then the data change and COMMIT or ROLLBACK. The checker validates the submitted course form and translates transaction handling for SQLite; it does not simulate isolation or concurrency.";
  if (exercise.topic === "GROUP BY & HAVING" || title === "Count staff at every branch") return "The checker compares the resulting groups and counts. SQLite can accept a selected column that is neither grouped nor aggregated, even where the course's rules would reject it. For the exam, group each selected non-aggregate column.";
  if (exercise.topic === "INSERT") return "The checker compares the destination table after your INSERT on two datasets. It may accept a different INSERT that produces the same rows, even when the prompt asks for INSERT … SELECT. The sample tables do not reproduce every course constraint.";
  if (exercise.topic === "UPDATE" || exercise.topic === "DELETE") return "The checker compares the changed table on two fresh datasets, including rows that should remain unchanged. It does not prove your statement will behave correctly for every possible dataset or enforce all the course's constraints.";
  if (exercise.topic === "Subqueries") return "The checker compares output on two datasets; it does not verify that you used the subquery, EXISTS, or NOT EXISTS requested in the prompt. For exam practice, use the requested construct even if an alternative query also passes.";
  if (exercise.topic === "Set operations") return "SQLite executes the set operation and the checker compares the resulting cities. The slides sometimes put parentheses around each SELECT or use CORRESPONDING; SQLite may reject that course-style syntax even though the underlying set operation is the same.";
  if (exercise.topic === "Joins") return "The checker compares the joined rows and columns on two datasets. It does not require a particular join syntax, and matching these datasets alone does not prove the join is correct for every possible dataset.";
  if (title === "Match an address fragment" || title === "Match a one-character suffix") return "This database sets SQLite LIKE comparisons to be case-sensitive. Case sensitivity can depend on the database and collation, so follow the matching behavior described in the exam question.";
  if (title === "Calculate monthly salaries") return "Salary values are stored as SQLite REAL numbers, so this division can produce decimals. Other SQL types or database engines can behave differently for division; use the data types and arithmetic rules given in the course question.";
  if (title === "Count distinct properties viewed in May") return "The practice database stores dates as YYYY-MM-DD text, so this question compares those strings chronologically. Your course may use the SQL DATE type and date literals instead.";
  if (exercise.topic === "ORDER BY") return "The checker also checks the requested row order for this exercise. Sorting of text can depend on database collation; use the ORDER BY columns and directions requested by the question.";
  if (exercise.topic === "Aggregates") return "The checker compares the aggregate values and column names on two datasets. It does not require a particular equivalent query, and SQLite's numeric type behavior can differ from the course's SQL types.";
  return "The checker compares your output and column names on two datasets. It may accept a different query that happens to give the same results; for exam practice, follow the requested SQL and the rules from the slides.";
}

function openExercise(i) {
  if (!exercises[i]) return;
  current = i;
  const exercise = exercises[i];
  $("topic-select").value = exercise.topic;
  for (const group of topicGroups) {
    const active = group.topic === exercise.topic;
    group.section.hidden = !active;
    group.options.hidden = !active;
  }
  $("lesson-select").value = i;
  $("task-topic").textContent = exercise.topic;
  $("task-slide").textContent = "· " + (/^(Unit|Exercise|Challenge|Transaction)/.test(exercise.slide) ? exercise.slide : "Unit 8 · Slides " + exercise.slide);
  $("task-title").textContent = exercise.title;
  $("task-prompt").textContent = exercise.prompt;
  const note = compatibilityNote(exercise);
  $("compatibility").hidden = !note;
  $("compatibility").open = true;
  $("compatibility-text").textContent = note;
  const meta = expected.get(i);
  $("contract").textContent = "Table " + exercise.table + (exercise.operation ? " · Result after your statement (fresh database each run)" : (meta ? " · Output columns " + meta.columns.join(", ") : ""));
  $("query").value = drafts[i] ?? "";
  $("query").scrollTop = 0;
  updateLines();
  const isHotel = exercise.topic.startsWith("More practice");
  document.querySelectorAll("#schema details").forEach(node => {
    node.hidden = isHotel ? !Object.hasOwn(hotelTables, node.dataset.table) : !Object.hasOwn(tables, node.dataset.table);
    node.open = !node.hidden && node.dataset.table === exercise.table;
  });
  $("schema-count").textContent = isHotel ? "4 tables" : "5 tables";
  $("previous").disabled = i === 0;
  $("next").disabled = i === exercises.length - 1;
  showHelp("");
  feedback("");
  renderResult();
  renderProgress();
  save();
  document.querySelector(".result-grid").hidden = !!(exercise.operation?.quiz || exercise.operation?.syntax);
  $("format").disabled = !!(exercise.operation?.quiz || exercise.operation?.syntax);
  if (exercise.operation?.quiz) $("contract").textContent = "Concept check · Enter A, B, or C in the editor";
  else if (exercise.operation?.syntax) $("contract").textContent = "Syntax check only · This statement is not executed; only the documented exercise form is recognized.";
  else if (exercise.operation?.translated) { $("contract").textContent = "Translated for SQLite · ANY / ALL / SOME comparisons support simple column references only; not a complete ISO SQL parser."; if (!meta) askEngine(); }
  else if (!meta) askEngine();
}

function resetWorker() {
  worker?.terminate();
  worker = undefined;
}

function askEngine(query) {
  if (pending) return;
  const i = current;
  const exercise = exercises[i];
  $("run").disabled = true;
  $("reset").disabled = true;
  feedback(query === undefined ? "Loading expected output…" : "Running query…");
  if (!worker) {
    worker = new Worker("worker.js");
    worker.onmessage = event => finish(event.data);
    worker.onerror = () => finish({request:pending?.request, error:"SQLite could not start. Reload the lab and try again."}, true);
  }
  const request = ++serial;
  const timeout = setTimeout(() => finish({request, error:"SQLite took too long to respond. Try the query again."}, true), 20000);
  pending = {i, query, request, timeout};
  worker.postMessage({request, tables: exercise.topic.startsWith("More practice") ? hotelTables : tables, query, exercise});
}

function finish({request, error, result}, restart = false) {
  if (!pending || request !== pending.request) return;
  const {i, query, timeout} = pending;
  clearTimeout(timeout);
  pending = null;
  $("run").disabled = false;
  $("reset").disabled = false;
  if (restart) resetWorker();
  if (result) {
    expected.set(i, result.expected);
    if (query !== undefined) {
      lastCheck.set(i, result);
      if (!result.mismatch) {
        solved.add(i);
        skipped.delete(i);
      }
      renderProgress();
      save();
    }
  } else if (query !== undefined) {
    lastCheck.delete(i);
  }
  if (i !== current) {
    if (!expected.has(current) && !exercises[current].operation?.quiz && !exercises[current].operation?.syntax) askEngine();
    return;
  }
  if (result && !exercises[i].operation?.translated) {
    $("contract").textContent = "Table " + exercises[i].table + (exercises[i].operation ? " · Result after your statement (fresh database each run)" : " · Output columns " + result.expected.columns.join(", "));
  }
  if (error) feedback(error, "bad");
  else if (query === undefined) feedback("");
  else feedback((result.mismatch || "Correct. Your result matches both practice datasets.") + (result.translated ? " Your ANY / ALL / SOME comparison was translated for SQLite." : ""), result.mismatch ? "bad" : "good");
  renderResult();
}

function run() {
  const query = $("query").value.trim();
  if (!query) {
    feedback("Write a SQL statement first.", "bad");
    $("query").focus();
    return;
  }
  if (exercises[current].operation?.syntax) {
    const valid = new RegExp(exercises[current].operation.syntax, "i").test(query) && (exercises[current].title !== "Create a view with a check option" || query.includes("'B003'"));
    if (valid) { solved.add(current); skipped.delete(current); save(); renderProgress(); }
    feedback(valid ? "Recognized the requested course-style form. Syntax checked only; not executed." : "This checker did not recognize that form. It supports the specific form described in the prompt; equivalent ISO statements may not be recognized.", valid ? "good" : "bad");
    return;
  }
  if (exercises[current].operation?.quiz) {
    const correct = query.toUpperCase() === exercises[current].sql;
    if (correct) { solved.add(current); skipped.delete(current); save(); renderProgress(); }
    feedback(correct ? "Correct." : "Not quite. Review the hint and try again.", correct ? "good" : "bad");
    return;
  }
  renderResult();
  askEngine(query);
}

$("query").addEventListener("input", () => {
  drafts[current] = $("query").value;
  save();
  updateLines();
});
$("query").addEventListener("scroll", syncLineScroll);
$("query").addEventListener("keydown", event => {
  if (event.isComposing || event.altKey || event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  if (event.shiftKey) {
    formatEditor();
  } else if (!pending) {
    run();
  }
});
$("run").onclick = run;
$("format").onclick = formatEditor;

function formatEditor() {
  const editor = $("query");
  const formatted = formatSql(editor.value);
  if (formatted !== editor.value) {
    editor.value = formatted;
    editor.dispatchEvent(new Event("input"));
  }
  editor.focus();
}
$("reset").onclick = () => {
  $("query").value = "";
  $("query").dispatchEvent(new Event("input"));
  lastCheck.delete(current);
  feedback("");
  renderResult();
  $("query").focus();
};
$("hint").onclick = () => showHelp("hint");
$("solution").onclick = () => showHelp("solution");
$("load-solution").onclick = () => {
  $("query").value = exercises[current].sql;
  $("query").dispatchEvent(new Event("input"));
  $("query").focus();
};
$("skip").onclick = () => {
  if (solved.has(current)) return;
  skipped.add(current);
  if (current < exercises.length - 1) {
    openExercise(current + 1);
  } else {
    renderProgress();
    save();
  }
};
$("reset-progress").onclick = () => $("reset-dialog").showModal();
$("confirm-reset").onclick = () => {
  if (pending) {
    clearTimeout(pending.timeout);
    pending = null;
    resetWorker();
  }
  solved.clear();
  skipped.clear();
  lastCheck.clear();
  for (const index of Object.keys(drafts)) delete drafts[index];
  $("run").disabled = false;
  $("reset").disabled = false;
  $("reset-dialog").close();
  openExercise(0);
};
$("previous").onclick = () => openExercise(current - 1);
$("next").onclick = () => openExercise(current + 1);
openExercise(current);
