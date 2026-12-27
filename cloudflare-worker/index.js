const GOV_NEWS = "https://www.gov.pl/web/energia/wiadomosci";
const MONTHS = {
  stycznia: 1,
  lutego: 2,
  marca: 3,
  kwietnia: 4,
  maja: 5,
  czerwca: 6,
  lipca: 7,
  sierpnia: 8,
  wrzesnia: 9,
  września: 9,
  pazdziernika: 10,
  października: 10,
  listopada: 11,
  grudnia: 12
};
function cleanText(html) {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&ndash;|&#8211;/gi, "–")
    .replace(/&mdash;|&#8212;/gi, "—")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parseEffectivePeriod(title) {
  const normalized = title.toLowerCase().replace(/\u00a0/g, " ");
  // Typical title: "... w dniach 24-28 grudnia 2026 r."
  let match = normalized.match(/w dniach\s+(\d{1,2})\s*[-–—]\s*(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4})/i);
  if (match) {
    const month = MONTHS[match[3]];
    if (!month) throw new Error("Nie rozpoznano miesiąca w tytule: " + title);
    return {
      validFrom: isoDate(Number(match[4]), month, Number(match[1])),
      validTo: isoDate(Number(match[4]), month, Number(match[2]))
    };
  }

  // Typical title: "... obowiązująca 15 grudnia 2026 r."
  match = normalized.match(/obowiązująca\s+(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4})/i);
  if (match) {
    const month = MONTHS[match[2]];
    if (!month) throw new Error("Nie rozpoznano miesiąca w tytule: " + title);
    const date = isoDate(Number(match[3]), month, Number(match[1]));
    return { validFrom: date, validTo: date };
  }

  // Fallback for title with a single date but without the word "obowiązująca".
  match = normalized.match(/(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4})\s*r?\.?/i);
  if (match) {
    const month = MONTHS[match[2]];
    if (month) {
      const date = isoDate(Number(match[3]), month, Number(match[1]));
      return { validFrom: date, validTo: date };
    }
  }
  throw new Error("Nie udało się odczytać okresu obowiązywania z tytułu: " + title);
}

function isoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parsePrices(text) {
  const patterns = {
    pb95: /benzyna\s*95\s*[-–—]\s*(\d{1,2}[,.]\d{2})\s*(?:zł|pln)/i,
    pb98: /benzyna\s*98\s*[-–—]\s*(\d{1,2}[,.]\d{2})\s*(?:zł|pln)/i,
    on: /olej\s+napędowy\s*[-–—]\s*(\d{1,2}[,.]\d{2})\s*(?:zł|pln)?/i
  };
  const result = {};
  for (const [key, pattern] of Object.entries(patterns)) {
    const match = text.match(pattern);
    if (!match) throw new Error(`Nie znaleziono ceny ${key} w komunikacie gov.pl`);
    result[key] = Number(match[1].replace(",", "."));
    if (!Number.isFinite(result[key]) || result[key] <= 0) throw new Error(`Nieprawidłowa cena ${key}`);
  }
  return result;
}

async function findLatestArticle() {
  const response = await fetch(GOV_NEWS, {
    headers: { "User-Agent": "CenyPaliwaBot/1.0 (+publiczne dane; kontakt: admin@cenypaliwa.pl)", "Accept": "text/html" }
  });
  if (!response.ok) throw new Error(`gov.pl – lista wiadomości zwróciła HTTP ${response.status}`);
  const html = await response.text();
  const links = [];
  const anchorRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRegex.exec(html)) !== null) {
    const href = match[1];
    const title = cleanText(match[2]);
    if (/maksymalna-cena-detaliczna-paliw/i.test(href) ||
        /Maksymalna cena detaliczna paliw obowiązująca/i.test(title)) {
      const url = new URL(href, GOV_NEWS).href;
      if (!links.some((item) => item.url === url)) links.push({ url, title });
    }
  }
  if (!links.length) throw new Error("Nie znaleziono komunikatu o maksymalnych cenach paliw na liście gov.pl");
  // Gov.pl lists newest items first; inspect the first matching article.
  return links[0];
}

