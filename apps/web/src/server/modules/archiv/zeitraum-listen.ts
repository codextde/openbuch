import { type Cents, imZeitraum, toCsv, type Zeitraum } from "@haben/core";
import { eq, inArray } from "drizzle-orm";
import { belegZustand } from "../../../lib/belegliste.ts";
import { istGeld } from "../../../lib/offene-posten-auswahl.ts";
import { db, schema } from "../../db/index.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";
import { belegZahlungen, type PostenZahlung, zahlungenDerLetztenRechnung } from "../auswertungen/index.ts";
import { belegtreffer } from "../belege/index.ts";
import { rechnungstreffer } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { belegeAlsEintraege } from "./belege-zip.ts";
import type { ArchiveFile } from "./export-zip.ts";
import { listenDateien } from "./listen-zip.ts";
import { rechnungAlsEintrag } from "./rechnungen-zip.ts";

/*
 * Rechnungen und Belege eines Zeitraums als Liste oder mit ihren Dateien (SB-117, SB-118), ohne die Grenze der gefilterten Liste.
 * Gezählt wird nach dem Belegdatum oder nach dem Tag, an dem Geld kam oder ging; eine Teilzahlung genügt.
 */

export type ListenBasis = "beleg" | "zahlung";

interface Geld {
  bezahlt: Cents;
  imZeitraum: Cents;
  letzte: string;
}

function geld(z: Zeitraum, zahlungen: readonly PostenZahlung[] = []): Geld {
  const eigene = zahlungen.filter(istGeld);
  const summe = (liste: readonly PostenZahlung[]) => liste.reduce((s, p) => s + p.betrag, 0);
  return { bezahlt: summe(eigene), imZeitraum: summe(eigene.filter((p) => imZeitraum(z, p.datum))), letzte: eigene.at(-1)?.datum ?? "" };
}

const zahltage = (z: Zeitraum, zahlungen: readonly PostenZahlung[] = []) => zahlungen.some((p) => istGeld(p) && imZeitraum(z, p.datum));

async function rechnungen(z: Zeitraum, nach: ListenBasis, heute: string) {
  const alle = await rechnungstreffer(nach === "beleg" ? z : {}, heute, true);
  const zahlungen = await zahlungenDerLetztenRechnung(alle.map((r) => r.id));
  return { liste: nach === "beleg" ? alle : alle.filter((r) => zahltage(z, zahlungen.get(r.id))), zahlungen };
}

const BEZAHLT_MIT: Partial<Record<PostenZahlung["art"] | "kasse", string>> = { bank: "Bank", bar: "Kasse", kasse: "Kasse", privat: "Privat" };

/** Ein Beleg mit Zahlungsweg Bank kann später bar oder privat bezahlt sein (openbuch_belegzahlungen) */
const bezahltMit = (payment: "bank" | "kasse" | "privat", zahlungen: readonly PostenZahlung[] = []) =>
  (payment === "bank" && [...new Set(zahlungen.flatMap((z) => BEZAHLT_MIT[z.art] ?? []))].join(", ")) || BEZAHLT_MIT[payment]!;

/** Ein bar oder privat bezahlter Beleg ist mit dem Tag seiner Zahlung erledigt, sonst mit dem Belegdatum (documents.paid_at) */
async function belege(z: Zeitraum, nach: ListenBasis) {
  const { kontenrahmen } = await loadCompany();
  const treffer = (await belegtreffer(nach === "beleg" ? z : {}, kontenrahmen)).filter((b) => ["gebucht", "wartend", "neu"].includes(belegZustand(b)));
  const ids = treffer.map((b) => b.id);
  const { documents: d, contacts: k } = schema;
  const angaben = ids.length
    ? await db
        .select({
          id: d.id,
          net: d.net,
          tax: d.tax,
          payment: d.payment,
          paidAt: d.paidAt,
          dueDate: d.dueDate,
          ustId: d.supplierUstId,
          reverseCharge: d.reverseCharge,
          nummer: k.lieferantennummer,
        })
        .from(d)
        .leftJoin(k, eq(k.id, heutigerKontakt(d.id, d.supplierContactId)))
        .where(inArray(d.id, ids))
    : [];
  const je = new Map(angaben.map((a) => [a.id, a]));
  const bank = await belegZahlungen(ids, undefined);
  const zahlungen = new Map(
    treffer.map((b): [string, PostenZahlung[]] => {
      const a = je.get(b.id)!;
      const am = a.paidAt ?? b.documentDate;
      const sofort = a.payment !== "bank" && b.status === "gebucht" && b.cancelledOn === null && am !== null;
      return [b.id, sofort ? [{ id: b.id, datum: am, betrag: b.gross, art: "bar", text: "" }] : (bank.get(b.id) ?? [])];
    }),
  );
  return { liste: nach === "beleg" ? treffer : treffer.filter((b) => zahltage(z, zahlungen.get(b.id))), zahlungen, je };
}

