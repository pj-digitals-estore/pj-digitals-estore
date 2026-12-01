import test from "node:test";
import assert from "node:assert/strict";
import { hoursStatus, normalizeSchedule, applyHours, closedMessage, Schedule } from "../utils/hours.js";

const wk = (f: (d: number) => { open: string; close: string }[]) => Array.from({ length: 7 }, (_, d) => f(d));
const base = (over: Partial<Schedule> = {}): Schedule => ({ enabled: true, timezone: "Asia/Kolkata", weekly: wk((d) => (d === 0 ? [] : [{ open: "09:00", close: "21:00" }])), holidays: [], closures: [], ...over });
// 2026-11-30 is a Monday. IST = UTC+5:30.
const ist = (iso: string) => Date.parse(`${iso}+05:30`);

test("open and closed inside a normal day, with next opening", () => {
  const s = base();
  const a = hoursStatus({ schedule: s }, ist("2026-11-30T10:00:00"));
  assert.equal(a.open, true); assert.match(a.text, /closes 9 PM/);
  const b = hoursStatus({ schedule: s }, ist("2026-11-30T22:00:00"));
  assert.equal(b.open, false); assert.equal(b.reason, "outside"); assert.match(b.text, /opens tomorrow 9 AM/);
  const c = hoursStatus({ schedule: s }, ist("2026-11-30T07:30:00"));
  assert.match(c.text, /opens today 9 AM/);
});

test("closed day rolls to the next open day; boundaries are open-inclusive, close-exclusive", () => {
  const s = base();
  const sat = hoursStatus({ schedule: s }, ist("2026-12-05T22:00:00")); // Saturday night, Sunday closed
  assert.match(sat.text, /opens Mon 9 AM/);
  assert.equal(hoursStatus({ schedule: s }, ist("2026-11-30T09:00:00")).open, true);
  assert.equal(hoursStatus({ schedule: s }, ist("2026-11-30T21:00:00")).open, false);
});

test("several periods in a day", () => {
  const s = base({ weekly: wk(() => [{ open: "09:00", close: "13:00" }, { open: "16:00", close: "20:30" }]) });
  assert.equal(hoursStatus({ schedule: s }, ist("2026-11-30T14:00:00")).open, false);
  assert.match(hoursStatus({ schedule: s }, ist("2026-11-30T14:00:00")).text, /opens today 4 PM/);
  assert.equal(hoursStatus({ schedule: s }, ist("2026-11-30T17:00:00")).open, true);
  assert.match(hoursStatus({ schedule: s }, ist("2026-11-30T17:00:00")).text, /closes 8:30 PM/);
});

test("overnight periods belong to the day they start", () => {
  const s = base({ weekly: wk((d) => (d === 5 ? [{ open: "18:00", close: "02:00" }] : [])) }); // Fridays only
  assert.equal(hoursStatus({ schedule: s }, ist("2026-12-04T23:00:00")).open, true);  // Fri 11pm
  assert.equal(hoursStatus({ schedule: s }, ist("2026-12-05T01:00:00")).open, true);  // Sat 1am
  assert.equal(hoursStatus({ schedule: s }, ist("2026-12-05T02:00:00")).open, false); // Sat 2am
  assert.equal(hoursStatus({ schedule: s }, ist("2026-12-05T23:00:00")).open, false); // Sat 11pm
});

test("holidays close the day or replace its hours", () => {
  const s = base({ holidays: [{ date: "2026-12-01", reason: "Diwali" }, { date: "2026-12-02", periods: [{ open: "10:00", close: "14:00" }] }] });
  const d1 = hoursStatus({ schedule: s }, ist("2026-12-01T12:00:00"));
  assert.equal(d1.open, false); assert.equal(d1.reason, "holiday"); assert.match(d1.text, /Closed for Diwali, opens tomorrow 10 AM/);
  assert.equal(hoursStatus({ schedule: s }, ist("2026-12-02T15:00:00")).open, false);
  assert.equal(hoursStatus({ schedule: s }, ist("2026-12-02T11:00:00")).open, true);
});

