import { SUPABASE_CONFIG } from "./supabase-config.js";

const CARD_API = "https://api.riftcodex.com/cards";
const PAGE_SIZE = 100;
const PHP_RATE = 60;
const CARD_STORE_KEY = "riftbound.cards.v1";
const COLLECTION_STORE_KEY = "riftbound.collection.v1";
const SETTINGS_STORE_KEY = "riftbound.settings.v1";
const SUPABASE_REST_URL = `${SUPABASE_CONFIG.url}/rest/v1`;
const HAS_SUPABASE = Boolean(SUPABASE_CONFIG.url && SUPABASE_CONFIG.publishableKey);
const FINISHES = [
  { id: "nonfoil", label: "Non-foil", summaryKey: "nonFoil" },
  { id: "foil", label: "Foil", summaryKey: "foil" },
];

const state = {
  cards: readJson(CARD_STORE_KEY, []),
  collection: readJson(COLLECTION_STORE_KEY, {}),
  settings: readJson(SETTINGS_STORE_KEY, { lastSync: null }),
  databaseStatus: HAS_SUPABASE ? "Connecting..." : "Local only",
  filters: {
    query: "",
    set: "",
    rarity: "",
    owned: "all",
  },
};

state.collection = migrateLegacyCollection(state.collection);

const els = {
  syncCardsButton: document.querySelector("#syncCardsButton"),
  exportCsvButton: document.querySelector("#exportCsvButton"),
  exportButton: document.querySelector("#exportButton"),
  importInput: document.querySelector("#importInput"),
  clearCollectionButton: document.querySelector("#clearCollectionButton"),
  searchInput: document.querySelector("#searchInput"),
  setFilter: document.querySelector("#setFilter"),
  rarityFilter: document.querySelector("#rarityFilter"),
  ownedFilter: document.querySelector("#ownedFilter"),
  cardsBody: document.querySelector("#cardsBody"),
  rowTemplate: document.querySelector("#cardRowTemplate"),
  emptyState: document.querySelector("#emptyState"),
  resultCount: document.querySelector("#resultCount"),
  totalCards: document.querySelector("#totalCards"),
  foilCount: document.querySelector("#foilCount"),
  nonFoilCount: document.querySelector("#nonFoilCount"),
  collectionValue: document.querySelector("#collectionValue"),
  cardsLoaded: document.querySelector("#cardsLoaded"),
  lastSync: document.querySelector("#lastSync"),
  databaseStatus: document.querySelector("#databaseStatus"),
};

els.syncCardsButton.addEventListener("click", syncCards);
els.exportCsvButton.addEventListener("click", exportCollectionCsv);
els.exportButton.addEventListener("click", exportCollection);
els.importInput.addEventListener("change", importCollection);
els.clearCollectionButton.addEventListener("click", clearCollection);
els.searchInput.addEventListener("input", (event) => updateFilter("query", event.target.value));
els.setFilter.addEventListener("change", (event) => updateFilter("set", event.target.value));
els.rarityFilter.addEventListener("change", (event) => updateFilter("rarity", event.target.value));
els.ownedFilter.addEventListener("change", (event) => updateFilter("owned", event.target.value));

render();
initialize();

async function initialize() {
  if (!HAS_SUPABASE) return;

  try {
    await loadFromSupabase();
    state.databaseStatus = "Online";
  } catch (error) {
    state.databaseStatus = "Setup needed";
    console.warn("Supabase load failed", error);
  }

  render();
}

async function syncCards() {
  setSyncing(true);

  try {
    const cards = [];
    let page = 1;
    let total = Infinity;

    while (cards.length < total) {
      const url = `${CARD_API}?page=${page}&size=${PAGE_SIZE}&sort=set_id&dir=1`;
      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(`Riftcodex returned ${response.status}`);
      }

      const payload = await response.json();
      const items = Array.isArray(payload.items) ? payload.items : [];
      total = Number(payload.total ?? cards.length + items.length);
      cards.push(...items.map(normalizeCard));

      if (!items.length || items.length < PAGE_SIZE) {
        break;
      }

      page += 1;
    }

    state.cards = dedupeCards(cards).sort(sortCards);
    state.settings.lastSync = new Date().toISOString();

    if (HAS_SUPABASE) {
      await saveCardsToSupabase(state.cards);
    }

    persist();
    render();
  } catch (error) {
    alert(`Card sync failed: ${error.message}`);
  } finally {
    setSyncing(false);
  }
}

