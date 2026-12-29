import { arbeitsanteilProblem, storedUnitPrice, TAX_TREATMENTS } from "@haben/core";
import { eq } from "drizzle-orm";
import { mitWertenAus } from "../../../lib/pflichtfelder.ts";
import { type Artikelaenderung, artikelaenderung, artikelstandVon } from "../../../openbuch/positionen/artikelstand.ts";
import { db, schema } from "../../db/index.ts";
import { editorArticles } from "../stammdaten/index.ts";
import { type RecurringInvoice, saveRecurringUpdate } from "./recurring.ts";
import { RecurringError } from "./recurring-error.ts";

// Wiederkehrende Rechnungen, deren Artikel sich seit dem Einfügen geändert haben: finden und viele auf einmal angleichen.
// Von Hand geänderte Positionen zeigt nur die Vorlage selbst; dort entscheidet man je Position (ArtikelAenderungen.tsx)

type Position = RecurringInvoice["lines"][number];
type Artikel = Awaited<ReturnType<typeof editorArticles>>;

/** Je Position die Änderung am Artikel; null, wo nichts anzugleichen ist */
function aenderungen({ lines, taxTreatment, priceMode }: RecurringInvoice, language: "de" | "en", articles: Artikel): (Artikelaenderung | null)[] {
  const mode = TAX_TREATMENTS[taxTreatment].showsVat ? priceMode : null;
  return lines.map((line) => {
    const { unitPrice, unitPriceExact = null } = line;
    return artikelaenderung({ ...line, detail: line.detail ?? "", preis: { unitPrice, unitPriceExact } }, articles, language, mode);
  });
}

function angeglichen(line: Position, { article, preis, bezeichnung, text }: Artikelaenderung, language: "de" | "en"): Position {
  return {
    ...line,
    ...(preis ? storedUnitPrice(preis.neu) : {}),
    ...(bezeichnung ? { description: bezeichnung.neu } : {}),
    ...(text ? { detail: mitWertenAus(line.detail ?? "", text.neu, article.requiredFields) } : {}),
    articleState: artikelstandVon(article, language),
  };
}

async function vorlagenMitSprache() {
  const { recurringInvoices: r, contacts: c } = schema;
  return db.select({ recurring: r, language: c.language }).from(r).innerJoin(c, eq(c.id, r.contactId));
}

/** Vorlagen mit geänderten Artikeln, je Position alter und neuer Wert */
export async function geaenderteVorlagen() {
  const [vorlagen, articles] = await Promise.all([vorlagenMitSprache(), editorArticles()]);
  return vorlagen.flatMap(({ recurring, language }) => {
    const positionen = aenderungen(recurring, language, articles).flatMap((aenderung, i) =>
      aenderung
        ? [
            {
              position: i + 1,
              name: recurring.lines[i]!.description,
              vonHand: aenderung.vonHand,
              preis: aenderung.preis,
              bezeichnung: aenderung.bezeichnung,
              text: aenderung.text,
            },
          ]
        : [],
    );
    return positionen.length > 0 ? [{ id: recurring.id, name: recurring.name, positionen }] : [];
  });
}

/** Neue Preise und Texte in die gewählten Vorlagen übernehmen, von Hand geänderte Positionen bleiben */
export async function vorlagenAngleichen(actor: string, ids: readonly string[]): Promise<number> {
  const [vorlagen, articles] = await Promise.all([vorlagenMitSprache(), editorArticles()]);
  // let: zählt über die Vorlagen, die nacheinander in eigener Transaktion gesperrt und gespeichert werden
  let anzahl = 0;
  for (const { recurring, language } of vorlagen.filter((vorlage) => ids.includes(vorlage.recurring.id))) {
    await saveRecurringUpdate(actor, recurring.id, (stand) => {
      const offen = aenderungen(stand, language, articles);
      if (!offen.some((aenderung) => aenderung && !aenderung.vonHand)) return {};
      const lines = stand.lines.map((line, i) => {
        const aenderung = offen[i];
        const neu = aenderung && !aenderung.vonHand ? angeglichen(line, aenderung, language) : line;
        const problem = arbeitsanteilProblem(neu);
        if (problem) throw new RecurringError(`${stand.name}, Position ${i + 1}: ${problem}. Ändere sie in der Vorlage.`);
        return neu;
      });
      anzahl++;
      return { lines };
    });
  }
  return anzahl;
}