async function readLatestCommunication() {
  const article = await findLatestArticle();
  const response = await fetch(article.url, {
    headers: { "User-Agent": "CenyPaliwaBot/1.0", "Accept": "text/html" }
  });
  if (!response.ok) throw new Error(`Komunikat gov.pl zwrócił HTTP ${response.status}`);
  const html = await response.text();
  const text = cleanText(html);
  const titleMatch = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const title = titleMatch ? cleanText(titleMatch[1]) : article.title;
  const period = parseEffectivePeriod(title + " " + article.title);
  const prices = parsePrices(text);
  return {
    sourceUrl: article.url,
    title,
    ...period,
    ...prices,
    publishedAt: new Date().toISOString()
  };
}

function warsawDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(iso, days) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

async function priceForDate(db, date) {
  return db.prepare(`
    SELECT source_url, title, valid_from, valid_to, pb95, pb98, diesel, published_at, fetched_at
    FROM fuel_prices
    WHERE valid_from <= ? AND valid_to >= ?
    ORDER BY valid_from DESC, fetched_at DESC
    LIMIT 1
  `).bind(date, date).first();
}

async function getPublicPrices(db) {
  const todayDate = warsawDate();
  const tomorrowDate = addDays(todayDate, 1);
  const [todayRow, tomorrowRow, latest] = await Promise.all([
    priceForDate(db, todayDate),
    priceForDate(db, tomorrowDate),
    db.prepare("SELECT source_url, valid_from, valid_to, fetched_at FROM fuel_prices ORDER BY fetched_at DESC LIMIT 1").first()
  ]);
  const mapRow = (row) => row ? ({
  effectiveFrom: row.valid_from,
  effectiveTo: row.valid_to,
  sourceUrl: row.source_url,
  pb95: { price: row.pb95 },
  pb98: { price: row.pb98 },
  on: { price: row.diesel }
}) : null;

return {
  today: mapRow(todayRow),
  tomorrow: mapRow(tomorrowRow),
  updatedAt: latest?.fetched_at ?? null,
  sourceUrl:
    tomorrowRow?.source_url ||
    todayRow?.source_url ||
    latest?.source_url ||
    GOV_NEWS
};
}


async function syncGovData(env) {
  const data = await readLatestCommunication();
  const now = new Date().toISOString();

  await env.DB.prepare(`
    INSERT INTO fuel_prices
      (source_url, title, valid_from, valid_to, pb95, pb98, diesel, published_at, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_url) DO UPDATE SET
      title = excluded.title,
      valid_from = excluded.valid_from,
      valid_to = excluded.valid_to,
      pb95 = excluded.pb95,
      pb98 = excluded.pb98,
      diesel = excluded.diesel,
      published_at = excluded.published_at,
      fetched_at = excluded.fetched_at
  `).bind(
    data.sourceUrl, data.title, data.validFrom, data.validTo,
    data.pb95, data.pb98, data.on, data.publishedAt, now
  ).run();

  return {
    inserted: false,
    updated: true,
    message: "Komunikat zapisany lub zaktualizowany.",
    data
  };
}


function json(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization"
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = env.ALLOWED_ORIGIN || "*";
    if (request.method === "OPTIONS") return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Max-Age": "86400"
      }
    });

    if (url.pathname === "/api/prices" && request.method === "GET") {
      try {
        return json(await getPublicPrices(env.DB), 200, origin);
      } catch (error) {
        return json({ error: "Nie udało się odczytać cen.", detail: error.message }, 500, origin);
      }
    }

    if (url.pathname === "/admin/sync" && request.method === "POST") {
      const token = request.headers.get("Authorization") || "";
      if (!env.ADMIN_TOKEN || token !== `Bearer ${env.ADMIN_TOKEN}`) {
        return json({ error: "Brak autoryzacji." }, 401, origin);
      }
      try {
        const result = await syncGovData(env);
        return json(result, 200, origin);
      } catch (error) {
        console.error("Sync error:", error);
        return json({ error: "Synchronizacja nie powiodła się.", detail: error.message }, 502, origin);
      }
    }

    if (url.pathname === "/health") return json({ ok: true, service: "ceny-paliwa-api" }, 200, origin);
    return new Response("Not found", { status: 404 });
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const result = await syncGovData(env);
        console.log("Gov.pl sync:", result.message, result.data?.sourceUrl);
      } catch (error) {
        console.error("Gov.pl sync failed:", error);
      }
    })());
  }
};
