import { addDays, formatEuro, plusMonate } from "@haben/core";
import { type Blatt, blattPdf, companyFilename } from "@haben/dokumente";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../../../db/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { vonHand } from "../von-hand.ts";

/*
 * Schreiben an die Bank zu einem Umsatz und der eigene Nachweis darüber. Zurückholen, Zurückgeben und Bestätigen kann nur die
 * Bank; OpenBuch schreibt den Text mit allen Angaben und nennt die Frist.
 */

export const bankschreibenSchema = z.object({ id: z.uuid(), art: z.enum(["nachweis", "rueckruf", "lastschrift", "unbeauftragt", "karte"]) });
export type Bankschreibenwahl = z.output<typeof bankschreibenSchema>;

const deutsch = (tag: string) => tag.split("-").reverse().join(".");

async function ladeUmsatz(id: string) {
  const { bankTransactions: t, bankAccounts: k } = schema;
  const [row] = await db
    .select({
      amount: t.amount,
      currency: t.currency,
      bookingDate: t.bookingDate,
      valueDate: t.valueDate,
      name: t.counterpartyName,
      iban: t.counterpartyIban,
      purpose: t.purpose,
      endToEndId: t.endToEndId,
      konto: k.name,
      kontoIban: k.iban,
    })
    .from(t)
    .innerJoin(k, eq(k.id, t.bankAccountId))
    .where(eq(t.id, id));
  return row ?? null;
}
type Umsatz = NonNullable<Awaited<ReturnType<typeof ladeUmsatz>>>;

/** Nummern der Rechnungen und Belege, die der Umsatz bezahlt; aufgehobene Zuordnungen zählen nicht */
async function wofuer(id: string): Promise<string[]> {
  const zeilen = await db.execute<{ nummer: string }>(sql`
    select distinct coalesce(i.number, d.invoice_number) as nummer
    from allocations a left join invoices i on i.id = a.invoice_id left join documents d on d.id = a.document_id
    where a.transaction_id = ${id} and a.reverses_id is null and not exists (select 1 from allocations r where r.reverses_id = a.id)
      and coalesce(i.number, d.invoice_number, '') <> ''
    order by 1`);
  return zeilen.map((z) => z.nummer);
}

type Inhalt = Pick<Blatt, "titel" | "einleitung" | "angaben" | "abschnitte" | "unterschrift">;

const punkte = (titel: string, ...texte: string[]): NonNullable<Blatt["abschnitte"]>[number] => ({ titel, punkte: texte.map((text) => ({ text })) });

function angaben(u: Umsatz) {
  const eingang = u.amount > 0;
  const betrag = u.currency === "EUR" ? formatEuro(Math.abs(u.amount)) : `${formatEuro(Math.abs(u.amount)).replace("€", "").trim()} ${u.currency}`;
  return [
    { name: "Unser Konto", wert: [u.konto, u.kontoIban].filter(Boolean).join(", ") },
    { name: "Betrag", wert: betrag },
    { name: "Buchungstag", wert: deutsch(u.bookingDate) },
    ...(u.valueDate && u.valueDate !== u.bookingDate ? [{ name: "Wertstellung", wert: deutsch(u.valueDate) }] : []),
    { name: eingang ? "Zahler" : "Empfänger", wert: [u.name, u.iban].filter(Boolean).join(", ") || "auf dem Kontoauszug nicht genannt" },
    ...(u.purpose ? [{ name: "Verwendungszweck", wert: u.purpose }] : []),
    ...(u.endToEndId && u.endToEndId !== "NOTPROVIDED" ? [{ name: "Ende-zu-Ende-Referenz", wert: u.endToEndId }] : []),
  ];
}

function brief(titel: string, einleitung: string, u: Umsatz, abschnitt: string, ...texte: string[]): Inhalt {
  return { titel, einleitung, angaben: angaben(u), abschnitte: [punkte(abschnitt, ...texte)], unterschrift: ["Ort, Datum", "Unterschrift"] };
}

/** Text des Schreibens, was vorher zu tun ist und bis wann. `bis` ist der letzte Tag, an dem die Bank die Meldung noch annehmen muss */
export async function bankschreiben({ id, art }: Bankschreibenwahl): Promise<{ inhalt: Inhalt; text: string; hinweise: string[]; bis: string | null } | null> {
  const u = await ladeUmsatz(id);
  if (!u || (u.amount > 0 && art !== "nachweis")) return null;
  const { inhalt, hinweise, bis } = fassung(
    art,
    u,
    art === "nachweis" ? { nummern: await wofuer(id), vonHand: (await vonHand(id)) !== null } : { nummern: [], vonHand: false },
  );
  const absaetze = [
    inhalt.einleitung ?? "",
    inhalt.angaben.map((a) => `${a.name}: ${a.wert}`).join("\n"),
    ...(inhalt.abschnitte ?? []).map((s) =>
      [...(s.felder ?? []).map((f) => `${s.titel}: ${(f.auswahl ?? []).join(" / ")}`), ...s.punkte.map((p) => p.text)].join("\n"),
    ),
  ];
  return { inhalt, text: absaetze.join("\n\n"), hinweise, bis };
}

const VERTRAG = "Bei Geschäftskonten kann der Vertrag mit der Bank andere Fristen und Regeln nennen (§ 675e Abs. 4 BGB).";

