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

async function findHistoricalArticles() {
  const articles = new Map();

  for (let page = 1; page <= 7; page++) {
    const pageUrl = new URL(GOV_NEWS);
    pageUrl.searchParams.set("page", String(page));
    pageUrl.searchParams.set("size", "10");

    const response = await fetch(pageUrl.href, {
      headers: {
        "User-Agent": "CenyPaliwaBot/1.0",
        "Accept": "text/html"
      }
    });

    if (!response.ok) {
      throw new Error(`gov.pl – strona ${page}, HTTP ${response.status}`);
    }

    const html = await response.text();
    const anchorRegex =
      /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

    let match;

    while ((match = anchorRegex.exec(html)) !== null) {
      const href = match[1];
      const title = cleanText(match[2]);

      if (
        /maksymalna-cena-detaliczna-paliw/i.test(href) ||
        /Maksymalna cena detaliczna paliw obowiązująca/i.test(title)
      ) {
        const url = new URL(href, GOV_NEWS).href;
        articles.set(url, { url, title });
      }
    }
  }

  return [...articles.values()];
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

async function syncUsdData(env) {
  const response = await fetch(
    "https://api.nbp.pl/api/exchangerates/rates/A/USD/last/1/?format=json",
    {
      headers: { "Accept": "application/json" }
    }
  );

  if (!response.ok) {
    throw new Error(`NBP zwrócił HTTP ${response.status}`);
  }

  const data = await response.json();
  const rate = data.rates?.[0];

  if (!rate) {
    throw new Error("NBP nie zwrócił notowania USD.");
  }

  const now = new Date().toISOString();

  await env.DB.prepare(`
    INSERT INTO market_usd
      (observation_date, rate_pln, source, fetched_at)
    VALUES (?, ?, 'NBP', ?)
    ON CONFLICT(observation_date) DO UPDATE SET
      rate_pln = excluded.rate_pln,
      fetched_at = excluded.fetched_at
  `).bind(
    rate.effectiveDate,
    rate.mid,
    now
  ).run();

  return {
    date: rate.effectiveDate,
    rate: rate.mid
  };
}




async function syncOilData(env) {
  const url =
    "https://agtransport.usda.gov/api/v3/views/b3w8-gxpm/export.csv?accessType=DOWNLOAD";

  const response = await fetch(url, {
    headers: {
      "Accept": "text/csv",
      "User-Agent": "CenyPaliwa.pl/1.0"
    }
  });

  if (!response.ok) {
    throw new Error(`USDA zwróciło HTTP ${response.status}`);
  }

  const csv = await response.text();

  if (!csv || csv.length < 30) {
    throw new Error("USDA zwróciło pusty plik CSV.");
  }

  const lines = csv.trim().split(/\r?\n/);

const observations = [];

const cutoff = new Date();
cutoff.setDate(cutoff.getDate() - 90);

const cutoffDate = cutoff.toISOString().slice(0, 10);

for (const line of lines) {
  const match = line.match(
    /^\s*"?(\d{2})\/(\d{2})\/(\d{4})"?\s*,\s*"?\$?([\d.]+)"?\s*$/
  );

  if (!match) continue;

  const [, month, day, year, rawPrice] = match;

  const date = `${year}-${month}-${day}`;
  const price = Number(rawPrice);

  if (
    date < cutoffDate ||
    !Number.isFinite(price) ||
    price <= 0
  ) continue;

  observations.push({ date, price });
}

if (!observations.length) {
  throw new Error("USDA nie zwróciło poprawnych notowań Brent z ostatnich 90 dni.");
}

observations.sort((a, b) => a.date.localeCompare(b.date));

const now = new Date().toISOString();

const statements = observations.map(item =>
  env.DB.prepare(`
    INSERT INTO market_oil
      (observation_date, price_usd, source, fetched_at)
    VALUES (?, ?, 'USDA', ?)
    ON CONFLICT(observation_date) DO UPDATE SET
      price_usd = excluded.price_usd,
      source = excluded.source,
      fetched_at = excluded.fetched_at
    WHERE market_oil.price_usd <> excluded.price_usd
  `).bind(item.date, item.price, now)
);

const results = await env.DB.batch(statements);

const imported = results.reduce(
  (sum, result) => sum + (result.meta?.changes || 0),
  0
);

const latest = observations[observations.length - 1];

return {
  source: "USDA",
  imported,
  totalAvailable: observations.length,
  latestDate: latest.date,
  latestPrice: latest.price
};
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

if (url.pathname === "/api/market/sync" && request.method === "POST") {
  const token = request.headers.get("Authorization") || "";

  if (!env.ADMIN_TOKEN || token !== `Bearer ${env.ADMIN_TOKEN}`) {
    return json({ error: "Brak autoryzacji." }, 401, origin);
  }

  const results = {};

  try {
    results.usd = await syncUsdData(env);
  } catch (error) {
    results.usd = { error: error.message };
  }

  try {
    results.oil = await syncOilData(env);
  } catch (error) {
    results.oil = { error: error.message };
  }

  return json({ success: true, results }, 200, origin);
}

if (url.pathname === "/api/market/usd/import" && request.method === "POST") {
  const token = request.headers.get("Authorization") || "";
  if (!env.ADMIN_TOKEN || token !== `Bearer ${env.ADMIN_TOKEN}`) {
    return json({ error: "Brak autoryzacji." }, 401, origin);
  }

  try {
    const start = "2026-11-01";
    const end = "2026-12-27";

    const response = await fetch(
      `https://api.nbp.pl/api/exchangerates/rates/A/USD/${start}/${end}/?format=json`
    );

    if (!response.ok) {
      throw new Error(`NBP zwrócił HTTP ${response.status}`);
    }

    const data = await response.json();
    const now = new Date().toISOString();

    for (const rate of data.rates) {
      await env.DB.prepare(`
        INSERT INTO market_usd (observation_date, rate_pln, source, fetched_at)
        VALUES (?, ?, 'NBP', ?)
        ON CONFLICT(observation_date) DO UPDATE SET
          rate_pln = excluded.rate_pln,
          fetched_at = excluded.fetched_at
      `).bind(rate.effectiveDate, rate.mid, now).run();
    }

    return json({
      success: true,
      imported: data.rates.length,
      from: start,
      to: end
    }, 200, origin);

  } catch (error) {
    return json({ error: error.message }, 502, origin);
  }
}


if (url.pathname === "/api/market/oil/import" && request.method === "POST") {
  const token = request.headers.get("Authorization") || "";

  if (!env.ADMIN_TOKEN || token !== `Bearer ${env.ADMIN_TOKEN}`) {
    return json({ error: "Brak autoryzacji." }, 401, origin);
  }

  try {
    const csv = await request.text();

    if (!csv.includes("Date") || !csv.includes("Brent")) {
      throw new Error("Nieprawidłowy plik CSV.");
    }

    const start = "2026-11-01";
    const end = "2026-12-27";
    const now = new Date().toISOString();

    let imported = 0;
    let skipped = 0;

    for (const line of csv.split(/\r?\n/).slice(1)) {
      const match = line.match(
        /^"?(\d{1,2})\/(\d{1,2})\/(\d{4})"?\s*,\s*"?\$?([\d.]+)"?$/
      );

      if (!match) {
        skipped++;
        continue;
      }

      const [, month, day, year, rawPrice] = match;

      const date =
        `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;

      const price = Number(rawPrice);

      if (date < start || date > end || !Number.isFinite(price) || price <= 0) {
        skipped++;
        continue;
      }

      await env.DB.prepare(`
        INSERT INTO market_oil
          (observation_date, price_usd, source, fetched_at)
        VALUES (?, ?, 'FRED/EIA', ?)
        ON CONFLICT(observation_date) DO UPDATE SET
          price_usd = excluded.price_usd,
          source = excluded.source,
          fetched_at = excluded.fetched_at
      `).bind(date, price, now).run();

      imported++;
    }

    return json({
      success: true,
      imported,
      skipped,
      from: start,
      to: end,
      source: "FRED/EIA CSV"
    }, 200, origin);

  } catch (error) {
    return json({ error: error.message }, 502, origin);
  }
}


    
if (url.pathname === "/api/history/usd" && request.method === "GET") {
  try {
    const result = await env.DB.prepare(`
      SELECT observation_date, rate_pln, source
      FROM market_usd
      ORDER BY observation_date ASC
    `).all();

    return json({
      success: true,
      source: "NBP",
      count: result.results.length,
      data: result.results
    }, 200, origin);

  } catch (error) {
    return json({
      error: "Nie udało się pobrać historii USD/PLN.",
      detail: error.message
    }, 500, origin);
  }
}

if (url.pathname === "/api/history/oil" && request.method === "GET") {
  try {
    const result = await env.DB.prepare(`
      SELECT observation_date, price_usd, source
      FROM market_oil
      ORDER BY observation_date ASC
    `).all();

    return json({
      success: true,
      source: "FRED/EIA",
      count: result.results.length,
      data: result.results
    }, 200, origin);

  } catch (error) {
    return json({
      error: "Nie udało się pobrać historii Brent.",
      detail: error.message
    }, 500, origin);
  }
}
if (url.pathname === "/api/history/fuels" && request.method === "GET") {
  try {
    const result = await env.DB.prepare(`
      SELECT source_url, title, valid_from, valid_to,
             pb95, pb98, diesel
      FROM fuel_prices
      ORDER BY valid_from ASC
    `).all();

    const records = result.results;
    const daily = [];

    if (records.length > 0) {
      const start = new Date(records[0].valid_from + "T12:00:00Z");
      const end = new Date(records[records.length - 1].valid_to + "T12:00:00Z");

      for (
        let day = new Date(start);
        day <= end;
        day.setUTCDate(day.getUTCDate() + 1)
      ) {
        const date = day.toISOString().slice(0, 10);

        const record = records.find(
          item => item.valid_from <= date && item.valid_to >= date
        );

        if (record) {
          daily.push({
            date,
            pb95: record.pb95,
            pb98: record.pb98,
            on: record.diesel
          });
        }
      }
    }

    return json({
      success: true,
      source: "gov.pl",
      count: daily.length,
      data: daily
    }, 200, origin);

  } catch (error) {
    return json({
      error: "Nie udało się pobrać historii cen paliw.",
      detail: error.message
    }, 500, origin);
  }
}
if (url.pathname === "/admin/import-fuel-history" && request.method === "POST") {
  const token = request.headers.get("Authorization") || "";

  if (!env.ADMIN_TOKEN || token !== `Bearer ${env.ADMIN_TOKEN}`) {
    return json({ error: "Brak autoryzacji." }, 401, origin);
  }

  try {
    const articles = await findHistoricalArticles();

    const start = "2026-11-01";
    const end = "2026-12-27";
    const now = new Date().toISOString();

    let imported = 0;
    let skipped = 0;
    const errors = [];

    for (const article of articles) {
      try {
        const response = await fetch(article.url, {
          headers: {
            "User-Agent": "CenyPaliwaBot/1.0",
            "Accept": "text/html"
          }
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const html = await response.text();
        const text = cleanText(html);

        const titleMatch = html.match(
          /<h1\b[^>]*>([\s\S]*?)<\/h1>/i
        );

        const title = titleMatch
          ? cleanText(titleMatch[1])
          : article.title;

        const period = parseEffectivePeriod(title + " " + article.title);

        if (period.validTo < start || period.validFrom > end) {
          skipped++;
          continue;
        }

        const prices = parsePrices(text);

        await env.DB.prepare(`
          INSERT INTO fuel_prices
            (source_url, title, valid_from, valid_to,
             pb95, pb98, diesel, published_at, fetched_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(source_url) DO UPDATE SET
            title = excluded.title,
            valid_from = excluded.valid_from,
            valid_to = excluded.valid_to,
            pb95 = excluded.pb95,
            pb98 = excluded.pb98,
            diesel = excluded.diesel,
            fetched_at = excluded.fetched_at
        `).bind(
          article.url,
          title,
          period.validFrom,
          period.validTo,
          prices.pb95,
          prices.pb98,
          prices.on,
          now,
          now
        ).run();

        imported++;

      } catch (error) {
        errors.push({
          url: article.url,
          error: error.message
        });
      }
    }

    return json({
      success: true,
      found: articles.length,
      imported,
      skipped,
      errors,
      from: start,
      to: end
    }, 200, origin);

  } catch (error) {
    return json({
      error: "Import archiwum nie powiódł się.",
      detail: error.message
    }, 502, origin);
  }
}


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

  

async scheduled(controller, env, ctx) {
  ctx.waitUntil((async () => {
    // Synchronizacja gov.pl przy dotychczasowych harmonogramach
    if (controller.cron !== "0 18 * * *") {
      try {
        const result = await syncGovData(env);
        console.log("Gov.pl sync:", result.message, result.data?.sourceUrl);
      } catch (error) {
        console.error("Gov.pl sync failed:", error);
      }
    }

    // Synchronizacja USD i Brent raz dziennie
    if (controller.cron === "0 18 * * *") {
      try {
        const result = await syncUsdData(env);
        console.log("NBP USD sync:", result);
      } catch (error) {
        console.error("NBP USD sync failed:", error);
      }

      try {
        const result = await syncOilData(env);
        console.log("Brent sync:", result);
      } catch (error) {
        console.error("Brent sync failed:", error);
      }
    }
  })());
},

};
