import {
  type Cents,
  form01Betrag,
  type Form01Zeile,
  form01Zeile,
  imZeitraum,
  istSteuerkonto,
  type Kontenrahmen,
  resolveOwnAccount,
  type Zeitraum,
} from "@haben/core";
import { and, eq, inArray, ne, not, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "../../db/index.ts";
import { anlagenFuerBwa } from "../buchhaltung/index.ts";
import { loadOwnAccountParents } from "../eigene-konten/index.ts";
import { anlagenSalden, regelmaessigeAfa } from "./bwa-form01.ts";

/** Welcher Tag zählt: das Datum der Rechnung bzw. des Belegs oder der Tag der Leistung */
export type ErfolgNach = "beleg" | "leistung";

export interface BuchungsErfolg {
  tag: string;
  /** Rechnung, Beleg, Anlage oder die Buchung selbst; so findet eine Zahlung ihren Vorgang wieder */
  vorgang: string;
  ertrag: Cents;
  aufwand: Cents;
  /** Umsatzsteuer der Buchung, die zum Ertrag bzw. Aufwand gehört; bei § 13b hebt sie sich auf */
  steuerErtrag: Cents;
  steuerAufwand: Cents;
}

const ERTRAG: ReadonlySet<Form01Zeile> = new Set([
  "umsatzerloese",
  "bestandsveraenderungen",
  "eigenleistungen",
  "sonstigeErloese",
  "zinsertrag",
  "neutralErtrag",
  "kalkulatorisch",
]);

/**
 * Ertrag und Aufwand je Buchung im Journal, ob bezahlt oder nicht, am Tag des Belegs oder der Leistung (ohne ihn am Tag des Belegs, sonst der
 * Buchung). Eine Gegenbuchung zählt am Tag der aufgehobenen Buchung, wenn sie dort steht, sonst an ihrem eigenen. Abschreibungen
 * stehen monatlich aus dem Anlagenverzeichnis wie in der BWA; `jahre` sind die Wirtschaftsjahre des Zeitraums.
 */
export async function erfolgJeBuchung(zeitraum: Zeitraum, nach: ErfolgNach, jahre: readonly number[]): Promise<BuchungsErfolg[]> {
  const { journalEntries: e, journalLines: l, invoices: i, documents: d } = schema;
  const o = alias(e, "ursprung");
  const beleg = sql`coalesce(${i.issueDate}, ${d.documentDate}, ${e.date})`;
  const quelle = nach === "beleg" ? beleg : sql`coalesce(${i.serviceDate}, ${i.serviceTo}, ${i.serviceFrom}, ${d.serviceTo}, ${d.serviceFrom}, ${beleg})`;
  const tag = sql<string>`(case when ${e.reversesId} is null or ${o.date} = ${e.date} then ${quelle} else ${e.date} end)`;
  const zeilen = await db
    .select({
      buchung: e.id,
      tag: sql<string>`${tag}::text`,
      rechnung: i.id,
      beleg: d.id,
      kontenrahmen: e.kontenrahmen,
      konto: l.account,
      saldo: sql<string>`sum(${l.debit} - ${l.credit})`,
    })
    .from(l)
    .innerJoin(e, eq(l.entryId, e.id))
    .leftJoin(o, eq(o.id, e.reversesId))
    .leftJoin(i, and(eq(e.sourceType, "invoice"), eq(i.id, e.sourceId)))
    .leftJoin(d, and(inArray(e.sourceType, ["document", "freigabe"]), eq(d.id, e.sourceId)))
    .where(and(sql`${tag} between ${zeitraum.von} and ${zeitraum.bis}`, ne(e.sourceType, "eroeffnung"), not(regelmaessigeAfa())))
    .groupBy(e.id, tag, i.id, d.id, e.kontenrahmen, l.account);
  const eigene = { SKR03: await loadOwnAccountParents("SKR03", db), SKR04: await loadOwnAccountParents("SKR04", db) };

  type Sammlung = BuchungsErfolg & { steuer: Cents; mitErtrag: boolean; mitAufwand: boolean };
  const je = new Map<string, Sammlung>();
  const buche = (s: Sammlung, zeile: Form01Zeile, saldo: Cents) => {
    const betrag = form01Betrag(zeile, saldo);
    if (ERTRAG.has(zeile)) {
      s.ertrag += betrag;
      s.mitErtrag = true;
    } else {
      s.aufwand += betrag;
      s.mitAufwand = true;
    }
  };
  const neu = (datum: string, vorgang: string): Sammlung => ({
    tag: datum,
    vorgang,
    ertrag: 0,
    aufwand: 0,
    steuerErtrag: 0,
    steuerAufwand: 0,
    steuer: 0,
    mitErtrag: false,
    mitAufwand: false,
  });
  for (const z of zeilen) {
    const kontenrahmen = z.kontenrahmen as Kontenrahmen;
    const s = je.get(z.buchung) ?? neu(z.tag, z.rechnung ? `rechnung:${z.rechnung}` : z.beleg ? `beleg:${z.beleg}` : `buchung:${z.buchung}`);
    je.set(z.buchung, s);
    const zeile = form01Zeile(kontenrahmen, resolveOwnAccount(kontenrahmen, z.konto, eigene[kontenrahmen]));
    if (zeile) buche(s, zeile, Number(z.saldo));
    else if (istSteuerkonto(kontenrahmen, z.konto)) s.steuer += Number(z.saldo);
  }
  for (const [n, a] of (await anlagenSalden(await anlagenFuerBwa(jahre, db), db)).entries()) {
    const zeile = form01Zeile(a.kontenrahmen, a.account);
    if (!zeile || !imZeitraum(zeitraum, a.datum)) continue;
    const s = neu(a.datum, `anlage:${a.anlage.id}`);
    buche(s, zeile, a.saldo);
    je.set(`anlage:${n}`, s);
  }
  return [...je.values()].flatMap(({ steuer, mitErtrag, mitAufwand, ...s }) => {
    if (!mitErtrag && !mitAufwand) return [];
    // Mit beidem in einer Buchung gehört eine Steuer im Haben zum Ertrag, eine im Soll zum Aufwand
    const zuErtrag = mitErtrag && mitAufwand ? steuer < 0 : mitErtrag;
    return [{ ...s, steuerErtrag: zuErtrag ? -steuer : 0, steuerAufwand: zuErtrag ? 0 : steuer }];
  });
}
