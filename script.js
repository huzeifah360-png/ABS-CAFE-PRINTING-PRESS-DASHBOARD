/* ==========================================================================
   ABS CAFÉ & PRINTING PRESS — Monthly Financial Dashboard
   Application logic. Everything runs client-side — no backend, no build step.
   ========================================================================== */

(function () {
"use strict";

/* ============================================================
   1. CONFIG
   ============================================================ */
const MONTH_DEFS = [
  { name: "January",   short: "Jan", rx: /^jan/i },
  { name: "February",  short: "Feb", rx: /^feb/i },   // also matches the "Febuary" typo
  { name: "March",     short: "Mar", rx: /^mar/i },
  { name: "April",     short: "Apr", rx: /^apr/i },
  { name: "May",       short: "May", rx: /^may/i },
  { name: "June",      short: "Jun", rx: /^jun/i },
  { name: "July",      short: "Jul", rx: /^jul/i },
  { name: "August",    short: "Aug", rx: /^aug/i },
  { name: "September", short: "Sep", rx: /^sep/i },
  { name: "October",   short: "Oct", rx: /^oct/i },
  { name: "November",  short: "Nov", rx: /^nov/i },
  { name: "December",  short: "Dec", rx: /^dec/i }
];

const PALETTE = {
  blue:   "#1E3A8A", blueLight: "#3B5FE0",
  green:  "#059669", greenLight: "#34D399",
  amber:  "#D97706", amberLight: "#F5A623",
  red:    "#DC2626", redLight: "#EF4444",
  violet: "#6D28D9", violetLight: "#A78BFA",
  teal:   "#0E7490", tealLight: "#22D3EE",
  grid:   "rgba(17,26,51,.06)"
};

const DEFAULT_SPLIT = { shop: 20, manager: 20, school: 30, staff: 30 };

/* ============================================================
   2. STATE
   ============================================================ */
const App = {
  workbookName: null,
  uploadTime: null,
  months: [],        // [{ index, name, short, year, hasData, records:[], totalIncome, totalExpenses, remaining, shares:{...}, computedShares:bool }]
  records: [],        // flattened day-level records across all months
  years: [],
  charts: {},         // Chart.js instances keyed by id
  filters: {
    year: "all", month: "all", dateFrom: "", dateTo: "",
    recipient: "all", incomeMin: "", incomeMax: "",
    expenseMin: "", expenseMax: "", balanceMin: "", balanceMax: "", search: ""
  },
  settings: {
    currency: "₦", dateFormat: "dd-mmm-yyyy", theme: "light", palette: "royal",
    split: { ...DEFAULT_SPLIT }
  },
  dataTable: null,
  isRemoteSynced: false,
  _lastSignature: null
};

/* ============================================================
   3. UTILITIES
   ============================================================ */
function fmtMoney(n) {
  if (n === null || n === undefined || isNaN(n)) n = 0;
  const neg = n < 0;
  const s = Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 0 });
  return (neg ? "-" : "") + App.settings.currency + s;
}

function fmtNum(n, decimals) {
  if (n === null || n === undefined || isNaN(n)) n = 0;
  return n.toLocaleString(undefined, { maximumFractionDigits: decimals || 0 });
}

function fmtDate(d) {
  if (!d) return "—";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const monShort = MONTH_DEFS[d.getMonth()].short;
  switch (App.settings.dateFormat) {
    case "mm/dd/yyyy": return `${mm}/${dd}/${yyyy}`;
    case "dd/mm/yyyy": return `${dd}/${mm}/${yyyy}`;
    case "yyyy-mm-dd": return `${yyyy}-${mm}-${dd}`;
    default: return `${dd}-${monShort}-${yyyy}`; // dd-mmm-yyyy
  }
}

function debounce(fn, wait) {
  let t;
  return function (...args) { clearTimeout(t); t = setTimeout(() => fn.apply(this, args), wait); };
}

function toast(message, type = "info", icon) {
  const stack = document.getElementById("toastStack");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  const iconClass = icon || (type === "success" ? "fa-circle-check" : type === "error" ? "fa-circle-exclamation" : "fa-circle-info");
  el.innerHTML = `<i class="fa-solid ${iconClass}"></i><span>${message}</span>`;
  stack.appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; el.style.transition = "opacity .3s"; setTimeout(() => el.remove(), 300); }, 3800);
}

