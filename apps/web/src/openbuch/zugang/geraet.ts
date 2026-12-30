/** Reihenfolge zählt: Edge und Opera nennen auch Chrome, Chrome nennt auch Safari */
const BROWSER = [
  [/Edg(?:e|A|iOS)?\//, "Edge"],
  [/OPR\//, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/(?:Firefox|FxiOS)\//, "Firefox"],
  [/(?:Chrome|CriOS)\//, "Chrome"],
  [/Version\/[\d.]+.*Safari\//, "Safari"],
] as const;
const SYSTEM = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
] as const;

const finde = (muster: readonly (readonly [RegExp, string])[], text: string) => muster.find(([regel]) => regel.test(text))?.[1];

/** Gerät einer Anmeldung in Worten, etwa „Firefox auf macOS“. Ohne Versionen: Sie machten jedes Update zu einem neuen Gerät */
export function geraetName(userAgent: string | null | undefined): string {
  if (!userAgent) return "";
  const browser = finde(BROWSER, userAgent);
  const system = finde(SYSTEM, userAgent);
  if (browser && system) return `${browser} auf ${system}`;
  return browser ?? system ?? "Unbekanntes Gerät";
}
