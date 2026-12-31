import type { Bericht, BerichtZeile } from "../bericht.ts";
import type { Cents } from "../money.ts";
import { MONTHS } from "../period.ts";
import { beitraege, mitStand, name, type Pruefdaten, STAND, stelle, tag } from "./pruefdaten.ts";

/** Beitragsabrechnung zum Lesen: je Monat und Einzugsstelle die Personen und die Summe (§ 9 Abs. 1 Satz 2 BVV) */
export function beitragsabrechnungBericht(d: Pick<Pruefdaten, "jahr" | "arbeitgeber" | "abrechnungen">, heute: string): Bericht {
  const zeilen = mitStand(d.abrechnungen.filter((a) => a.jahr === d.jahr)).flatMap((z) => {
    const s = stelle(z.a);
    return s ? [{ ...z, stelle: s }] : [];
  });
  const gruppen = [...new Map(zeilen.map((z) => [`${String(z.a.monat).padStart(2, "0")}|${z.stelle.betriebsnummer}|${z.stelle.name}`, z] as const)).entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([, z]) => z);
  return {
    titel: `Beitragsabrechnung ${d.jahr}`,
    firma: d.arbeitgeber.name,
    kopf: [
      ["Betriebsnummer", d.arbeitgeber.betriebsnummer || "fehlt"],
      ["Stand", tag(heute)],
    ],
    tabellen: gruppen.map(({ a: { monat }, stelle: s }) => {
      const eigene = zeilen.filter((z) => z.a.monat === monat && z.stelle.betriebsnummer === s.betriebsnummer && z.stelle.name === s.name);
      const gueltig = eigene.filter((z) => !z.a.storniert).map(({ a }) => ({ a, b: beitraege(a) }));
      const summe = (f: (z: (typeof gueltig)[number]) => Cents) => gueltig.reduce((t, z) => t + f(z), 0);
      return {
        titel: `${MONTHS[monat - 1]} ${d.jahr}, ${s.name}${s.betriebsnummer ? ` (${s.betriebsnummer})` : ""}`,
        spalten: [
          { titel: "Person" },
          { titel: "Gruppen", breite: "6em" },
          { titel: "Tage", rechts: true, breite: "3em" },
          ...["Entgelt", "Pflichtig KV", "Pflichtig RV", "Arbeitnehmer", "Arbeitgeber", "Umlagen", "Gesamt"].map((titel) => ({
            titel,
            rechts: true,
            breite: "7em" as const,
          })),
        ],
        zeilen: [
          ...eigene.map(({ a, stand }): BerichtZeile => {
            const b = beitraege(a);
            return {
              zellen: [
                `${a.person.personalnummer} ${name(a)}${stand === STAND.erste ? "" : ` (${stand})`}`,
                a.person.beitragsgruppen,
                String(a.svTage),
                a.svBrutto,
                a.sv.bemessung.kvPv,
                a.sv.bemessung.rvAv,
                b.an,
                b.ag,
                b.umlagen,
                b.summe,
              ],
            };
          }),
          {
            art: "summe",
            zellen: [
              "Summe",
              "",
              "",
              summe(({ a }) => a.svBrutto),
              summe(({ a }) => a.sv.bemessung.kvPv),
              summe(({ a }) => a.sv.bemessung.rvAv),
              summe(({ b }) => b.an),
              summe(({ b }) => b.ag),
              summe(({ b }) => b.umlagen),
              summe(({ b }) => b.summe),
            ],
          },
        ],
        leer: "",
      };
    }),
    hinweise: [
      "Stornierte Abrechnungen stehen zur Kennzeichnung der Berichtigung dabei und zählen nicht zur Summe (§ 9 Abs. 1 Satz 3 BVV).",
      "Die Pauschsteuer im Minijob ist in der Spalte Gesamt enthalten.",
    ],
    quer: true,
  };
}