function animateCounter(el, target, isMoney) {
  const duration = 900;
  const start = performance.now();
  const from = 0;
  function step(now) {
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    const val = from + (target - from) * eased;
    el.textContent = isMoney ? fmtMoney(val) : fmtNum(val, target % 1 !== 0 ? 1 : 0);
    if (p < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function downloadBlob(content, filename, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function isoWeekOfMonth(date) {
  return Math.ceil((date.getDate()) / 7); // week 1-5 within the month
}

/* ============================================================
   4. WORKBOOK PARSER
   Built for the ABS Café daily-ledger template:
     - one sheet per month
     - a header row containing DATE / DAILY AMOUNT / EXP.
     - profit-share labels (Shop / Manager / School.. / Staff) placed
       anywhere on the sheet, value in the next populated cell to the right
     - "Grand Total" and "Remaining" labels similarly, value to the right
   Falls back gracefully if a sheet is laid out slightly differently.
   ============================================================ */
function matchMonth(sheetName) {
  const clean = sheetName.trim();
  for (let i = 0; i < MONTH_DEFS.length; i++) {
    if (MONTH_DEFS[i].rx.test(clean)) return i;
  }
  return -1;
}

function cellText(cell) {
  if (!cell || cell.v === undefined || cell.v === null) return "";
  return String(cell.v).trim();
}

function cellNumber(cell) {
  if (!cell) return null;
  if (typeof cell.v === "number") return cell.v;
  if (typeof cell.v === "string") {
    const n = parseFloat(cell.v.replace(/[^0-9.\-]/g, ""));
    return isNaN(n) ? null : n;
  }
  return null;
}

function cellDate(cell) {
  if (!cell) return null;
  if (cell.t === "d" && cell.v instanceof Date) return cell.v;
  if (typeof cell.v === "number" && cell.w && /\d{4}/.test(cell.w)) {
    // serial date fallback
    const parsed = XLSX.SSF ? XLSX.SSF.parse_date_code(cell.v) : null;
    if (parsed) return new Date(parsed.y, parsed.m - 1, parsed.d);
  }
  return null;
}

// Search the whole sheet for a label matching `rx`; return the first numeric
// value found up to 4 cells to the right on the same row.
function findLabelValue(sheet, range, rx) {
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[addr];
      const txt = cellText(cell);
      if (txt && rx.test(txt)) {
        for (let off = 1; off <= 4; off++) {
          const vAddr = XLSX.utils.encode_cell({ r, c: c + off });
          const num = cellNumber(sheet[vAddr]);
          if (num !== null) return num;
        }
      }
    }
  }
  return null;
}

function parseSheet(sheet, sheetName) {
  const range = XLSX.utils.decode_range(sheet["!ref"] || "A1:A1");

  // ---- locate header row (cell containing exactly "DATE") ----
  let headerRow = -1, dateCol = -1, incomeCol = -1, expenseCol = -1;
  outer:
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const txt = cellText(sheet[XLSX.utils.encode_cell({ r, c })]).toLowerCase();
      if (txt === "date") {
        headerRow = r; dateCol = c;
        // scan the same row for amount / expense columns
        for (let c2 = range.s.c; c2 <= range.e.c; c2++) {
          const t2 = cellText(sheet[XLSX.utils.encode_cell({ r, c: c2 })]).toLowerCase();
          if (/amount|income/.test(t2) && incomeCol === -1) incomeCol = c2;
          if (/exp/.test(t2) && expenseCol === -1) expenseCol = c2;
        }
        break outer;
      }
    }
  }

  const monthIdx = matchMonth(sheetName);
  const monthDef = monthIdx >= 0 ? MONTH_DEFS[monthIdx] : { name: sheetName.trim(), short: sheetName.trim().slice(0, 3) };

  const result = {
    name: monthDef.name, short: monthDef.short, sheetName, monthIndex: monthIdx,
    year: null, hasData: false, records: [],
    totalIncome: 0, totalExpenses: 0, remaining: 0,
    shares: { shop: null, manager: null, school: null, staff: null },
    computedShares: false
  };

  if (headerRow === -1 || incomeCol === -1) {
    return result; // sheet doesn't match the expected template — leave empty
  }
  if (expenseCol === -1) expenseCol = incomeCol + 1;

  // ---- walk data rows until we hit a summary row or run out of data ----
  let blankStreak = 0;
  let dayCounter = 0;
  let detectedYear = null;

  for (let r = headerRow + 1; r <= range.e.r + 5 && r <= headerRow + 45; r++) {
    const incomeCell = sheet[XLSX.utils.encode_cell({ r, c: incomeCol })];
    const expenseCell = sheet[XLSX.utils.encode_cell({ r, c: expenseCol })];
    const dateCell = dateCol >= 0 ? sheet[XLSX.utils.encode_cell({ r, c: dateCol })] : null;

    const incomeTxt = cellText(incomeCell);
    const incomeNum = cellNumber(incomeCell);
    const expenseNum = cellNumber(expenseCell);
    const realDate = cellDate(dateCell);
    if (realDate && !detectedYear) detectedYear = realDate.getFullYear();

    if (/grand total/i.test(incomeTxt)) break;             // reached the summary block
    if (incomeNum === null && !incomeTxt) {
      // blank row — allow small gaps, otherwise stop
      blankStreak++;
      if (blankStreak >= 3) break;
      continue;
    }
    blankStreak = 0;
    if (incomeNum === null) continue; // a text row that isn't numeric and isn't "grand total" — skip

    dayCounter++;
    result.records.push({
      day: dayCounter,
      income: incomeNum || 0,
      expense: expenseNum || 0
    });
  }

  result.hasData = result.records.length > 0;
  result.year = detectedYear; // may be null; resolved globally after all sheets parsed

  // ---- totals: prefer explicit workbook labels, fall back to summed data ----
  const foundIncomeTotal = findLabelValue(sheet, range, /amount.*grand total|monthly amount grand total/i);
  const foundExpenseTotal = findLabelValue(sheet, range, /monthly exp.*grand total|exp.*grand total/i);
  const foundRemaining = findLabelValue(sheet, range, /remaining/i);

  result.totalIncome = foundIncomeTotal !== null ? foundIncomeTotal : result.records.reduce((s, d) => s + d.income, 0);
  result.totalExpenses = foundExpenseTotal !== null ? foundExpenseTotal : result.records.reduce((s, d) => s + d.expense, 0);
  result.remaining = foundRemaining !== null ? foundRemaining : (result.totalIncome - result.totalExpenses);

  // ---- profit shares: prefer explicit workbook values ----
  const shop = findLabelValue(sheet, range, /^shop/i);
  const manager = findLabelValue(sheet, range, /manager/i);
  const school = findLabelValue(sheet, range, /school|islamiyah/i);
  const staff = findLabelValue(sheet, range, /^staff/i);

  const missingAny = shop === null || manager === null || school === null || staff === null;
  const split = App.settings.split;
  result.shares.shop = shop !== null ? shop : result.remaining * (split.shop / 100);
  result.shares.manager = manager !== null ? manager : result.remaining * (split.manager / 100);
  result.shares.school = school !== null ? school : result.remaining * (split.school / 100);
  result.shares.staff = staff !== null ? staff : result.remaining * (split.staff / 100);
  result.computedShares = missingAny;

  return result;
}

function parseWorkbook(workbook) {
  const months = workbook.SheetNames.map((name) => parseSheet(workbook.Sheets[name], name))
                                     .filter((m) => m.monthIndex >= 0 || m.hasData);

  // resolve a global year for months whose date column didn't yield one
  const yearsFound = months.filter((m) => m.hasData && m.year).map((m) => m.year);
  const fallbackYear = yearsFound.length
    ? yearsFound.sort((a, b) => months.filter(x=>x.year===b).length - months.filter(x=>x.year===a).length)[0]
    : new Date().getFullYear();
  months.forEach((m) => { if (!m.year) m.year = fallbackYear; });

  // keep workbook (sheet) order — this preserves fiscal-year sequencing like Oct→Sep
  return months;
}

