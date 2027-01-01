import { afterEach, expect, it } from "vitest";
import { beendenMerken, captureLog, captureLogText, configureLog } from "./log.ts";

afterEach(() => {
  configureLog();
  beendenMerken(false);
});

/** Was srvx beim Schließen der Verbindung als Grund in das Signal der Anfrage legt */
function abbruch(): unknown {
  const anfrage = new AbortController();
  anfrage.abort();
  return anfrage.signal.reason;
}

it("meldet eine vom Browser abgebrochene Anfrage nicht als Fehler", () => {
  const { lines, restore } = captureLog("info");
  console.error(abbruch());
  console.error("Kontoabruf", abbruch());
  restore();
  expect(lines.map((z) => [z.level, z.msg])).toEqual([["error", "Kontoabruf"]]);
});

it("zeigt sie mit debug", () => {
  const { lines, restore } = captureLog("debug");
  console.error(abbruch());
  restore();
  expect(lines).toMatchObject([{ level: "debug", msg: "Anfrage abgebrochen", error: { name: "AbortError" } }]);
});

it("nennt Namen und Meldung auch, wenn der Stack sie nicht enthält", () => {
  const { lines, restore } = captureLogText("info");
  console.error("Abruf", new DOMException("Die Seite ist zu groß", "QuotaExceededError"));
  console.error("Abruf", new TypeError("kaputt"));
  restore();
  expect(lines[0]).toContain("QuotaExceededError: Die Seite ist zu groß");
  expect(lines[1]!.match(/TypeError: kaputt/g)).toHaveLength(1);
});

it("meldet Abfragen, die das Beenden abschneidet, nicht als Fehler; ohne Beenden schon", () => {
  const ende = () => new Error("Failed query: select 1", { cause: Object.assign(new Error("write CONNECTION_ENDED db:5432"), { code: "CONNECTION_ENDED" }) });
  const { lines, restore } = captureLog("info");
  console.error("Webhooks", ende());
  beendenMerken();
  console.error("Webhooks: Abgleich", ende());
  console.error("Kontoabruf", new Error("Bank antwortet nicht"));
  restore();
  expect(lines.map((z) => [z.level, z.msg])).toEqual([
    ["error", "Webhooks"],
    ["error", "Kontoabruf"],
  ]);
});
