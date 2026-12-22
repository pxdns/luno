/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * The person's calendars, for the island: read from the address that Google, Apple, Outlook and others
 * give for a calendar (iCalendar, RFC 5545), or from an .ics file. luno only reads them, and tells no
 * one else about them.
 */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  clearInterval: "resource://gre/modules/Timer.sys.mjs",
  setInterval: "resource://gre/modules/Timer.sys.mjs",
});

const CALENDARS = "luno.calendar.addresses";
const EVERY = 15 * 60_000;
const LARGEST = 20 * 1024 * 1024;
const DAYS = 14; // how far ahead to look
const DAY = 86_400_000;
export const CHANGED = "luno-calendar-changed";

// The names that Outlook gives to time zones, for the zones most people live in.
const WINDOWS_ZONES = {
  "UTC": "UTC", "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik", "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris", "Central Europe Standard Time": "Europe/Budapest", "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Chisinau", "FLE Standard Time": "Europe/Kiev", "GTB Standard Time": "Europe/Bucharest", "Turkey Standard Time": "Europe/Istanbul",
  "Russian Standard Time": "Europe/Moscow", "Israel Standard Time": "Asia/Jerusalem", "Egypt Standard Time": "Africa/Cairo", "South Africa Standard Time": "Africa/Johannesburg",
  "W. Central Africa Standard Time": "Africa/Lagos", "E. Africa Standard Time": "Africa/Nairobi", "Arab Standard Time": "Asia/Riyadh", "Arabian Standard Time": "Asia/Dubai",
  "Iran Standard Time": "Asia/Tehran", "Pakistan Standard Time": "Asia/Karachi", "India Standard Time": "Asia/Kolkata", "Bangladesh Standard Time": "Asia/Dhaka",
  "SE Asia Standard Time": "Asia/Bangkok", "China Standard Time": "Asia/Shanghai", "Singapore Standard Time": "Asia/Singapore", "Taipei Standard Time": "Asia/Taipei",
  "W. Australia Standard Time": "Australia/Perth", "Tokyo Standard Time": "Asia/Tokyo", "Korea Standard Time": "Asia/Seoul", "Cen. Australia Standard Time": "Australia/Adelaide",
  "E. Australia Standard Time": "Australia/Brisbane", "AUS Eastern Standard Time": "Australia/Sydney", "New Zealand Standard Time": "Pacific/Auckland",
  "Newfoundland Standard Time": "America/St_Johns", "Atlantic Standard Time": "America/Halifax", "Eastern Standard Time": "America/New_York", "US Eastern Standard Time": "America/Indianapolis",
  "Central Standard Time": "America/Chicago", "Canada Central Standard Time": "America/Regina", "Mountain Standard Time": "America/Denver", "US Mountain Standard Time": "America/Phoenix",
  "Pacific Standard Time": "America/Los_Angeles", "Alaskan Standard Time": "America/Anchorage", "Hawaiian Standard Time": "Pacific/Honolulu", "Central Standard Time (Mexico)": "America/Mexico_City",
  "SA Pacific Standard Time": "America/Bogota", "SA Eastern Standard Time": "America/Cayenne", "E. South America Standard Time": "America/Sao_Paulo", "Argentina Standard Time": "America/Buenos_Aires",
};

const plainText = value => value.replace(/\\([\\;,nN])/g, (_, c) => (/n/i.test(c) ? "\n" : c));

/** The events of a file, as lists of `{ name: [{ value, about }] }`. */
function read(text) {
  const events = [];
  const inside = [];
  for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const [, name, rest, value] = line.match(/^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^":;]*))*):(.*)$/) ?? [];
    if (!name) {
      continue;
    }
    if (name == "BEGIN") {
      inside.push(value);
      if (value == "VEVENT") {
        events.push({});
      }
    } else if (name == "END") {
      inside.pop();
    } else if (inside.at(-1) == "VEVENT") { // not an alarm within it
      const about = Object.fromEntries([...rest.matchAll(/;([\w-]+)=(?:"([^"]*)"|([^":;]*))/g)].map(m => [m[1], m[2] ?? m[3]]));
      (events.at(-1)[name] ??= []).push({ value, about });
    }
  }
  return events;
}

function zoneOf(name, here) {
  for (const zone of [WINDOWS_ZONES[name], name, name?.match(/[A-Z]\w+\/[\w+-]+(\/\w+)?$/)?.[0]]) {
    try {
      if (zone && new Intl.DateTimeFormat("en", { timeZone: zone })) {
        return zone;
      }
    } catch {} // not one that is known
  }
  return here;
}