function buildFlatRecords(months) {
  const flat = [];
  months.forEach((m, mIdx) => {
    if (!m.hasData) return;
    const split = App.settings.split;
    m.records.forEach((d) => {
      const date = new Date(m.year, m.monthIndex, d.day);
      const dailyRemaining = d.income - d.expense;
      flat.push({
        date, monthIdx: mIdx, monthName: m.name, year: m.year,
        income: d.income, expense: d.expense, remaining: dailyRemaining,
        shopShare: dailyRemaining * (split.shop / 100),
        managerShare: dailyRemaining * (split.manager / 100),
        schoolShare: dailyRemaining * (split.school / 100),
        staffShare: dailyRemaining * (split.staff / 100)
      });
    });
  });
  flat.sort((a, b) => a.date - b.date);
  return flat;
}

/* ============================================================
   5. FILTERING
   ============================================================ */
function getFilteredRecords() {
  const f = App.filters;
  return App.records.filter((r) => {
    if (f.year !== "all" && String(r.year) !== String(f.year)) return false;
    if (f.month !== "all" && String(r.monthIdx) !== String(f.month)) return false;
    if (f.dateFrom && r.date < new Date(f.dateFrom)) return false;
    if (f.dateTo && r.date > new Date(f.dateTo + "T23:59:59")) return false;
    if (f.incomeMin !== "" && r.income < Number(f.incomeMin)) return false;
    if (f.incomeMax !== "" && r.income > Number(f.incomeMax)) return false;
    if (f.expenseMin !== "" && r.expense < Number(f.expenseMin)) return false;
    if (f.expenseMax !== "" && r.expense > Number(f.expenseMax)) return false;
    if (f.balanceMin !== "" && r.remaining < Number(f.balanceMin)) return false;
    if (f.balanceMax !== "" && r.remaining > Number(f.balanceMax)) return false;
    if (f.search) {
      const s = f.search.toLowerCase();
      const hay = `${fmtDate(r.date)} ${r.income} ${r.expense} ${r.remaining}`.toLowerCase();
      if (!hay.includes(s)) return false;
    }
    return true;
  });
}

function getFilteredMonths() {
  const f = App.filters;
  return App.months.filter((m) => {
    if (f.year !== "all" && String(m.year) !== String(f.year)) return false;
    if (f.month !== "all" && String(App.months.indexOf(m)) !== String(f.month)) return false;
    return true;
  });
}

/* ============================================================
   6. RENDER: KPI CARDS
   ============================================================ */
const KPI_DEFS = [
  { key: "totalIncome",   title: "Total Income",         icon: "fa-sack-dollar",        cls: "g-blue",   money: true  },
  { key: "totalExpenses", title: "Total Expenses",       icon: "fa-file-invoice-dollar",cls: "g-red",    money: true  },
  { key: "remaining",     title: "Remaining Balance",    icon: "fa-scale-balanced",     cls: "g-green",  money: true  },
  { key: "profit",        title: "Total Profit",         icon: "fa-chart-line",         cls: "g-teal",   money: true  },
  { key: "shop",          title: "Shop Share",           icon: "fa-store",              cls: "g-amber",  money: true  },
  { key: "manager",       title: "Manager Share",        icon: "fa-user-tie",           cls: "g-purple", money: true  },
  { key: "school",        title: "School Share",         icon: "fa-graduation-cap",     cls: "g-blue",   money: true  },
  { key: "staff",         title: "Staff Share",          icon: "fa-people-group",       cls: "g-green",  money: true  },
  { key: "workDays",      title: "Number of Work Days",  icon: "fa-calendar-check",     cls: "g-teal",   money: false },
  { key: "highest",       title: "Highest Daily Income", icon: "fa-arrow-trend-up",     cls: "g-amber",  money: true  },
  { key: "lowest",        title: "Lowest Daily Income",  icon: "fa-arrow-trend-down",   cls: "g-red",    money: true  },
  { key: "average",       title: "Average Daily Income", icon: "fa-calculator",         cls: "g-purple", money: true  }
];

function computeKPIs(records) {
  const incomes = records.map((r) => r.income);
  const totalIncome = records.reduce((s, r) => s + r.income, 0);
  const totalExpenses = records.reduce((s, r) => s + r.expense, 0);
  const remaining = totalIncome - totalExpenses;
  const split = App.settings.split;
  return {
    totalIncome, totalExpenses, remaining,
    profit: remaining,
    shop: remaining * (split.shop / 100),
    manager: remaining * (split.manager / 100),
    school: remaining * (split.school / 100),
    staff: remaining * (split.staff / 100),
    workDays: records.length,
    highest: incomes.length ? Math.max(...incomes) : 0,
    lowest: incomes.length ? Math.min(...incomes) : 0,
    average: incomes.length ? totalIncome / incomes.length : 0
  };
}

function computePreviousPeriodKPIs() {
  // if a single month is selected, compare with the previous month that has data
  const f = App.filters;
  if (f.month !== "all") {
    const idx = Number(f.month);
    for (let i = idx - 1; i >= 0; i--) {
      if (App.months[i] && App.months[i].hasData) {
        const prevRecords = App.records.filter((r) => r.monthIdx === i);
        return computeKPIs(prevRecords);
      }
    }
  }
  return null;
}

function renderKPIs() {
  const records = getFilteredRecords();
  const kpis = computeKPIs(records);
  const prevKpis = computePreviousPeriodKPIs();
  const grid = document.getElementById("kpiGrid");
  grid.innerHTML = "";

  KPI_DEFS.forEach((def, i) => {
    const value = kpis[def.key];
    let changeHtml = `<span class="kpi-change flat"><i class="fa-solid fa-minus"></i> —</span>`;
    if (prevKpis && prevKpis[def.key] !== undefined) {
      const prevVal = prevKpis[def.key];
      if (prevVal !== 0) {
        const pct = ((value - prevVal) / Math.abs(prevVal)) * 100;
        const up = pct >= 0;
        changeHtml = `<span class="kpi-change ${up ? "up" : "down"}"><i class="fa-solid fa-arrow-${up ? "up" : "down"}"></i> ${Math.abs(pct).toFixed(1)}%</span>`;
      }
    }
    const card = document.createElement("div");
    card.className = "kpi-card";
    card.style.animationDelay = (i * 45) + "ms";
    card.innerHTML = `
      <div class="kpi-top">
        <div class="kpi-icon ${def.cls}"><i class="fa-solid ${def.icon}"></i></div>
        ${changeHtml}
      </div>
      <div class="kpi-title">${def.title}</div>
      <div class="kpi-value" data-target="${value}" data-money="${def.money}">${def.money ? fmtMoney(0) : "0"}</div>
      <div class="kpi-spark"><canvas id="spark-${def.key}"></canvas></div>
    `;
    grid.appendChild(card);
    const valEl = card.querySelector(".kpi-value");
    requestAnimationFrame(() => animateCounter(valEl, value, def.money));
    renderSparkline(`spark-${def.key}`, def.key);
  });
}