function fassung(
  art: Bankschreibenwahl["art"],
  u: Umsatz,
  { nummern, vonHand }: { nummern: string[]; vonHand: boolean },
): { inhalt: Inhalt; hinweise: string[]; bis: string | null } {
  switch (art) {
    case "nachweis":
      return {
        inhalt: {
          titel: u.amount > 0 ? "Nachweis über einen Zahlungseingang" : "Zahlungsnachweis",
          einleitung: `Eigener Nachweis aus unserer Buchführung nach ${vonHand ? "einem von Hand eingetragenen Umsatz" : "dem Umsatz auf dem Konto"}. Er ist keine Bestätigung der Bank.`,
          angaben: [...angaben(u), ...(nummern.length > 0 ? [{ name: "Für", wert: nummern.join(", ") }] : [])],
        },
        hinweise: ["Verlangt der Empfänger eine Bestätigung der Bank, bekommst du sie nur dort, meist im Online-Banking am Umsatz."],
        bis: null,
      };
    case "rueckruf":
      return {
        inhalt: brief(
          "Rückruf einer Überweisung",
          "Bitte rufen Sie die folgende Überweisung zurück.",
          u,
          "Bitte an die Bank",
          "Bitte fordern Sie den Betrag bei der Bank des Empfängers zurück und schreiben Sie ihn unserem Konto gut.",
          "Gelingt das nicht, teilen Sie uns bitte alle verfügbaren Angaben mit, mit denen wir den Betrag beim Empfänger zurückfordern können (§ 675y Abs. 5 BGB).",
        ),
        hinweise: [
          "Ruf zuerst bei der Bank an, bei Betrug sofort. Das Schreiben ist die Bestätigung dazu.",
          "Eine ausgeführte Überweisung lässt sich nicht widerrufen (§ 675p BGB). Ist das Geld beim Empfänger, muss er in der Regel zustimmen.",
        ],
        bis: null,
      };
    case "lastschrift":
      return {
        inhalt: brief(
          "Rückgabe einer Lastschrift",
          "Wir verlangen die Erstattung der folgenden SEPA-Basislastschrift.",
          u,
          "Bitte an die Bank",
          "Bitte schreiben Sie den Betrag unserem Konto mit der Wertstellung der Belastung wieder gut (§ 675x BGB).",
        ),
        hinweise: [
          "Eine Basislastschrift gibst du innerhalb von acht Wochen ohne Angabe von Gründen zurück, meist mit einem Knopf im Online-Banking (§ 675x Abs. 2 und 4 BGB).",
          "Hast du eine Firmenlastschrift (B2B) erlaubt, schließen die Bedingungen der Bank die Rückgabe aus.",
          "Schuldest du den Betrag, bleibt die Schuld bestehen, und der Empfänger darf Kosten der Rückgabe verlangen.",
          VERTRAG,
        ],
        bis: addDays(u.bookingDate, 56),
      };
    case "unbeauftragt":
      return {
        inhalt: brief(
          "Anzeige einer nicht autorisierten Zahlung",
          "Die folgende Zahlung haben wir nicht beauftragt und nicht erlaubt.",
          u,
          "Bitte an die Bank",
          "Bitte erstatten Sie den Betrag unverzüglich, spätestens bis zum Ende des folgenden Geschäftstags, mit der Wertstellung der Belastung (§ 675u BGB).",
          "Bitte sperren Sie den Zugang oder die Karte, über die gezahlt wurde, und bestätigen Sie uns die Sperre.",
        ),
        hinweise: [
          "Sperr Karte und Online-Banking sofort, rund um die Uhr unter 116 116, und erstatte Anzeige.",
          "Melde die Zahlung, sobald du sie bemerkst, spätestens 13 Monate nach der Belastung (§ 676b BGB). Dazu gehört auch eine Lastschrift ohne Mandat.",
          VERTRAG,
        ],
        bis: plusMonate(u.bookingDate, 13),
      };
    case "karte":
      return {
        inhalt: {
          titel: "Reklamation einer Kartenzahlung",
          einleitung: "Wir reklamieren die folgende Kartenzahlung und bitten um Erstattung.",
          angaben: angaben(u),
          abschnitte: [
            {
              titel: "Grund",
              punkte: [{ text: "Den Schriftwechsel mit dem Händler fügen wir bei." }],
              felder: [{ name: "Zutreffendes", auswahl: ["nicht geliefert", "falscher Betrag", "doppelt belastet", "Gutschrift fehlt"] }],
            },
          ],
          unterschrift: ["Ort, Datum", "Unterschrift"],
        },
        hinweise: [
          "Schreib zuerst dem Händler und heb die Antwort auf; die Bank fragt danach.",
          "Hast du selbst mit der Karte gezahlt, gibt es kein gesetzliches Rückgaberecht. Ob und wie lange die Bank reklamiert, sagen die Regeln der Kartenorganisation, oft nur wenige Monate. Hast du die Zahlung nicht veranlasst, wähle „nicht beauftragt“.",
        ],
        bis: null,
      };
  }
}

export async function bankschreibenPdf(wahl: Bankschreibenwahl, stand: string): Promise<{ filename: string; pdf: Uint8Array } | null> {
  const schreiben = await bankschreiben(wahl);
  if (!schreiben) return null;
  const firma = await loadCompany();
  return {
    filename: companyFilename(schreiben.inhalt.titel.replaceAll(" ", "-"), firma.name, "pdf"),
    pdf: await blattPdf({ ...schreiben.inhalt, firma, stand }),
  };
}
