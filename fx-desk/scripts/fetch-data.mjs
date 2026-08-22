/**
 * ดึงราคาย้อนหลังของทุกคู่เงินที่ติดตาม แล้วเขียนลง data/market.json
 * รันโดย GitHub Actions ทุกชั่วโมง — คีย์อ่านจาก secret ไม่เคยอยู่ในโค้ด
 */
import { writeFile, mkdir } from "node:fs/promises";

const KEY      = process.env.TWELVE_DATA_KEY?.trim() || "";
const INTERVAL = process.env.INTERVAL?.trim() || "1h";
const PAIRS    = (process.env.PAIRS || "EUR/USD,GBP/USD,USD/JPY,AUD/USD,USD/CAD,XAU/USD")
                   .split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
const BARS     = 160; // พอสำหรับ EMA50 + ATR14 + กรอบ 50 แท่ง โดยไฟล์ไม่บวม

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fromTwelveData(symbol) {
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}`
            + `&interval=${INTERVAL}&outputsize=${BARS}&order=ASC&apikey=${encodeURIComponent(KEY)}`;
  const res = await fetch(url);
  const json = await res.json();
  if (json.status === "error" || !json.values) throw new Error(json.message || `HTTP ${res.status}`);
  return {
    source: "Twelve Data",
    candles: json.values.map(v => [v.datetime, +v.high, +v.low, +v.close]),
  };
}

async function fromECB(symbol) {
  const [base, quote] = symbol.split("/");
  if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(quote))
    throw new Error("แหล่งสำรอง ECB รองรับเฉพาะคู่เงินหลัก");
  const day = d => d.toISOString().slice(0, 10);
  const res = await fetch(
    `https://api.frankfurter.app/${day(new Date(Date.now() - 330 * 864e5))}..${day(new Date())}`
    + `?from=${base}&to=${quote}`
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const rows = Object.entries(json.rates || {}).sort((a, b) => a[0].localeCompare(b[0]));
  if (!rows.length) throw new Error("ไม่มีข้อมูล");
  return {
    source: "ECB รายวัน",
    approx: true,
    candles: rows.slice(-BARS).map(([d, o]) => [d, o[quote], o[quote], o[quote]]),
  };
}

const out = { updatedAt: new Date().toISOString(), interval: INTERVAL, pairs: {} };
let ok = 0;

for (const symbol of PAIRS) {
  try {
    out.pairs[symbol] = KEY ? await fromTwelveData(symbol) : await fromECB(symbol);
    ok++;
    console.log(`✓ ${symbol} — ${out.pairs[symbol].candles.length} แท่ง`);
  } catch (err) {
    out.pairs[symbol] = { error: err.message };
    console.log(`✕ ${symbol} — ${err.message}`);
  }
  await sleep(400); // แผนฟรีจำกัด 8 คำขอ/นาที
}

if (!KEY) {
  out.warning = "ไม่ได้ตั้ง secret TWELVE_DATA_KEY — ข้อมูลชุดนี้เป็นราคาปิดรายวันจาก ECB ไม่ใช่แท่ง H1";
  console.log("\n⚠ ไม่พบ TWELVE_DATA_KEY — ใช้แหล่งสำรอง ECB");
}

await mkdir("data", { recursive: true });
await writeFile("data/market.json", JSON.stringify(out));
console.log(`\nเขียน data/market.json แล้ว — สำเร็จ ${ok}/${PAIRS.length} คู่`);

if (ok === 0) process.exit(1); // ให้ workflow ขึ้นแดงถ้าพังทั้งหมด