function renderSparkline(canvasId, key) {
  const ctx = document.getElementById(canvasId);
  if (!ctx) return;
  if (App.charts[canvasId]) App.charts[canvasId].destroy();

  const monthsWithData = App.months.filter((m) => m.hasData);
  let data = [];
  if (["highest", "lowest", "average", "workDays"].includes(key)) {
    const recs = getFilteredRecords().slice(-14);
    data = recs.map((r) => r.income);
  } else {
    data = monthsWithData.map((m) => {
      switch (key) {
        case "totalExpenses": return m.totalExpenses;
        case "remaining": case "profit": return m.remaining;
        case "shop": return m.shares.shop;
        case "manager": return m.shares.manager;
        case "school": return m.shares.school;
        case "staff": return m.shares.staff;
        default: return m.totalIncome;
      }
    });
  }
  if (!data.length) data = [0, 0];
  const color = getComputedStyle(document.body).getPropertyValue("--primary").trim() || PALETTE.blue;

  App.charts[canvasId] = new Chart(ctx, {
    type: "line",
    data: { labels: data.map((_, i) => i), datasets: [{ data, borderColor: color, borderWidth: 2, pointRadius: 0, tension: 0.4, fill: true, backgroundColor: hexToRgba(color, 0.12) }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 600 },
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: { x: { display: false }, y: { display: false } },
      elements: { point: { radius: 0 } }
    }
  });
}

function hexToRgba(hex, alpha) {
  const h = hex.replace("#", "");
  const bigint = parseInt(h.length === 3 ? h.split("").map(c => c + c).join("") : h, 16);
  const r = (bigint >> 16) & 255, g = (bigint >> 8) & 255, b = bigint & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

/* ============================================================
   7. RENDER: CHARTS
   ============================================================ */
function destroyChart(id) { if (App.charts[id]) { App.charts[id].destroy(); delete App.charts[id]; } }

function baseGridOptions() {
  return {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, padding: 14, font: { size: 11.5 } } },
      zoom: { zoom: { wheel: { enabled: true }, pinch: { enabled: true }, mode: "x" }, pan: { enabled: true, mode: "x" } }
    },
    scales: {
      x: { grid: { display: false }, ticks: { font: { size: 11 } } },
      y: { grid: { color: PALETTE.grid }, ticks: { font: { size: 11 }, callback: (v) => fmtNum(v) } }
    }
  };
}

function renderAllCharts() {
  const filteredMonths = getFilteredMonths();
  const monthsWithData = filteredMonths.length ? filteredMonths : App.months;
  const records = getFilteredRecords();
  const labelsMonths = monthsWithData.map((m) => m.short);

  renderIncomeVsExpense(monthsWithData, labelsMonths);
  renderProfitPie("chart-profitPie");
  renderProfitPie("chart-profitDoughnut", true);
  renderTrendChart("chart-incomeTrend", monthsWithData, labelsMonths, "totalIncome", PALETTE.blue, "Income");
  renderTrendChart("chart-expenseTrend", monthsWithData, labelsMonths, "totalExpenses", PALETTE.red, "Expenses");
  renderMonthlyComparison(monthsWithData, labelsMonths);
  renderTrendChart("chart-balanceTrend", monthsWithData, labelsMonths, "remaining", PALETTE.green, "Balance");
  renderWeeklyChart("chart-balanceByWeek", records, "remaining", PALETTE.green, "Balance");
  renderDailyChart("chart-dailyRevenue", records, "income", PALETTE.blue, "Income");
  renderIncomeDistribution(monthsWithData);
  renderWeeklyChart("chart-revenueByWeek", records, "income", PALETTE.blue, "Revenue");
  renderDailyChart("chart-dailyExpense", records, "expense", PALETTE.red, "Expense");
  renderWeeklyChart("chart-expenseByWeek", records, "expense", PALETTE.red, "Expense");
}

function renderIncomeVsExpense(months, labels) {
  const id = "chart-incomeVsExpense"; destroyChart(id);
  const ctx = document.getElementById(id); if (!ctx) return;
  App.charts[id] = new Chart(ctx, {
    type: "bar",
    data: {
      labels, datasets: [
        { label: "Income", data: months.map((m) => m.totalIncome), backgroundColor: PALETTE.blue, borderRadius: 6, maxBarThickness: 34 },
        { label: "Expenses", data: months.map((m) => m.totalExpenses), backgroundColor: PALETTE.amber, borderRadius: 6, maxBarThickness: 34 }
      ]
    },
    options: baseGridOptions()
  });
}