/** A moment in a file: the time on the wall, where that wall is, and whether it is a whole day. */
function moment({ value, about }, here) {
  const [, y, mo, d, h, mi, s, utc] = value.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/) ?? [];
  if (!y) {
    return null;
  }
  const time = new Temporal.PlainDateTime(+y, +mo, +d, +(h ?? 0), +(mi ?? 0), Math.min(59, +(s ?? 0)));
  return { time, zone: utc ? "UTC" : zoneOf(about.TZID, here), day: h === undefined };
}

const at = (time, zone) => time.toZonedDateTime(zone).epochMilliseconds;
const DAY_NAMES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/** The days of one month that a rule names, in order. */
function daysOfMonth(first, rule, start) {
  const found = [];
  const days = rule.BYDAY?.split(",").map(d => d.match(/^([+-]?\d+)?(\w\w)$/));
  const numbers = rule.BYMONTHDAY?.split(",").map(Number);
  const count = first.daysInMonth;
  for (let day = 1; day <= count; day++) {
    const date = first.with({ day });
    const byDay = !days || days.some(d => d && DAY_NAMES[date.dayOfWeek - 1] == d[2] &&
      (!d[1] || (+d[1] > 0 ? Math.ceil(day / 7) == +d[1] : Math.ceil((count - day + 1) / 7) == -d[1])));
    const byNumber = !numbers || numbers.includes(day) || numbers.includes(day - count - 1);
    if (byDay && byNumber && (days || numbers || day == start.day)) {
      found.push(date);
    }
  }
  const pick = rule.BYSETPOS?.split(",").map(Number);
  return pick ? found.filter((_, i) => pick.includes(i + 1) || pick.includes(i - found.length)) : found;
}

/** Every time that a rule names, from the first one on. Endless for most rules. */
function* repeat(start, rule) {
  const every = Math.max(1, +(rule.INTERVAL ?? 1));
  const months = rule.BYMONTH?.split(",").map(Number);
  const later = t => Temporal.PlainDateTime.compare(t, start) >= 0;
  const days = rule.BYDAY?.split(",").map(d => DAY_NAMES.indexOf(d.slice(-2)));
  if (rule.FREQ == "WEEKLY") {
    const week = DAY_NAMES.indexOf(rule.WKST ?? "MO"), own = start.dayOfWeek - 1;
    const first = start.subtract({ days: (own - week + 7) % 7 });
    const wanted = (days ?? [own]).map(d => (d - week + 7) % 7).sort((a, b) => a - b);
    for (let n = 0; ; n += every) {
      yield* wanted.map(d => first.add({ weeks: n, days: d })).filter(t => later(t) && (!months || months.includes(t.month)));
    }
  } else if (rule.FREQ == "DAILY") {
    for (let n = 0; ; n += every) {
      const t = start.add({ days: n });
      if ((!days || days.includes(t.dayOfWeek - 1)) && (!months || months.includes(t.month))) {
        yield t;
      } else {
        yield null;
      }
    }
  } else if (rule.FREQ == "MONTHLY" || rule.FREQ == "YEARLY") {
    const first = start.with({ day: 1 });
    for (let n = 0; ; n += every) {
      const list = rule.FREQ == "MONTHLY" ? [first.add({ months: n })] : (months ?? [start.month]).map(month => first.add({ years: n }).with({ month }));
      const found = list.filter(m => rule.FREQ == "YEARLY" || !months || months.includes(m.month)).flatMap(m => daysOfMonth(m, rule, start)).filter(later);
      yield* found.length ? found : [null]; // the 31st is not in every month
    }
  } else {
    yield start;
  }
}

