export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function toMoney(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? round2(n) : null;
}

const ms = (d) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d, n) => new Date(ms(d) + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / 864e5);

export function today(tz = process.env.APP_TIMEZONE || "America/Chicago") {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function addBusinessDays(d, n) {
  let cur = d, left = n;
  while (left > 0) {
    cur = addDays(cur, 1);
    const wd = new Date(ms(cur)).getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return cur;
}

export function daysOpen(rfi, now = today()) {
  if (!rfi.Date_Sent) return null;
  return Math.max(0, daysBetween(rfi.Date_Sent, rfi.Date_Closed || now));
}

function workEntryCount(logs, date) {
  const day = logs.days[date];
  if (!day) return 0;
  let n = 0;
  for (const e of Object.values(logs.entries)) if (e.date === date && e.kind === "work_log") n++;
  return n;
}

export function computeDelay(rfi, logs, settings, now = today()) {
  const start = rfi.Delay_Start_Date;
  const overhead = toMoney(rfi.Daily_Overhead_Cost) ?? 0;
  const fix = toMoney(rfi.Direct_Fix_Cost) ?? 0;
  const out = { Delay_End_Date: rfi.Delay_End_Date || rfi.Date_Closed || null, Counted_Delay_Dates: [], Delay_Days: 0, Delay_Cost: 0, Total_Delay_Cost: round2(fix), calendar: [] };
  if (!start) return out;
  const end = rfi.Delay_End_Date || rfi.Date_Closed || now;
  if (end < start) return out;
  const calendarDays = settings?.delay_counting === "calendar";
  for (let d = start, i = 0; d <= end && i < 1000; d = addDays(d, 1), i++) {
    let why = "counted";
    if (rfi.Date_Closed && d >= rfi.Date_Closed) why = "answered";
    else if (logs.days[d]?.weather_delay) why = "weather";
    else if (!calendarDays && workEntryCount(logs, d) === 0) why = "no log";
    out.calendar.push({ date: d, why });
    if (why === "counted") out.Counted_Delay_Dates.push(d);
  }
  out.Delay_Days = out.Counted_Delay_Dates.length;
  out.Delay_Cost = round2(out.Delay_Days * overhead);
  out.Total_Delay_Cost = round2(out.Delay_Cost + fix);
  return out;
}

export function projectRollup(rfis) {
  const dates = new Set();
  let delayCost = 0, fixCost = 0, waiting = 0;
  for (const r of rfis) {
    if (r.Delay_Start_Confirmed) {
      for (const d of r.Counted_Delay_Dates ?? []) dates.add(d);
      delayCost += r.Delay_Cost ?? 0;
      fixCost += toMoney(r.Direct_Fix_Cost) ?? 0;
    }
    if (r.Triage?.Delay_Assessment && !r.Triage.Delay_Assessment.accepted && !r.Delay_Start_Confirmed && (r.Triage.Delay_Assessment.suggested_delay_start_date || r.Triage.Delay_Assessment.suggested_direct_fix_cost != null)) waiting++;
  }
  return { delay_days: dates.size, delay_cost: round2(delayCost), direct_fix_cost: round2(fixCost), total: round2(delayCost + fixCost), estimates_waiting: waiting };
}