function renderProfitPie(id, isDoughnut) {
  destroyChart(id);
  const ctx = document.getElementById(id); if (!ctx) return;
  const months = getFilteredMonths().filter((m) => m.hasData);
  const set = months.length ? months : App.months.filter((m) => m.hasData);
  const totals = set.reduce((acc, m) => {
    acc.shop += m.shares.shop; acc.manager += m.shares.manager;
    acc.school += m.shares.school; acc.staff += m.shares.staff;
    return acc;
  }, { shop: 0, manager: 0, school: 0, staff: 0 });

  const f = App.filters.recipient;
  const labels = ["Shop (20%)", "Manager (20%)", "School / Islamiyah (30%)", "Staff (30%)"];
  const keys = ["shop", "manager", "school", "staff"];
  const colors = [PALETTE.blue, PALETTE.violet, PALETTE.green, PALETTE.amber];
  const data = keys.map((k) => totals[k]);
  const bg = f === "all" ? colors : colors.map((c, i) => keys[i] === f ? c : hexToRgba(c, 0.18));

  App.charts[id] = new Chart(ctx, {
    type: isDoughnut ? "doughnut" : "pie",
    data: { labels, datasets: [{ data, backgroundColor: bg, borderWidth: isDoughnut ? 3 : 1, borderColor: getComputedStyle(document.body).getPropertyValue("--card") || "#fff" }] },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: isDoughnut ? "68%" : 0,
      plugins: { legend: { position: isDoughnut ? "bottom" : "bottom", labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, font: { size: 11 } } },
        tooltip: { callbacks: { label: (c) => ` ${c.label}: ${fmtMoney(c.parsed)}` } } }
    }
  });

  if (isDoughnut) {
    const total = data.reduce((a, b) => a + b, 0);
    document.getElementById("profitRingValue").textContent = fmtMoney(total);
  }
}

function renderTrendChart(id, months, labels, field, color, label) {
  destroyChart(id);
  const ctx = document.getElementById(id); if (!ctx) return;
  App.charts[id] = new Chart(ctx, {
    type: "line",
    data: { labels, datasets: [{ label, data: months.map((m) => m[field]), borderColor: color, backgroundColor: hexToRgba(color, 0.14), fill: true, tension: 0.35, pointRadius: 3, pointBackgroundColor: color }] },
    options: baseGridOptions()
  });
}

function renderMonthlyComparison(months, labels) {
  const id = "chart-monthlyComparison"; destroyChart(id);
  const ctx = document.getElementById(id); if (!ctx) return;
  App.charts[id] = new Chart(ctx, {
    type: "bar",
    data: {
      labels, datasets: [
        { label: "Income", data: months.map((m) => m.totalIncome), backgroundColor: PALETTE.blue, borderRadius: 6 },
        { label: "Expenses", data: months.map((m) => m.totalExpenses), backgroundColor: PALETTE.red, borderRadius: 6 },
        { label: "Remaining", data: months.map((m) => m.remaining), backgroundColor: PALETTE.green, borderRadius: 6 }
      ]
    },
    options: baseGridOptions()
  });
}

function weeklyAggregate(records, field) {
  const weeks = {};
  records.forEach((r) => {
    const key = `${r.monthName.slice(0, 3)} · Wk ${isoWeekOfMonth(r.date)}`;
    weeks[key] = (weeks[key] || 0) + r[field];
  });
  return weeks;
}

function renderWeeklyChart(id, records, field, color, label) {
  destroyChart(id);
  const ctx = document.getElementById(id); if (!ctx) return;
  const weeks = weeklyAggregate(records, field);
  const labels = Object.keys(weeks);
  App.charts[id] = new Chart(ctx, {
    type: "bar",
    data: { labels, datasets: [{ label, data: Object.values(weeks), backgroundColor: color, borderRadius: 6, maxBarThickness: 40 }] },
    options: baseGridOptions()
  });
}

function renderDailyChart(id, records, field, color, label) {
  destroyChart(id);
  const ctx = document.getElementById(id); if (!ctx) return;
  const sorted = [...records].sort((a, b) => a.date - b.date);
  App.charts[id] = new Chart(ctx, {
    type: "line",
    data: {
      labels: sorted.map((r) => fmtDate(r.date)),
      datasets: [{ label, data: sorted.map((r) => r[field]), borderColor: color, backgroundColor: hexToRgba(color, 0.1), fill: true, tension: 0.3, pointRadius: sorted.length > 40 ? 0 : 2 }]
    },
    options: baseGridOptions()
  });
}

function renderIncomeDistribution(months) {
  const id = "chart-incomeDistribution"; destroyChart(id);
  const ctx = document.getElementById(id); if (!ctx) return;
  const withData = months.filter((m) => m.hasData);
  const set = withData.length ? withData : months;
  const colors = [PALETTE.blue, PALETTE.blueLight, PALETTE.green, PALETTE.greenLight, PALETTE.amber, PALETTE.amberLight, PALETTE.violet, PALETTE.violetLight, PALETTE.teal, PALETTE.tealLight, PALETTE.red, PALETTE.redLight];
  App.charts[id] = new Chart(ctx, {
    type: "doughnut",
    data: { labels: set.map((m) => m.short), datasets: [{ data: set.map((m) => m.totalIncome), backgroundColor: set.map((_, i) => colors[i % colors.length]) }] },
    options: { responsive: true, maintainAspectRatio: false, cutout: "62%", plugins: { legend: { position: "bottom", labels: { boxWidth: 9, boxHeight: 9, font: { size: 10.5 } } } } }
  });
}

/* ============================================================
   8. RENDER: MONTH PILLS / PROFIT BARS / TABLE
   ============================================================ */
function renderMonthPills() {
  const wrap = document.getElementById("monthPills");
  wrap.innerHTML = "";
  App.months.forEach((m, i) => {
    const pill = document.createElement("button");
    pill.className = `month-pill ${m.hasData ? "has-data" : ""} ${String(App.filters.month) === String(i) ? "active" : ""}`;
    pill.textContent = `${m.name} ${m.year}`;
    pill.addEventListener("click", () => {
      document.getElementById("filterMonth").value = String(App.filters.month) === String(i) ? "all" : String(i);
      document.getElementById("filterMonth").dispatchEvent(new Event("change"));
    });
    wrap.appendChild(pill);
  });
}

