// src/services/keepa.js
// Keepa API ラッパー（Finder / Product / グラフURL）

import "dotenv/config";

const API = "https://api.keepa.com";
const KEY = process.env.KEEPA_API_KEY;
const DOMAIN = Number(process.env.KEEPA_DOMAIN || 5); // 5 = JP

if (!KEY) {
  throw new Error("KEEPA_API_KEY is required");
}

// Only aggregate this process's reported token consumption. Never log account
// balance, refill rate, API keys, response bodies, or requested item IDs.
const usage = { knownConsumedTokens: 0, measuredRequests: 0, unmeasuredRequests: 0 };

function recordUsage(data) {
  const consumed = data?.tokensConsumed;
  if (Number.isSafeInteger(consumed) && consumed >= 0) {
    usage.knownConsumedTokens += consumed;
    usage.measuredRequests += 1;
  } else {
    usage.unmeasuredRequests += 1;
  }
}

process.once("exit", () => {
  if (usage.measuredRequests + usage.unmeasuredRequests === 0) return;
  const digits = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  console.log("[Keepa token usage]", JSON.stringify({
    ...usage,
    consumedTokensInWords: String(usage.knownConsumedTokens).split("").map(d => digits[Number(d)]).join(" "),
    complete: usage.unmeasuredRequests === 0,
  }));
});

const toJson = async (res) => {
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let data;
    try { data = JSON.parse(body); } catch {}
    recordUsage(data);
    // Preserve the retry wrapper's refillIn signal without exposing raw account
    // metadata or error details (which can include credentials or balances).
    const refill = body.match(/"refillIn"\s*:\s*(\d+)/);
    const retryHint = refill ? ` - {"refillIn":${refill[1]}}` : "";
    throw new Error(`Keepa ${res.status} ${res.statusText}${retryHint}`);
  }
  let data;
  try {
    data = await res.json();
  } catch (error) {
    recordUsage(null);
    throw new Error("Keepa returned invalid JSON");
  }
  recordUsage(data);
  return data;
};

async function fetchWithUsage(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    // The request might have reached Keepa even if no response was received.
    recordUsage(null);
    throw new Error("Keepa network request failed");
  }
  return toJson(response);
}

/**
 * Finder: POST /query
 * payload は Keepa Finder の JSON をそのまま渡す想定
 */
export async function keepaQuery(payload) {
  const url = `${API}/query?key=${encodeURIComponent(KEY)}&domain=${DOMAIN}`;
  return fetchWithUsage(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

/**
 * Product: GET /product
 *  - asins: string[]
 *  - options.statsDays: statsDays（例：7, 30, 90）
 *  - options.buybox: true のときだけ buybox=1 を付与
 */
export async function keepaProduct(asins, options = {}) {
  if (!asins?.length) return { products: [] };

  const statsDays = options.statsDays ?? 7;

  const params = new URLSearchParams({
    key: KEY,
    domain: String(DOMAIN),
    asin: asins.join(","), // カンマ区切り ASIN
    stats: String(statsDays),
  });

  if (options.buybox) {
    params.set("buybox", "1");
  }

  const url = `${API}/product?${params.toString()}`;
  return fetchWithUsage(url);
}

/**
 * Keepaグラフ画像URL生成（Slack用）
 * - width / height は Keepa の仕様に合わせて 300〜1000px にクランプ
 * - domain は co.jp 固定
 */
export function buildKeepaGraphUrl({ asin, rangeDays, width, height }) {
  const url = new URL("https://graph.keepa.com/pricehistory.png");

  url.searchParams.set("asin", asin);
  url.searchParams.set("domain", "co.jp");

  const w = Math.max(300, Math.min(width, 1000));
  const h = Math.max(150, Math.min(height, 1000));
  url.searchParams.set("width", String(w));
  url.searchParams.set("height", String(h));

  url.searchParams.set("range", String(rangeDays)); // 日数
  url.searchParams.set("bb", "1"); // BuyBox
  url.searchParams.set("amazon", "1"); // Amazon
  url.searchParams.set("new", "1"); // 新品
  url.searchParams.set("used", "0"); // 中古非表示
  url.searchParams.set("salesrank", "1"); // ランキング線

  return url.toString();
}

/** Keepa商品ページURL */
export function keepaProductPageUrl(asin) {
  return `https://keepa.com/#!product/${DOMAIN}-${asin}`;
}