export async function rechnungenCsv(z: Zeitraum, nach: ListenBasis, heute: string): Promise<string> {
  const { liste, zahlungen } = await rechnungen(z, nach, heute);
  const { invoices: i, contacts: k } = schema;
  const angaben = liste.length
    ? await db
        .select({ id: i.id, von: i.serviceFrom, bis: i.serviceTo, buyer: i.buyer, currency: i.currency, nummer: k.kundennummer })
        .from(i)
        .leftJoin(k, eq(k.id, heutigerKontakt(i.id, i.contactId)))
        .where(
          inArray(
            i.id,
            liste.map((r) => r.id),
          ),
        )
    : [];
  const je = new Map(angaben.map((a) => [a.id, a]));
  return toCsv([
    [
      "Nummer",
      "Datum",
      "Fällig",
      "Leistung von",
      "Leistung bis",
      "Kunde",
      "Kundennummer",
      "USt-IdNr.",
      "Netto (EUR)",
      "Umsatzsteuer (EUR)",
      "Brutto (EUR)",
      "Währung der Rechnung",
      "Bezahlt (EUR)",
      "Davon im Zeitraum (EUR)",
      "Letzte Zahlung",
      "Offen (EUR)",
    ],
    ...liste.map((r) => {
      const a = je.get(r.id);
      const g = geld(z, zahlungen.get(r.id));
      return [
        r.number ?? "",
        r.issueDate,
        r.dueDate ?? "",
        a?.von ?? "",
        a?.bis ?? "",
        r.customer ?? "",
        a?.nummer ?? "",
        a?.buyer?.ustId ?? "",
        r.net,
        r.tax,
        r.gross,
        a?.currency ?? "",
        g.bezahlt,
        g.imZeitraum,
        g.letzte,
        r.open,
      ];
    }),
  ]);
}

export async function belegeCsv(z: Zeitraum, nach: ListenBasis): Promise<string> {
  const { liste, zahlungen, je } = await belege(z, nach);
  return toCsv([
    [
      "Belegnummer",
      "Datum",
      "Fällig",
      "Lieferant",
      "Lieferantennummer",
      "USt-IdNr.",
      "Netto (EUR)",
      "Umsatzsteuer (EUR)",
      "Brutto (EUR)",
      "Währung des Belegs",
      "Status",
      "Bezahlt mit",
      "Bezahlt (EUR)",
      "Davon im Zeitraum (EUR)",
      "Letzte Zahlung",
      "Offen (EUR)",
    ],
    ...liste.map((b) => {
      const a = je.get(b.id)!;
      const g = geld(z, zahlungen.get(b.id));
      const zustand = b.cancelledOn ? "Storniert" : b.status === "gebucht" ? "Gebucht" : b.status === "wartend" ? "Wartet auf Kurs" : "Zu prüfen";
      return [
        b.invoiceNumber ?? "",
        b.documentDate ?? "",
        a.dueDate ?? "",
        b.supplierName ?? "",
        a.nummer ?? "",
        a.ustId ?? "",
        a.net,
        // Bei § 13b UStG und innergemeinschaftlichem Erwerb steht keine Steuer auf dem Beleg
        a.reverseCharge ? 0 : a.tax,
        b.gross,
        b.currency,
        zustand,
        bezahltMit(a.payment, zahlungen.get(b.id)),
        g.bezahlt,
        g.imZeitraum,
        g.letzte,
        b.zahlung ? b.zahlung.brutto - b.zahlung.bezahlt : "",
      ];
    }),
  ]);
}

/** Rechnungen und Belege mit ihren Dateien in zwei Ordnern; `null`, wenn der Zeitraum leer ist */
export async function rechnungenUndBelegeDateien(z: Zeitraum, nach: ListenBasis, heute: string): Promise<AsyncGenerator<ArchiveFile> | null> {
  const [ausgang, eingang] = [(await rechnungen(z, nach, heute)).liste, (await belege(z, nach)).liste];
  if (ausgang.length + eingang.length === 0) return null;
  const eintraege = await belegeAlsEintraege(eingang);
  return (async function* () {
    for await (const datei of listenDateien(ausgang.map(rechnungAlsEintrag), "ausgangsrechnungen.csv")) yield { ...datei, path: `Ausgang/${datei.path}` };
    for await (const datei of listenDateien(eintraege, "eingangsbelege.csv")) yield { ...datei, path: `Eingang/${datei.path}` };
  })();
}