function renderProfitBars() {
  const wrap = document.getElementById("profitBars");
  wrap.innerHTML = "";
  const months = getFilteredMonths().filter((m) => m.hasData);
  const set = months.length ? months : App.months.filter((m) => m.hasData);
  const totals = set.reduce((acc, m) => {
    acc.shop += m.shares.shop; acc.manager += m.shares.manager;
    acc.school += m.shares.school; acc.staff += m.shares.staff;
    acc.remaining += m.remaining;
    return acc;
  }, { shop: 0, manager: 0, school: 0, staff: 0, remaining: 0 });

  document.getElementById("profitRingLabel").textContent = "Remaining Balance";

  const rows = [
    { key: "shop", label: "Shop", pct: App.settings.split.shop, color: PALETTE.blue },
    { key: "manager", label: "Manager", pct: App.settings.split.manager, color: PALETTE.violet },
    { key: "school", label: "School / Islamiyah", pct: App.settings.split.school, color: PALETTE.green },
    { key: "staff", label: "Staff", pct: App.settings.split.staff, color: PALETTE.amber }
  ];
  const maxVal = Math.max(...rows.map((r) => totals[r.key]), 1);

  rows.forEach((r) => {
    const row = document.createElement("div");
    row.className = "profit-bar-row";
    row.innerHTML = `
      <div class="profit-bar-top"><span>${r.label} <span style="color:var(--ink-faint)">(${r.pct}%)</span></span><strong>${fmtMoney(totals[r.key])}</strong></div>
      <div class="profit-bar-track"><div class="profit-bar-fill" style="background:${r.color}"></div></div>
    `;
    wrap.appendChild(row);
    requestAnimationFrame(() => { row.querySelector(".profit-bar-fill").style.width = ((totals[r.key] / maxVal) * 100) + "%"; });
  });
}

function renderTable() {
  const records = getFilteredRecords();
  const rows = records.map((r) => [
    fmtDate(r.date), fmtMoney(r.income), fmtMoney(r.expense), fmtMoney(r.remaining),
    fmtMoney(r.shopShare), fmtMoney(r.managerShare), fmtMoney(r.schoolShare), fmtMoney(r.staffShare)
  ]);

  if ($.fn.DataTable.isDataTable("#ledgerTable")) {
    App.dataTable.clear();
    App.dataTable.rows.add(rows);
    App.dataTable.draw();
    return;
  }

  App.dataTable = $("#ledgerTable").DataTable({
    data: rows,
    pageLength: 10,
    lengthMenu: [10, 25, 50, 100],
    scrollX: true,
    fixedHeader: false,
    dom: '<"dt-toolbar"Bf>rt<"dt-footer"lip>',
    buttons: [
      { extend: "excelHtml5", text: '<i class="fa-solid fa-file-excel"></i> Excel', className: "dt-btn" },
      { extend: "csvHtml5", text: '<i class="fa-solid fa-file-csv"></i> CSV', className: "dt-btn" },
      { extend: "pdfHtml5", text: '<i class="fa-solid fa-file-pdf"></i> PDF', className: "dt-btn" },
      { extend: "print", text: '<i class="fa-solid fa-print"></i> Print', className: "dt-btn" },
      { extend: "colvis", text: '<i class="fa-solid fa-table-columns"></i> Columns', className: "dt-btn" }
    ]
  });
}

/* ============================================================
   9. FILTER OPTIONS / EMPTY STATES
   ============================================================ */
function populateFilterOptions() {
  const yearSel = document.getElementById("filterYear");
  const years = [...new Set(App.months.map((m) => m.year))].sort();
  yearSel.innerHTML = `<option value="all">All Years</option>` + years.map((y) => `<option value="${y}">${y}</option>`).join("");

  const monthSel = document.getElementById("filterMonth");
  monthSel.innerHTML = `<option value="all">All Months</option>` + App.months.map((m, i) => `<option value="${i}">${m.name} ${m.year}</option>`).join("");
}

function updateEmptyStates() {
  const anyData = App.months.some((m) => m.hasData);
  const filteredHasRecords = getFilteredRecords().length > 0;
  const singleMonthSelected = App.filters.month !== "all";

  document.getElementById("emptyStateNoRecord").hidden = !(anyData && !filteredHasRecords);
  document.getElementById("dataViews").hidden = anyData && !filteredHasRecords;
}

/* ============================================================
   10. FULL RE-RENDER PIPELINE
   ============================================================ */
function renderAll() {
  populateFilterOptions();
  syncFilterInputsFromState();
  updateEmptyStates();
  renderKPIs();
  renderAllCharts();
  renderMonthPills();
  renderProfitBars();
  renderTable();
  updateHeaderMeta();
}

function syncFilterInputsFromState() {
  document.getElementById("filterYear").value = App.filters.year;
  document.getElementById("filterMonth").value = App.filters.month;
}

function updateHeaderMeta() {
  const f = App.filters;
  if (f.month !== "all" && App.months[f.month]) {
    document.getElementById("headerMonth").textContent = App.months[f.month].name;
    document.getElementById("headerYear").textContent = App.months[f.month].year;
  } else {
    document.getElementById("headerMonth").textContent = "All Months";
    document.getElementById("headerYear").textContent = f.year !== "all" ? f.year : "";
  }
  document.getElementById("headerUploadTime").textContent = App.uploadTime ? App.uploadTime.toLocaleString() : "never";
}

/* ============================================================
   11. WORKBOOK UPLOAD HANDLING
   ============================================================ */

// ---- shared: apply a freshly-parsed workbook to app state + UI ----
function applyParsedWorkbook(months, sourceName, isRemote, silent) {
  const signature = JSON.stringify(months.map((m) => [m.name, m.year, m.totalIncome, m.totalExpenses, m.remaining, m.shares]));
  if (App._lastSignature === signature) return false; // nothing actually changed — skip a needless re-render

  App.workbookName = sourceName;
  App.uploadTime = new Date();
  App.months = months;
  App.records = buildFlatRecords(months);
  App.isRemoteSynced = isRemote;
  App._lastSignature = signature;
  if (!silent) {
    App.filters = { year: "all", month: "all", dateFrom: "", dateTo: "", recipient: "all", incomeMin: "", incomeMax: "", expenseMin: "", expenseMax: "", balanceMin: "", balanceMax: "", search: "" };
  }

  document.getElementById("emptyStateNoFile").hidden = true;
  document.getElementById("dashboardBody").hidden = false;
  updateWorkbookChip();

  renderAll();
  return true;
}

function updateWorkbookChip() {
  const chip = document.getElementById("workbookChip");
  const name = App.workbookName || "No workbook loaded";
  chip.querySelector("i").className = "fa-solid fa-cloud-arrow-down";
  document.getElementById("workbookChipName").textContent = name.length > 22 ? name.slice(0, 20) + "…" : name;
  document.getElementById("workbookChipMeta").textContent = `Synced from GitHub — checked ${new Date().toLocaleTimeString()}`;
}

