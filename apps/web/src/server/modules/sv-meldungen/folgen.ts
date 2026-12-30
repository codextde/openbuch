import { kalenderjahr, lstaZeitraumAm } from "@haben/core";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { lohnAuszahlungen, lstaOverview, turnusDesJahres, zahlbetrag } from "../lohn/index.ts";
import { ausfuellliste, erledigt } from "./seite.ts";

/** Was nach dem Festschreiben eines Monats ansteht, mit Termin, Betrag und Stand */
export interface Folge {
  id: string;
  text: string;
  bis: string;
  betrag: number | null;
  /** Null, wo OpenBuch den Stand nicht kennt */
  erledigt: boolean | null;
  link: string;
}

/** Auszahlung, Beiträge, Nachweise, Meldungen und Lohnsteuer-Anmeldung zu einem Monat mit festgeschriebenen Abrechnungen */
export async function monatsfolgen(jahr: number, monat: number, heute: string): Promise<Folge[]> {
  const p = schema.payslips;
  const abrechnungen = await db
    .select({ zahltag: p.zahltag })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.year, jahr), eq(p.month, monat), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  if (abrechnungen.length === 0) return [];
  const seite = `/sv-meldeportal?jahr=${jahr}&monat=${monat}`;
  const liste = await ausfuellliste(jahr, monat, heute);
  const auszahlungen = await lohnAuszahlungen(jahr, monat);
  const zahltage = [...new Set(abrechnungen.map((a) => a.zahltag))].sort();
  const loehne = zahltage.map((zahltag) => {
    const eigene = auszahlungen.filter((a) => a.zahltag === zahltag);
    // Was noch zu überweisen ist, nach einer Korrektur also nur der Unterschied; ist alles bezahlt oder in einer Datei, die Auszahlung
    const offen = eigene.reduce((s, a) => s + a.amount, 0);
    return {
      id: `lohn-${zahltag}`,
      text: "Löhne überweisen",
      bis: zahltag,
      betrag: offen || eigene.reduce((s, { stand }) => s + stand.soll - stand.gezahlt.abschlag, 0),
      // Ob eine Datei hochgeladen ist, weiß nur die Person
      erledigt: eigene.every((a) => zahlbetrag(a.stand) === null) ? true : null,
      link: "#zahlungen-heading",
    };
  });
  const beitraege = liste.beitragsnachweise
    .filter((b) => b.personen.length > 0)
    .flatMap((b) => {
      const kasse = b.einzugsstelle.name || b.einzugsstelle.betriebsnummer || "Krankenkasse";
      return [
        { id: b.gegenstand, text: `Beitragsnachweis ${kasse} abgeben`, bis: b.termine.nachweisBis, betrag: b.summe, erledigt: erledigt(b.stand), link: seite },
        { id: `${b.gegenstand}:zahlung`, text: `Beiträge an ${kasse} zahlen`, bis: b.termine.faelligkeit, betrag: b.summe, erledigt: null, link: "/bank" },
      ];
    });
  const meldungen = liste.meldungen
    .filter((m) => m.frist)
    .map((m) => ({ id: m.gegenstand, text: m.titel, bis: m.frist!, betrag: null, erledigt: erledigt(m.stand), link: seite }));
  const anmeldungen = new Map<string, Folge>();
  for (const zahltag of zahltage) {
    const { turnus } = await turnusDesJahres(kalenderjahr(zahltag));
    const o = await lstaOverview(lstaZeitraumAm(zahltag, turnus), heute);
    anmeldungen.set(o.key, {
      id: `lsta-${o.key}`,
      text: `Lohnsteuer ${o.label} anmelden und zahlen`,
      bis: o.frist,
      betrag: o.kennzahlen?.kz83 ?? null,
      erledigt: o.sent && !o.abweichend,
      link: `/lohn/anmeldung/${o.key}`,
    });
  }
  return [...loehne, ...beitraege, ...meldungen, ...anmeldungen.values()].sort((a, b) => a.bis.localeCompare(b.bis));
}
