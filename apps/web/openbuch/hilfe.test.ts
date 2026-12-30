import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { hilfeNav, seitenIm } from "../../../website/openbuch/nav.ts";
import { hilfeSeiten, seiteFuerHilfe } from "../../../website/openbuch/quelle.ts";
import { hilfeUmbenennen } from "../../../website/openbuch/umbenennen.ts";
import { HILFE_JE_BEREICH, HILFE_JE_SEITE, hilfeSeiteZu } from "../src/openbuch/hilfe/ziele.ts";
import { SEITEN } from "../src/openbuch/rechte/seiten.ts";
import { settingsAreas } from "../src/lib/settings-areas.ts";
import { dateienIn, DOCS, linkProblem, linksIn, originalNav, WURZEL } from "./hilfe-pruefung.ts";

const seiten = hilfeSeiten(DOCS).map(({ quelle, seite }) => ({ quelle, seite: seite.replace(/\.md$/, ""), text: readFileSync(join(DOCS, quelle), "utf8") }));
const istWeiterleitung = (text: string) => /^---[\s\S]*?^(?:weiterleitung|redirect):[\s\S]*?^---/m.test(text);

describe("Hilfe aus docs/ (website/openbuch)", () => {
  it("führt jede Seite im Menü; Entscheidungen unter adr/ und Weiterleitungen stehen nicht darin", () => {
    const menue = seitenIm(hilfeNav(originalNav()));
    const erwartet = seiten.filter(({ seite, text }) => !seite.startsWith("adr/") && !istWeiterleitung(text)).map(({ seite }) => seite);
    expect(
      erwartet.filter((seite) => !menue.includes(seite)),
      "fehlt im Menü: website/src/nav.ts, eigene Seiten in website/openbuch/nav.ts",
    ).toEqual([]);
    expect(
      menue.filter((seite) => !erwartet.includes(seite)),
      "steht im Menü, aber nicht in docs/",
    ).toEqual([]);
    expect(new Set(menue).size, "doppelt im Menü").toBe(menue.length);
  });

  it("hat in jeder Seite nur Links auf vorhandene Seiten und Abschnitte", () => {
    const probleme = dateienIn(DOCS, /\.md$/).flatMap((datei) =>
      linksIn(datei).flatMap((ziel) => {
        const problem = linkProblem(ziel);
        return problem ? [`${relative(WURZEL, datei)}: ${problem}`] : [];
      }),
    );
    expect(probleme).toEqual([]);
  });

  it("nennt das Programm OpenBuch und findet jede Stelle aus ersetzungen.ts", () => {
    const programm = /\bHaben (?:bucht|zeigt|rechnet|prüft|sendet|speichert|legt|fragt|schlägt)\b/;
    const falsch = seiten.filter(
      ({ quelle, text }) => programm.test(seiteFuerHilfe(quelle, text)) && !seiteFuerHilfe(quelle, text).includes("Seite aus dem Projekt Haben"),
    );
    expect(falsch.map(({ quelle }) => quelle)).toEqual([]);
  });
});

describe("Hilfe zu dieser Seite (src/openbuch/hilfe/ziele.ts)", () => {
  it("kennt jede Seite der App und jeden Bereich der Einstellungen", () => {
    expect(Object.keys(SEITEN).filter((seite) => !hilfeSeiteZu(seite))).toEqual([]);
    const bereiche = [...settingsAreas(false), ...settingsAreas(true)].map(({ id }) => id);
    expect(bereiche.filter((bereich) => !HILFE_JE_BEREICH[bereich])).toEqual([]);
  });

  it("führt nur auf vorhandene Seiten und Abschnitte", () => {
    const ziele = [...Object.values(HILFE_JE_SEITE), ...Object.values(HILFE_JE_BEREICH)];
    expect(ziele.flatMap((ziel) => linkProblem(ziel) ?? [])).toEqual([]);
  });
});

describe("Name in den Texten der Doku", () => {
  it.each([
    ["Haben bucht den Beleg.", "OpenBuch bucht den Beleg."],
    ["Habens Privatanteil", "OpenBuchs Privatanteil"],
    ["wartet zum Haben-Dienst", "wartet zum OpenBuch-Dienst"],
    ["Bei Soll bucht Haben alle Zeilen.", "Bei Soll bucht OpenBuch alle Zeilen."],
    ["- Haben die Rechnung nicht gesendet hat", "- OpenBuch die Rechnung nicht gesendet hat"],
  ])("%s → %s", (vorher, nachher) => expect(hilfeUmbenennen(vorher)).toBe(nachher));

  it.each([
    "| Konto SKR03 | Konto SKR04 | Soll | Haben |",
    "Summen der Spalten **Soll** und **Haben** und die Datensätze",
    "Je Zeile Konto, Soll, Haben und Steuerschlüssel",
    "ein Konto mit Haben-Saldo",
    "S für Soll und H für Haben, klein daneben",
    "Soll muss gleich Haben sein",
    "| `S`, `Soll` | `H`, `Haben` |",
    "Haben sie sich seit der Vorlage geändert, geht es nicht.",
    "- Haben alle diese Betriebe abgegeben, ist das Jahr erledigt.",
    "Die Datei heißt `Haben-<Jahr>-<Datum>.zip`.",
    "die Erweiterung **Haben für Mein ELSTER**",
    "[Haben](https://github.com/Speicherstadt/haben) unter dem Namen Haben Cloud",
  ])("bleibt: %s", (text) => expect(hilfeUmbenennen(text)).toBe(text));
});