/* ============================================================
   11b. GITHUB-HOSTED WORKBOOK — AUTO SYNC
   Point this at the Excel file living in your repo (same site, so a
   plain relative fetch works — no API keys, no CORS issues). Replace
   that one file every month and every viewer picks it up automatically.
   ============================================================ */
const SYNC_CONFIG = {
  DATA_URL: "data/monthly-workbook.xlsx", // <-- path to the workbook inside your repo
  POLL_INTERVAL_MS: 5 * 60 * 1000,        // re-check every 5 minutes while a tab is open
  ENABLED: true
};

async function fetchRemoteWorkbook(silent) {
  if (!SYNC_CONFIG.ENABLED) return;
  try {
    const bustUrl = SYNC_CONFIG.DATA_URL + (SYNC_CONFIG.DATA_URL.includes("?") ? "&" : "?") + "v=" + Date.now();
    const res = await fetch(bustUrl, { cache: "no-store" });
    if (!res.ok) throw new Error("not found (" + res.status + ")");
    const buf = await res.arrayBuffer();
    const workbook = XLSX.read(new Uint8Array(buf), { type: "array", cellDates: true });
    const months = parseWorkbook(workbook);
    const changed = applyParsedWorkbook(months, SYNC_CONFIG.DATA_URL.split("/").pop(), true, silent);
    if (changed) {
      if (silent) { toast("Dashboard updated with the latest upload.", "success"); pushNotification("Picked up a newer workbook from GitHub."); }
    } else if (!silent) {
      updateWorkbookChip();
    }
    return true;
  } catch (err) {
    // Expected until the admin commits the first workbook, or when opened via file:// (fetch of local
    // files is blocked by the browser, so this only works once the site is actually hosted) — fail quietly.
    if (!silent) console.info("No GitHub-hosted workbook found yet:", err.message);
    return false;
  }
}

function startRemoteSync() {
  fetchRemoteWorkbook(false).then((found) => {
    if (!found) {
      document.getElementById("workbookChipMeta").textContent = "Waiting for a workbook at " + SYNC_CONFIG.DATA_URL;
    }
  });
  setInterval(() => fetchRemoteWorkbook(true), SYNC_CONFIG.POLL_INTERVAL_MS);
}

function pushNotification(text) {
  const list = document.getElementById("notifList");
  const empty = list.querySelector(".notif-empty");
  if (empty) empty.remove();
  const item = document.createElement("div");
  item.className = "notif-item";
  item.innerHTML = `<strong>${new Date().toLocaleTimeString()}</strong>${text}`;
  list.prepend(item);
  document.getElementById("notifDot").hidden = false;
}

/* ============================================================
   12. EXPORTS
   ============================================================ */
function exportChartPNG(chartId) {
  const chart = App.charts["chart-" + chartId];
  if (!chart) return;
  const a = document.createElement("a");
  a.href = chart.toBase64Image();
  a.download = `${chartId}.png`;
  a.click();
}

function exportDashboardPNG() {
  toast("Rendering snapshot…", "info");
  html2canvas(document.querySelector(".content"), { backgroundColor: getComputedStyle(document.body).backgroundColor, scale: 1.4 }).then((canvas) => {
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = "abs-dashboard.png";
    a.click();
  });
}

function exportDashboardPDF() {
  toast("Building PDF…", "info");
  html2canvas(document.querySelector(".content"), { backgroundColor: "#ffffff", scale: 1.4 }).then((canvas) => {
    const { jsPDF } = window.jspdf;
    const imgData = canvas.toDataURL("image/png");
    const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    const pageW = pdf.internal.pageSize.getWidth();
    const imgW = pageW - 40;
    const imgH = (canvas.height * imgW) / canvas.width;
    pdf.setFontSize(14);
    pdf.text("ABS Café & Printing Press — Monthly Financial Dashboard", 20, 24);
    pdf.addImage(imgData, "PNG", 20, 36, imgW, imgH);
    pdf.save("abs-dashboard.pdf");
  });
}

function exportRecordsExcel() {
  const records = getFilteredRecords();
  const rows = records.map((r) => ({
    Date: fmtDate(r.date), Income: r.income, Expenses: r.expense, "Remaining Balance": r.remaining,
    "Shop Share": r.shopShare, "Manager Share": r.managerShare, "School Share": r.schoolShare, "Staff Share": r.staffShare
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Ledger");
  XLSX.writeFile(wb, "abs-dashboard-export.xlsx");
}

function exportRecordsCSV() {
  const records = getFilteredRecords();
  const header = "Date,Income,Expenses,Remaining Balance,Shop Share,Manager Share,School Share,Staff Share";
  const lines = records.map((r) => [fmtDate(r.date), r.income, r.expense, r.remaining, r.shopShare.toFixed(2), r.managerShare.toFixed(2), r.schoolShare.toFixed(2), r.staffShare.toFixed(2)].join(","));
  downloadBlob([header, ...lines].join("\n"), "abs-dashboard-export.csv", "text/csv");
}

/* ============================================================
   13. EVENT WIRING
   ============================================================ */
function wireSyncControls() {
  const trigger = () => {
    toast("Checking GitHub for the latest workbook…", "info");
    fetchRemoteWorkbook(false).then((found) => {
      if (!found) toast("No workbook found at " + SYNC_CONFIG.DATA_URL + " yet.", "error");
      else toast("Up to date.", "success");
    });
  };
  document.getElementById("syncNowBtn").addEventListener("click", trigger);
  const retryBtn = document.getElementById("retrySyncBtn");
  if (retryBtn) retryBtn.addEventListener("click", trigger);
}

function wireFilters() {
  const applyDebounced = debounce(() => { renderAll(); }, 180);
  const bindings = [
    ["filterYear", "year"], ["filterMonth", "month"], ["filterDateFrom", "dateFrom"], ["filterDateTo", "dateTo"],
    ["filterRecipient", "recipient"], ["filterIncomeMin", "incomeMin"], ["filterIncomeMax", "incomeMax"],
    ["filterExpenseMin", "expenseMin"], ["filterExpenseMax", "expenseMax"], ["filterBalanceMin", "balanceMin"], ["filterBalanceMax", "balanceMax"]
  ];
  bindings.forEach(([id, key]) => {
    document.getElementById(id).addEventListener(key.includes("date") ? "change" : "change", (e) => {
      App.filters[key] = e.target.value; renderAll();
    });
  });
  document.getElementById("filterSearch").addEventListener("input", (e) => { App.filters.search = e.target.value; applyDebounced(); });

  document.getElementById("resetFiltersBtn").addEventListener("click", () => {
    App.filters = { year: "all", month: "all", dateFrom: "", dateTo: "", recipient: "all", incomeMin: "", incomeMax: "", expenseMin: "", expenseMax: "", balanceMin: "", balanceMax: "", search: "" };
    document.getElementById("filterSearch").value = "";
    document.getElementById("filterDateFrom").value = "";
    document.getElementById("filterDateTo").value = "";
    document.querySelectorAll('#dashboardBody input[type="number"]').forEach((i) => (i.value = ""));
    document.getElementById("filterRecipient").value = "all";
    renderAll();
    toast("Filters reset.", "info");
  });
}

function wireNav() {
  document.querySelectorAll(".nav-link").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      document.querySelectorAll(".nav-link").forEach((l) => l.classList.remove("active"));
      link.classList.add("active");
      const targetId = link.dataset.section;

      document.querySelectorAll(".content-section").forEach((s) => (s.hidden = true));
      const target = document.getElementById(targetId);

      if (["section-settings", "section-help"].includes(targetId)) {
        document.getElementById("emptyStateNoFile").hidden = true;
        document.getElementById("dashboardBody").hidden = true;
        target.hidden = false;
      } else {
        const hasWorkbook = App.months.length > 0;
        document.getElementById("emptyStateNoFile").hidden = hasWorkbook;
        document.getElementById("dashboardBody").hidden = !hasWorkbook;
        if (hasWorkbook) { target.hidden = false; updateEmptyStates(); }
      }
      document.getElementById("sidebar").classList.remove("mobile-open");
    });
  });
}