test("temporary closures win over the schedule and name the reopening", () => {
  const s = base({ closures: [{ from: ist("2026-11-30T12:00:00") && new Date(ist("2026-11-30T12:00:00")).toISOString(), to: new Date(ist("2026-11-30T15:00:00")).toISOString(), reason: "Stock check" }] });
  const r = hoursStatus({ schedule: s }, ist("2026-11-30T13:00:00"));
  assert.equal(r.open, false); assert.equal(r.reason, "closure"); assert.match(r.text, /Stock check, opens today 3 PM/);
  assert.equal(hoursStatus({ schedule: s }, ist("2026-11-30T15:00:00")).open, true);
});

test("manual closure beats everything; schedule off means only the manual switch counts", () => {
  assert.equal(hoursStatus({ isOpen: false, schedule: base() }, ist("2026-11-30T10:00:00")).reason, "manual");
  assert.match(hoursStatus({ isOpen: false, closedReason: "Power cut", schedule: base() }, ist("2026-11-30T10:00:00")).text, /Power cut/);
  assert.equal(hoursStatus({ schedule: base({ enabled: false }) }, ist("2026-11-30T03:00:00")).open, true);
  assert.equal(hoursStatus({}, Date.now()).open, true); // shops without a schedule behave as before
});

test("timezone is the shop's, not the server's", () => {
  const s = base({ timezone: "America/New_York" });
  // 10:00 IST = 23:30 previous day in New York (EST, UTC-5): closed
  assert.equal(hoursStatus({ schedule: s }, ist("2026-11-30T10:00:00")).open, false);
  assert.equal(hoursStatus({ schedule: s }, Date.parse("2026-11-30T15:00:00Z")).open, true); // 10:00 EST
});

test("applyHours makes isOpen the live answer and keeps the manual switch", () => {
  const r = applyHours({ isOpen: true, schedule: base() }, ist("2026-11-30T23:00:00"));
  assert.equal(r.isOpen, false); assert.equal(r.manualOpen, true); assert.equal(r.hours.reason, "outside");
  assert.match(closedMessage("Anand", r.hours), /Anand is closed right now \(opens tomorrow 9 AM\)\. You can order when it opens\./);
});

test("validation accepts good input and rejects bad", () => {
  const ok = normalizeSchedule({ enabled: true, timezone: "Asia/Kolkata", weekly: wk(() => [{ open: "9:00", close: "21:00" }]), holidays: [{ date: "2026-12-25", reason: " Christmas " }], closures: [] });
  assert.ok(ok.schedule); assert.equal(ok.schedule!.weekly[1][0].open, "09:00"); assert.equal(ok.schedule!.holidays[0].reason, "Christmas");
  const bad = (o: any) => normalizeSchedule({ enabled: true, timezone: "Asia/Kolkata", weekly: wk(() => []), ...o }).error;
  assert.match(bad({ timezone: "Mars/Base", weekly: wk(() => [{ open: "09:00", close: "10:00" }]) })!, /timezone/);
  assert.match(bad({})!, /at least one day/);
  assert.match(bad({ weekly: wk(() => [{ open: "09:00", close: "09:00" }]) })!, /same/);
  assert.match(bad({ weekly: wk(() => [{ open: "9am", close: "10:00" }]) })!, /times like/);
  assert.match(bad({ weekly: wk(() => [{ open: "09:00", close: "13:00" }, { open: "12:00", close: "15:00" }]) })!, /overlap/);
  assert.match(bad({ weekly: wk((d) => (d === 1 ? [{ open: "20:00", close: "03:00" }] : d === 2 ? [{ open: "02:00", close: "05:00" }] : [])) })!, /overlap/);
  assert.match(bad({ weekly: wk(() => [{ open: "09:00", close: "10:00" }]), holidays: [{ date: "2026-02-31x" }] })!, /not valid/);
  assert.match(bad({ weekly: wk(() => [{ open: "09:00", close: "10:00" }]), closures: [{ from: "2026-12-02T10:00:00Z", to: "2026-12-02T09:00:00Z" }] })!, /after it starts/);
  assert.match(bad({ weekly: [[]] })!, /7 days/);
  // 24:00 close and a midnight-to-midnight pair of days is fine
  assert.ok(normalizeSchedule({ enabled: true, timezone: "Asia/Kolkata", weekly: wk(() => [{ open: "00:00", close: "24:00" }]) }).schedule);
});
