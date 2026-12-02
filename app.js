const $ = (selector) => document.querySelector(selector);
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const storageKey = "meu-fluxo-dados-v1";
let transactions = [];
let investments = [];
let loans = [];
let cardBills = {};

function makeId() { return crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
function escapeHtml(text = "") { return String(text).replace(/[&<>'"]/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[char])); }
function localIsoDate(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function monthValue(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`; }
function formatDate(date) { return new Intl.DateTimeFormat("pt-BR").format(date); }
function cycleForClosingMonth(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const startsAt = new Date(year, monthNumber - 2, 25, 12);
  const endsAt = new Date(year, monthNumber - 1, 24, 12, 59, 59);
  return { startsAt, endsAt, key: monthValue(startsAt), label: startsAt.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }) };
}
function cycleForDate(dateString) {
  const date = new Date(`${dateString}T12:00`);
  const closingDate = new Date(date.getFullYear(), date.getMonth() + (date.getDate() >= 25 ? 1 : 0), 1);
  return cycleForClosingMonth(monthValue(closingDate));
}
function currentClosingMonth(date = new Date()) {
  return monthValue(new Date(date.getFullYear(), date.getMonth() + (date.getDate() >= 25 ? 1 : 0), 1));
}
function defaultLoans() { return [{ id: "emprestimo-dentista", name: "Empréstimo dentista", total: 5000, paid: 1952.65, monthly_amount: 417, deposits: [] }]; }
function saveData() { localStorage.setItem(storageKey, JSON.stringify({ version: 3, transactions, investments, loans, cardBills })); }

function migrateCardBills(saved) {
  if (Number(saved.version) >= 3 || !saved.cardBills || typeof saved.cardBills !== "object") return saved.cardBills || {};
  return Object.entries(saved.cardBills).reduce((migrated, [key, value]) => {
    const separator = key.indexOf(":");
    const card = key.slice(0, separator);
    const oldMonth = key.slice(separator + 1);
    const newKey = separator > 0 && /^\d{4}-\d{2}$/.test(oldMonth) ? `${card}:${cycleForClosingMonth(oldMonth).key}` : key;
    if (!migrated[newKey]) migrated[newKey] = value;
    return migrated;
  }, {});
}

function loadData() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
    transactions = Array.isArray(saved.transactions) ? saved.transactions : [];
    investments = Array.isArray(saved.investments) ? saved.investments : [];
    loans = Array.isArray(saved.loans) ? saved.loans : defaultLoans();
    cardBills = migrateCardBills(saved);
  } catch { transactions = []; investments = []; loans = defaultLoans(); cardBills = {}; }
  saveData();
  updateDashboard();
}

function updateDashboard() {
  const month = $("#reference-month").value;
  const cycle = cycleForClosingMonth(month);
  const visible = transactions.filter(t => {
    const date = new Date(`${t.transaction_date}T12:00`);
    return date >= cycle.startsAt && date <= cycle.endsAt;
  });
  $("#cycle-description").textContent = `Ciclo de ${cycle.label}: ${formatDate(cycle.startsAt)} a ${formatDate(cycle.endsAt)}. Fecha no dia 25.`;
  const income = visible.filter(t => t.type === "income").reduce((sum, t) => sum + Number(t.amount), 0);
  const expense = visible.filter(t => t.type === "expense").reduce((sum, t) => sum + Number(t.amount), 0);
  const invested = investments.reduce((sum, item) => sum + Number(item.current_value), 0);
  $("#income-total").textContent = money.format(income);
  $("#expense-total").textContent = money.format(expense);
  $("#balance-total").textContent = money.format(income - expense);
  $("#investment-total").textContent = money.format(invested);

  renderLoans();
  renderCardBills(cycle, visible);

  const byCategory = Object.entries(visible.filter(t => t.type === "expense").reduce((map, t) => ({ ...map, [t.category]: (map[t.category] || 0) + Number(t.amount) }), {})).sort((a, b) => b[1] - a[1]);
  const maximum = byCategory[0]?.[1] || 1;
  $("#categories").innerHTML = byCategory.length ? byCategory.map(([category, value]) => `<div class="bar-row"><span>${escapeHtml(category)}</span><div class="bar-track"><div class="bar-fill" style="width:${value / maximum * 100}%"></div></div><strong>${money.format(value)}</strong></div>`).join("") : "<p class='muted'>Ainda não há despesas neste ciclo.</p>";
  const tips = [];
  if (!visible.length) tips.push("Ainda não há movimentações neste ciclo.");
  if (income && expense > income) tips.push(`Suas despesas estão ${money.format(expense - income)} acima das receitas neste ciclo. Vale revisar os maiores gastos.`);
  else if (income && expense) tips.push(`Você preservou ${money.format(income - expense)} das receitas neste ciclo. Considere transformar uma parte em aporte.`);
  if (byCategory[0] && expense) tips.push(`${byCategory[0][0]} é sua maior categoria: ${money.format(byCategory[0][1])}, ou ${Math.round(byCategory[0][1] / expense * 100)}% das despesas.`);
  if (!investments.length) tips.push("Você ainda não cadastrou investimentos. Comece anotando o valor atual de cada aplicação para acompanhar seu patrimônio.");
  $("#insights").innerHTML = tips.map(tip => `<div class="insight">${tip}</div>`).join("");
  $("#transactions-list").innerHTML = visible.length ? [...visible].sort((a, b) => b.transaction_date.localeCompare(a.transaction_date)).map(t => recordHtml(t, "transaction")).join("") : "<p class='muted'>Nenhum lançamento no ciclo.</p>";
  $("#investment-list").innerHTML = investments.length ? investments.map(i => recordHtml(i, "investment")).join("") : "<p class='muted'>Nenhum investimento cadastrado.</p>";
}

function renderLoans() {
  $("#loan-list").innerHTML = loans.map(loan => {
    const paid = Math.min(Number(loan.paid) || 0, Number(loan.total) || 0);
    const remaining = Math.max(0, Number(loan.total) - paid);
    const percentage = loan.total ? Math.min(100, paid / loan.total * 100) : 0;
    const months = loan.monthly_amount ? Math.ceil(remaining / loan.monthly_amount) : null;
    return `<div class="loan-card"><div class="loan-summary"><div><strong>${escapeHtml(loan.name)}</strong><small>${money.format(paid)} de ${money.format(loan.total)} guardados</small></div><strong>${Math.round(percentage)}%</strong></div><div class="progress-track"><div class="progress-fill" style="width:${percentage}%"></div></div><div class="loan-numbers"><span>Faltam <strong>${money.format(remaining)}</strong></span><span>Depósito mensal: <strong>${money.format(loan.monthly_amount)}</strong></span></div><p class="muted">${remaining ? `Neste ritmo, faltam cerca de ${months} ${months === 1 ? "mês" : "meses"}.` : "Meta concluída!"}</p><form class="loan-deposit-form" data-id="${loan.id}"><label>Registrar depósito<input name="amount" type="number" min="0.01" step="0.01" value="${remaining ? loan.monthly_amount : ""}" required /></label><button type="submit" ${remaining ? "" : "disabled"}>Adicionar</button></form></div>`;
  }).join("");
}

function renderCardBills(cycle, visible) {
  const cards = [{ id: "pagbank", name: "Cartão PagBank" }, { id: "mercado", name: "Cartão Mercado Pago" }];
  $("#card-bills").innerHTML = cards.map(card => {
    const total = visible.filter(t => t.type === "expense" && t.payment_method === card.id).reduce((sum, t) => sum + Number(t.amount), 0);
    const key = `${card.id}:${cycle.key}`;
    const paid = Boolean(cardBills[key]?.paid);
    return `<div class="card-bill"><div><strong>${card.name}</strong><small>Fatura do ciclo ${formatDate(cycle.startsAt)} a ${formatDate(cycle.endsAt)}</small></div><div class="card-bill-value"><strong>${money.format(total)}</strong><button class="bill-status ${paid ? "paid" : ""}" data-card="${card.id}" data-cycle="${cycle.key}" ${total ? "" : "disabled"}>${paid ? "Fatura paga" : "Marcar como paga"}</button></div></div>`;
  }).join("");
}

function recordHtml(item, kind) {
  const transaction = kind === "transaction";
  const title = transaction ? item.category : item.name;
  const detail = transaction ? `${new Date(`${item.transaction_date}T12:00`).toLocaleDateString("pt-BR")}${item.description ? ` · ${item.description}` : ""}` : item.asset_class;
  const value = transaction ? Number(item.amount) : Number(item.current_value);
  return `<div class="record"><div><div class="record-title">${escapeHtml(title)}</div><small>${escapeHtml(detail)}</small></div><div><strong class="amount ${transaction ? item.type : ""}">${transaction && item.type === "expense" ? "−" : ""}${money.format(value)}</strong><button class="delete" data-kind="${kind}" data-id="${item.id}">Excluir</button></div></div>`;
}

$("#reference-month").addEventListener("change", updateDashboard);
$("#refresh-button").addEventListener("click", loadData);
function updatePaymentMethodVisibility() {
  $("#payment-method-field").hidden = $("#transaction-type").value !== "expense";
}
$("#transaction-type").addEventListener("change", updatePaymentMethodVisibility);
$("#transaction-form").addEventListener("submit", event => {
  event.preventDefault();
  const type = $("#transaction-type").value;
  const paymentMethod = type === "expense" ? $("#payment-method").value : "";
  transactions.push({ id: makeId(), type, amount: Number($("#transaction-amount").value), category: $("#transaction-category").value.trim(), payment_method: paymentMethod, transaction_date: $("#transaction-date").value, description: $("#transaction-description").value.trim() });
  if (paymentMethod === "pagbank" || paymentMethod === "mercado") delete cardBills[`${paymentMethod}:${cycleForDate($("#transaction-date").value).key}`];
  saveData(); event.target.reset(); $("#transaction-date").value = localIsoDate(); updatePaymentMethodVisibility(); updateDashboard();
});
$("#investment-form").addEventListener("submit", event => {
  event.preventDefault();
  investments.push({ id: makeId(), name: $("#investment-name").value.trim(), asset_class: $("#investment-class").value, current_value: Number($("#investment-value").value) });
  saveData(); event.target.reset(); updateDashboard();
});
document.addEventListener("click", event => {
  const billButton = event.target.closest(".bill-status");
  if (billButton && !billButton.disabled) {
    cardBills[`${billButton.dataset.card}:${billButton.dataset.cycle}`] = { paid: true, paid_at: localIsoDate() };
    saveData(); updateDashboard(); return;
  }
  const button = event.target.closest(".delete"); if (!button) return;
  if (button.dataset.kind === "transaction") transactions = transactions.filter(item => item.id !== button.dataset.id);
  else investments = investments.filter(item => item.id !== button.dataset.id);
  saveData(); updateDashboard();
});
document.addEventListener("submit", event => {
  const form = event.target.closest(".loan-deposit-form"); if (!form) return;
  event.preventDefault();
  const loan = loans.find(item => item.id === form.dataset.id);
  const amount = Number(new FormData(form).get("amount"));
  if (!loan || !amount || amount <= 0) return;
  const deposited = Math.min(amount, Math.max(0, loan.total - loan.paid));
  loan.paid = Number((loan.paid + deposited).toFixed(2));
  loan.deposits = [...(loan.deposits || []), { id: makeId(), amount: deposited, date: localIsoDate() }];
  saveData(); updateDashboard();
});
$("#export-button").addEventListener("click", () => {
  const file = new Blob([JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), transactions, investments, loans, cardBills }, null, 2)], { type: "application/json" });
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: `meu-fluxo-backup-${localIsoDate()}.json` });
  link.click(); URL.revokeObjectURL(link.href);
});
$("#import-input").addEventListener("change", async event => {
  const file = event.target.files?.[0]; if (!file) return;
  try {
    const backup = JSON.parse(await file.text());
    if (!Array.isArray(backup.transactions) || !Array.isArray(backup.investments)) throw new Error();
    transactions = backup.transactions; investments = backup.investments; loans = Array.isArray(backup.loans) ? backup.loans : defaultLoans(); cardBills = backup.cardBills && typeof backup.cardBills === "object" ? backup.cardBills : {}; saveData(); updateDashboard(); alert("Backup importado com sucesso.");
  } catch { alert("Não foi possível importar esse arquivo de backup."); }
  event.target.value = "";
});

const now = new Date();
$("#reference-month").value = currentClosingMonth(now);
$("#transaction-date").value = localIsoDate(now);
updatePaymentMethodVisibility();
loadData();