/** What happens between two moments: `[{ title, place, start, end, day }]`, in order. */
export function eventsOf(text, from, to, here = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const found = [];
  const events = read(text);
  const moved = new Set(); // single times of a repeated event that have an entry of their own
  for (const event of events) {
    const old = event["RECURRENCE-ID"] && moment(event["RECURRENCE-ID"][0], here);
    if (old) {
      moved.add(`${event.UID?.[0].value} ${at(old.time, old.zone)}`);
    }
  }
  for (const event of events) {
    const start = event.DTSTART && moment(event.DTSTART[0], here);
    if (!start || event.STATUS?.[0].value == "CANCELLED") {
      continue;
    }
    const begins = at(start.time, start.zone);
    const end = event.DTEND && moment(event.DTEND[0], here);
    let lasts = start.day ? DAY : 0;
    if (end) {
      lasts = at(end.time, end.zone) - begins;
    } else if (event.DURATION) {
      const [, w, d, h, m, s] = event.DURATION[0].value.match(/^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/) ?? [];
      lasts = ((+(w ?? 0) * 7 + +(d ?? 0)) * 24 * 3600 + +(h ?? 0) * 3600 + +(m ?? 0) * 60 + +(s ?? 0)) * 1000;
    }
    const add = time => {
      if (time < to && time + Math.max(lasts, 1) > from) {
        found.push({ title: plainText(event.SUMMARY?.[0].value ?? "").trim() || "Busy", place: plainText(event.LOCATION?.[0].value ?? ""), start: time, end: time + lasts, day: start.day });
      }
    };
    if (!event.RRULE || event["RECURRENCE-ID"]) {
      add(begins);
      continue;
    }
    const rule = Object.fromEntries(event.RRULE[0].value.split(";").map(part => part.split("=")));
    const until = rule.UNTIL && moment({ value: rule.UNTIL, about: {} }, start.zone);
    const last = until ? at(until.time, until.zone) + (until.day ? DAY - 1 : 0) : Infinity;
    const without = new Set((event.EXDATE ?? []).flatMap(({ value, about }) => value.split(",").map(v => {
      const m = moment({ value: v, about }, start.zone);
      return m && at(m.time, m.zone);
    })));
    let left = +(rule.COUNT ?? Infinity), steps = 0;
    for (const time of repeat(start.time, rule)) {
      if (++steps > 50_000) {
        break; // a rule that never comes to an end, nor to today
      }
      if (!time) {
        continue;
      }
      const now = at(time, start.zone);
      if (now > last || now >= to || left-- <= 0) {
        break;
      }
      if (!without.has(now) && !moved.has(`${event.UID?.[0].value} ${now}`)) {
        add(now);
      }
    }
  }
  return found.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

let timer = null;
let events = [];
let problem = "";
const texts = new Map(); // the last good answer of each calendar

async function load(address) {
  if (address.startsWith("file:")) {
    return IOUtils.readUTF8(Services.io.newURI(address).QueryInterface(Ci.nsIFileURL).file.path);
  }
  const answer = await fetch(address, { credentials: "omit", cache: "no-cache" });
  if (!answer.ok) {
    throw new Error(`The calendar's server answered ${answer.status}.`);
  }
  if (+answer.headers.get("content-length") > LARGEST) {
    throw new Error("That calendar is too large.");
  }
  return answer.text();
}

function check(text) {
  if (text.length > LARGEST || !/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) {
    throw new Error("There is no calendar at that address. Look for one that ends in .ics.");
  }
  return text;
}

export const LunoCalendar = {
  get addresses() {
    try {
      return JSON.parse(Services.prefs.getStringPref(CALENDARS, "[]"));
    } catch {
      return [];
    }
  },

  get problem() {
    return problem;
  },

  /** What is on now and in the next days. */
  get events() {
    const now = Date.now();
    return events.filter(e => e.end > now || (e.start == e.end && e.start > now - 60_000));
  },

  /** Runs at every start. */
  start() {
    if (!timer && this.addresses.length) {
      timer = lazy.setInterval(() => this.refresh(), EVERY);
      this.refresh();
    }
  },

  async refresh() {
    problem = "";
    await Promise.all(this.addresses.map(async address => {
      try {
        texts.set(address, check(await load(address)));
      } catch (e) {
        problem = e instanceof TypeError ? "A calendar could not be reached. luno will try again." : e.message;
      }
    }));
    const now = Date.now();
    events = this.addresses.flatMap(address => eventsOf(texts.get(address) ?? "", now - DAY, now + DAYS * DAY)).sort((a, b) => a.start - b.start);
    Services.obs.notifyObservers(null, CHANGED);
  },

  /** Looks at the calendar first, so that a wrong address is told at once. */
  async add(text) {
    const address = text.trim().replace(/^webcals?:/i, "https:");
    if (!/^(https:|file:)\/\//i.test(address) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(address)) {
      throw new Error("Paste the calendar's https address.");
    }
    texts.set(address, check(await load(address).catch(e => {
      throw e instanceof TypeError ? new Error("That address could not be reached.") : e;
    })));
    this.set([...new Set([...this.addresses, address])]);
    this.start();
    await this.refresh();
  },

  remove(address) {
    texts.delete(address);
    this.set(this.addresses.filter(a => a != address));
    if (!this.addresses.length) {
      lazy.clearInterval(timer);
      timer = null;
    }
    this.refresh();
  },

  set(addresses) {
    Services.prefs.setStringPref(CALENDARS, JSON.stringify(addresses));
  },
};
