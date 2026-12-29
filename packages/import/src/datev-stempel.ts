const germanTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** „Erzeugt am“ laut DATEV: JJJJMMTTHHMMSSFFF, in deutscher Zeit */
export function stamp(date: Date): string {
  return `${germanTime.format(date).replace(/\D/g, "")}${String(date.getMilliseconds()).padStart(3, "0")}`;
}