async function loadFromSupabase() {
  const [cards, entries] = await Promise.all([
    supabaseSelectAll("cards", "select=*&order=set_id.asc,collector_number.asc"),
    supabaseSelectAll("collection_entries", "select=*"),
  ]);

  if (cards.length) {
    state.cards = cards.map(cardFromSupabase).sort(sortCards);
  }

  state.collection = Object.fromEntries(entries.map((entry) => [entry.entry_key, entryFromSupabase(entry)]));
  persist();
}

async function saveCardsToSupabase(cards) {
  await supabaseUpsert("cards", cards.map(cardToSupabase), "id");
  state.databaseStatus = "Online";
}

async function saveEntryToSupabase(entry) {
  if (!HAS_SUPABASE) return;
  await supabaseUpsert("collection_entries", [entryToSupabase(entry)], "entry_key");
  state.databaseStatus = "Online";
}

async function deleteEntriesFromSupabase() {
  if (!HAS_SUPABASE) return;
  const response = await fetch(`${SUPABASE_REST_URL}/collection_entries?user_id=is.null`, {
    method: "DELETE",
    headers: supabaseHeaders(),
  });
  if (!response.ok) throw new Error(await response.text());
}

async function supabaseSelectAll(table, query) {
  const rows = [];
  const chunkSize = 1000;

  while (true) {
    const from = rows.length;
    const response = await fetch(`${SUPABASE_REST_URL}/${table}?${query}`, {
      headers: {
        ...supabaseHeaders(),
        Range: `${from}-${from + chunkSize - 1}`,
      },
    });

    if (!response.ok) throw new Error(await response.text());

    const chunk = await response.json();
    rows.push(...chunk);

    if (chunk.length < chunkSize) {
      return rows;
    }
  }
}