function wireTheme() {
  document.getElementById("themeToggleBtn").addEventListener("click", () => {
    const html = document.documentElement;
    const next = html.dataset.theme === "dark" ? "light" : "dark";
    setTheme(next);
  });
  document.querySelectorAll("#settingsThemeSeg button").forEach((btn) => {
    btn.addEventListener("click", () => setTheme(btn.dataset.mode));
  });
  document.querySelectorAll(".swatch").forEach((sw) => {
    sw.addEventListener("click", () => {
      document.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
      sw.classList.add("active");
      document.documentElement.setAttribute("data-palette", sw.dataset.palette === "royal" ? "" : sw.dataset.palette);
      if (sw.dataset.palette === "royal") document.documentElement.removeAttribute("data-palette");
      refreshChartTheme();
    });
  });
}

function setTheme(mode) {
  document.documentElement.setAttribute("data-theme", mode);
  document.getElementById("themeToggleBtn").innerHTML = `<i class="fa-solid fa-${mode === "dark" ? "sun" : "moon"}"></i>`;
  document.querySelectorAll("#settingsThemeSeg button").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  refreshChartTheme();
}

function refreshChartTheme() {
  if (App.months.length) renderAll();
}

function wireSettings() {
  document.getElementById("settingsCurrency").addEventListener("change", (e) => { App.settings.currency = e.target.value; if (App.months.length) renderAll(); });
  document.getElementById("settingsDateFormat").addEventListener("change", (e) => { App.settings.dateFormat = e.target.value; if (App.months.length) renderAll(); });

  ["splitShop", "splitManager", "splitSchool", "splitStaff"].forEach((id) => {
    document.getElementById(id).addEventListener("input", () => {
      const total = ["splitShop", "splitManager", "splitSchool", "splitStaff"].reduce((s, i) => s + Number(document.getElementById(i).value || 0), 0);
      document.getElementById("splitTotalNote").textContent = `Total: ${total}%`;
      document.getElementById("splitTotalNote").style.color = total === 100 ? "var(--secondary)" : "var(--danger)";
      App.settings.split = {
        shop: Number(document.getElementById("splitShop").value || 0),
        manager: Number(document.getElementById("splitManager").value || 0),
        school: Number(document.getElementById("splitSchool").value || 0),
        staff: Number(document.getElementById("splitStaff").value || 0)
      };
      if (App.months.length) { App.records = buildFlatRecords(App.months); renderAll(); }
    });
  });
}

function wireHeaderMisc() {
  document.getElementById("exportMenuBtn").addEventListener("click", (e) => { e.stopPropagation(); document.getElementById("exportMenu").classList.toggle("open"); });
  document.querySelectorAll("[data-export]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("exportMenu").classList.remove("open");
      const type = btn.dataset.export;
      if (!App.months.length) { toast("Upload a workbook first.", "error"); return; }
      if (type === "png") exportDashboardPNG();
      if (type === "pdf") exportDashboardPDF();
      if (type === "excel") exportRecordsExcel();
      if (type === "csv") exportRecordsCSV();
      if (type === "print") window.print();
    });
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".export-dropdown")) document.getElementById("exportMenu").classList.remove("open");
    if (!e.target.closest("#notifBtn") && !e.target.closest("#notifPanel")) document.getElementById("notifPanel").classList.remove("open");
  });
  document.getElementById("notifBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    document.getElementById("notifPanel").classList.toggle("open");
    document.getElementById("notifDot").hidden = true;
  });

  document.querySelectorAll("[data-chart-export]").forEach((btn) => {
    btn.addEventListener("click", () => exportChartPNG(btn.dataset.chartExport));
  });

  document.getElementById("sidebarCollapseBtn").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("collapsed"));
  document.getElementById("mobileMenuBtn").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("mobile-open"));
}

/* ============================================================
   14. INIT
   ============================================================ */
document.addEventListener("DOMContentLoaded", () => {
  if (window.Chart && window.ChartZoom) Chart.register(window.ChartZoom);

  wireSyncControls();
  wireFilters();
  wireNav();
  wireTheme();
  wireSettings();
  wireHeaderMisc();
  startRemoteSync();

  setTimeout(() => document.getElementById("app-loader").classList.add("hide"), 700);
});

})();