async function supabaseUpsert(table, rows, onConflict) {
  const chunkSize = 300;

  for (let index = 0; index < rows.length; index += chunkSize) {
    const chunk = rows.slice(index, index + chunkSize);
    const response = await fetch(`${SUPABASE_REST_URL}/${table}?on_conflict=${onConflict}`, {
      method: "POST",
      headers: {
        ...supabaseHeaders(),
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify(chunk),
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }
  }
}

function supabaseHeaders() {
  return {
    apikey: SUPABASE_CONFIG.publishableKey,
    Authorization: `Bearer ${SUPABASE_CONFIG.publishableKey}`,
    "Content-Type": "application/json",
  };
}

function normalizeCard(card) {
  const domains = card.classification?.domain ?? [];
  const setId = card.set?.set_id ?? "";
  const setLabel = card.set?.label ?? setId;

  return {
    id: card.id,
    riftboundId: card.riftbound_id ?? "",
    tcgplayerId: card.tcgplayer_id ?? "",
    name: card.name ?? "Unknown card",
    color: domains.length ? domains.join(", ") : "Colorless",
    setId,
    setLabel,
    rarity: card.classification?.rarity ?? "Unknown",
    collectorNumber: card.collector_number ?? null,
    imageUrl: card.media?.image_url ?? "",
    type: card.classification?.type ?? "",
    updatedOn: card.metadata?.updated_on ?? "",
  };
}

function dedupeCards(cards) {
  return [...new Map(cards.map((card) => [card.id, card])).values()];
}

function sortCards(a, b) {
  return (
    a.setId.localeCompare(b.setId) ||
    Number(a.collectorNumber ?? 0) - Number(b.collectorNumber ?? 0) ||
    a.name.localeCompare(b.name)
  );
}

function updateFilter(key, value) {
  state.filters[key] = value;
  renderCards();
}

function render() {
  renderFilters();
  renderCards();
  renderSummary();
}

function renderFilters() {
  const selectedSet = els.setFilter.value;
  const selectedRarity = els.rarityFilter.value;
  replaceOptions(els.setFilter, "All sets", uniqueValues(state.cards.map((card) => card.setLabel)));
  replaceOptions(els.rarityFilter, "All rarities", uniqueValues(state.cards.map((card) => card.rarity)));
  els.setFilter.value = selectedSet;
  els.rarityFilter.value = selectedRarity;
}

function replaceOptions(select, firstLabel, values) {
  select.textContent = "";
  select.append(new Option(firstLabel, ""));
  values.forEach((value) => select.append(new Option(value, value)));
}

function uniqueValues(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function renderCards() {
  const variants = filteredVariants();
  const fragment = document.createDocumentFragment();

  els.cardsBody.textContent = "";
  variants.forEach(({ card, finish }) => fragment.append(buildCardRow(card, finish)));
  els.cardsBody.append(fragment);

  els.resultCount.textContent = `${variants.length.toLocaleString()} variant${variants.length === 1 ? "" : "s"}`;
  els.emptyState.classList.toggle("is-hidden", state.cards.length > 0);
  renderSummary();
}

function filteredVariants() {
  const query = state.filters.query.trim().toLowerCase();
  const variants = [];

  state.cards.forEach((card) => {
    const haystack = [card.name, card.color, card.setLabel, card.setId, card.rarity, card.riftboundId]
      .join(" ")
      .toLowerCase();

    if (query && !haystack.includes(query)) return;
    if (state.filters.set && card.setLabel !== state.filters.set) return;
    if (state.filters.rarity && card.rarity !== state.filters.rarity) return;

    FINISHES.forEach((finish) => {
      const ownedQty = Number(getEntry(card.id, finish.id).quantity || 0);
      if (state.filters.owned === "owned" && ownedQty === 0) return;
      if (state.filters.owned === "missing" && ownedQty > 0) return;
      variants.push({ card, finish });
    });
  });

  return variants;
}

function buildCardRow(card, finish) {
  const row = els.rowTemplate.content.firstElementChild.cloneNode(true);
  const entry = getEntry(card.id, finish.id);
  const image = row.querySelector("img");
  const title = row.querySelector(".card-cell strong");
  const subline = row.querySelector(".card-cell span");

  image.src = card.imageUrl;
  image.alt = `${card.name} card image`;
  title.textContent = card.name;
  subline.textContent = [card.riftboundId.toUpperCase(), card.type, card.tcgplayerId && `TCG ${card.tcgplayerId}`]
    .filter(Boolean)
    .join(" · ");

  row.querySelector('[data-field="color"]').textContent = card.color;
  row.querySelector('[data-field="set"]').textContent = card.setLabel;
  row.querySelector('[data-field="rarity"]').textContent = card.rarity;
  row.querySelector('[data-field="finish"]').textContent = finish.label;
  row.querySelector('[data-field="finish"]').dataset.finish = finish.id;
  row.querySelector('[data-field="phpPrice"]').textContent = formatPhp(Number(entry.tcgMedianUsd || 0) * PHP_RATE);

  bindInput(row, card.id, finish.id, "quantity", entry.quantity ?? 0);
  bindInput(row, card.id, finish.id, "language", entry.language ?? "English");
  bindInput(row, card.id, finish.id, "tcgMedianUsd", entry.tcgMedianUsd ?? "");
  bindInput(row, card.id, finish.id, "notes", entry.notes ?? "");

  return row;
}

function bindInput(row, cardId, finishId, field, value) {
  const input = row.querySelector(`[data-field="${field}"]`);
  input.value = value;
  input.addEventListener("change", () => {
    const nextValue = input.type === "number" ? normalizeNumber(input.value) : input.value.trim();
    updateEntry(cardId, finishId, field, nextValue);
    renderCards();
  });
}

function normalizeNumber(value) {
  if (value === "") return "";
  return Math.max(0, Number(value) || 0);
}

function getEntry(cardId, finishId) {
  return state.collection[variantKey(cardId, finishId)] ?? {};
}

function updateEntry(cardId, finishId, field, value) {
  const existing = getEntry(cardId, finishId);
  const next = {
    ...existing,
    cardId,
    finish: finishId,
    [field]: value,
    updatedAt: new Date().toISOString(),
  };

  state.collection[variantKey(cardId, finishId)] = next;
  localStorage.setItem(COLLECTION_STORE_KEY, JSON.stringify(state.collection));
  saveEntryToSupabase(next).catch((error) => {
    state.databaseStatus = "Local changes pending";
    renderSummary();
    console.warn("Supabase save failed", error);
  });
}

function renderSummary() {
  let foil = 0;
  let nonFoil = 0;
  let usdValue = 0;

  Object.values(state.collection).forEach((entry) => {
    const quantity = Number(entry.quantity || 0);
    const median = Number(entry.tcgMedianUsd || 0);
    if (entry.finish === "foil") {
      foil += quantity;
    } else {
      nonFoil += quantity;
    }
    usdValue += quantity * median;
  });

  els.totalCards.textContent = (foil + nonFoil).toLocaleString();
  els.foilCount.textContent = foil.toLocaleString();
  els.nonFoilCount.textContent = nonFoil.toLocaleString();
  els.collectionValue.textContent = `${formatUsd(usdValue)} / ${formatPhp(usdValue * PHP_RATE)}`;
  els.cardsLoaded.textContent = state.cards.length.toLocaleString();
  els.lastSync.textContent = state.settings.lastSync ? new Date(state.settings.lastSync).toLocaleString() : "Never";
  els.databaseStatus.textContent = state.databaseStatus;
}

function exportCollection() {
  const payload = {
    exportedAt: new Date().toISOString(),
    phpRate: PHP_RATE,
    collection: state.collection,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `riftbound-collection-${dateStamp()}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function exportCollectionCsv() {
  const rows = buildCsvRows();
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `riftbound-tracker-${dateStamp()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function buildCsvRows() {
  const rows = [
    [
      "Card Name",
      "Riftbound ID",
      "TCGPlayer ID",
      "Color",
      "Set",
      "Set ID",
      "Rarity",
      "Finish",
      "Quantity",
      "Language",
      "TCG Median USD",
      "TCG Median PHP",
      "Total Value USD",
      "Total Value PHP",
      "Notes",
    ],
  ];

  state.cards.forEach((card) => {
    FINISHES.forEach((finish) => {
      const entry = getEntry(card.id, finish.id);
      const quantity = Number(entry.quantity || 0);
      const medianUsd = Number(entry.tcgMedianUsd || 0);
      const medianPhp = medianUsd * PHP_RATE;

      rows.push([
        card.name,
        card.riftboundId,
        card.tcgplayerId,
        card.color,
        card.setLabel,
        card.setId,
        card.rarity,
        finish.label,
        quantity,
        entry.language || "English",
        formatCsvNumber(medianUsd),
        formatCsvNumber(medianPhp),
        formatCsvNumber(quantity * medianUsd),
        formatCsvNumber(quantity * medianPhp),
        entry.notes || "",
      ]);
    });
  });

  return rows;
}

function csvCell(value) {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function formatCsvNumber(value) {
  return Number(value || 0).toFixed(2);
}

function dateStamp() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

async function importCollection(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  try {
    const payload = JSON.parse(await file.text());
    const collection = payload.collection ?? payload;

    if (!collection || typeof collection !== "object" || Array.isArray(collection)) {
      throw new Error("The selected file does not look like a collection export.");
    }

    state.collection = normalizeImportedCollection(collection);
    localStorage.setItem(COLLECTION_STORE_KEY, JSON.stringify(state.collection));
    if (HAS_SUPABASE) {
      await supabaseUpsert("collection_entries", Object.values(state.collection).map(entryToSupabase), "entry_key");
    }
    renderCards();
  } catch (error) {
    alert(`Import failed: ${error.message}`);
  } finally {
    event.target.value = "";
  }
}

async function clearCollection() {
  if (!confirm("Clear all collection quantities, prices, languages, and notes?")) return;
  state.collection = {};
  localStorage.setItem(COLLECTION_STORE_KEY, JSON.stringify(state.collection));
  try {
    await deleteEntriesFromSupabase();
  } catch (error) {
    state.databaseStatus = "Clear pending online";
    console.warn("Supabase clear failed", error);
  }
  renderCards();
}

function variantKey(cardId, finishId) {
  return `${cardId}:${finishId}`;
}

function migrateLegacyCollection(collection) {
  const migrated = {};

  Object.entries(collection ?? {}).forEach(([key, entry]) => {
    if (key.includes(":") || entry.finish) {
      migrated[key] = entry;
      return;
    }

    if (Number(entry.nonFoilQty || 0) > 0 || entry.tcgMedianUsd || entry.language || entry.notes) {
      migrated[variantKey(key, "nonfoil")] = {
        cardId: key,
        finish: "nonfoil",
        quantity: Number(entry.nonFoilQty || 0),
        language: entry.language ?? "English",
        tcgMedianUsd: entry.tcgMedianUsd ?? "",
        notes: entry.notes ?? "",
        updatedAt: entry.updatedAt ?? new Date().toISOString(),
      };
    }

    if (Number(entry.foilQty || 0) > 0) {
      migrated[variantKey(key, "foil")] = {
        cardId: key,
        finish: "foil",
        quantity: Number(entry.foilQty || 0),
        language: entry.language ?? "English",
        tcgMedianUsd: "",
        notes: entry.notes ?? "",
        updatedAt: entry.updatedAt ?? new Date().toISOString(),
      };
    }
  });

  localStorage.setItem(COLLECTION_STORE_KEY, JSON.stringify(migrated));
  return migrated;
}

function normalizeImportedCollection(collection) {
  return migrateLegacyCollection(collection);
}

function cardToSupabase(card) {
  return {
    id: card.id,
    riftbound_id: card.riftboundId,
    tcgplayer_id: card.tcgplayerId,
    name: card.name,
    color: card.color,
    set_id: card.setId,
    set_label: card.setLabel,
    rarity: card.rarity,
    collector_number: card.collectorNumber,
    image_url: card.imageUrl,
    type: card.type,
    updated_on: card.updatedOn || null,
  };
}

function cardFromSupabase(card) {
  return {
    id: card.id,
    riftboundId: card.riftbound_id ?? "",
    tcgplayerId: card.tcgplayer_id ?? "",
    name: card.name ?? "Unknown card",
    color: card.color ?? "Colorless",
    setId: card.set_id ?? "",
    setLabel: card.set_label ?? card.set_id ?? "",
    rarity: card.rarity ?? "Unknown",
    collectorNumber: card.collector_number ?? null,
    imageUrl: card.image_url ?? "",
    type: card.type ?? "",
    updatedOn: card.updated_on ?? "",
  };
}

function entryToSupabase(entry) {
  return {
    entry_key: variantKey(entry.cardId, entry.finish),
    card_id: entry.cardId,
    user_id: null,
    finish: entry.finish,
    quantity: Number(entry.quantity || 0),
    language: entry.language || "English",
    tcg_median_usd: entry.tcgMedianUsd === "" ? null : Number(entry.tcgMedianUsd || 0),
    notes: entry.notes || null,
    updated_at: entry.updatedAt ?? new Date().toISOString(),
  };
}

function entryFromSupabase(entry) {
  return {
    cardId: entry.card_id,
    finish: entry.finish,
    quantity: entry.quantity ?? 0,
    language: entry.language ?? "English",
    tcgMedianUsd: entry.tcg_median_usd ?? "",
    notes: entry.notes ?? "",
    updatedAt: entry.updated_at ?? "",
  };
}

function persist() {
  localStorage.setItem(CARD_STORE_KEY, JSON.stringify(state.cards));
  localStorage.setItem(SETTINGS_STORE_KEY, JSON.stringify(state.settings));
}

function readJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function setSyncing(isSyncing) {
  els.syncCardsButton.disabled = isSyncing;
  els.syncCardsButton.textContent = isSyncing ? "Syncing..." : "Sync cards";
}

function formatUsd(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

function formatPhp(value) {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
  }).format(value);
}
