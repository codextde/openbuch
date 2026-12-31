import { type Abschnitt, kalenderjahr } from "@haben/core";
import { KAPESTA_JAHRE, KAPESTA_JAHRE_TEXT, kapestPortalliste, transferticketProblem } from "@haben/elster";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { kapestVermerke } from "../../../db/openbuch/kapest-vermerk.ts";
import { today } from "../../../today.ts";
import { SPERRE, underSendLock } from "../../elster/index.ts";
import { companyIssueSentences, loadCompany } from "../../stammdaten/index.ts";
import { AusschuettungError, dividendsOfYear, isReversed, kapestEingabe, sentIds } from "../ausschuettung.ts";

/*
 * Kapitalertragsteuer-Anmeldung ohne eigene Hersteller-ID: Ausfüllliste für Mein ELSTER und Vermerk der Abgabe. Der Vermerk
 * erledigt die Frist und sperrt Storno und Senden wie eine Übermittlung aus OpenBuch; zurücknehmen lässt er sich nach einem Irrtum.
 */

export interface KapestPortal {
  /** Ausfüllliste, oder was sie verhindert */
  liste: Abschnitt[] | null;
  problem: string | null;
  vermerk: { abgegebenAm: string; transferticket: string | null } | null;
}

/** Je nicht stornierter Ausschüttung des Jahres Liste und Vermerk */
export async function kapestPortal(year: number): Promise<Record<string, KapestPortal>> {
  const offen = (await dividendsOfYear(year)).filter((d) => !d.storniert);
  if (offen.length === 0) return {};
  const ids = offen.map((d) => d.id);
  const [company, zeilen, vermerke] = await Promise.all([
    loadCompany(),
    db.select().from(schema.dividends).where(inArray(schema.dividends.id, ids)),
    db.select().from(kapestVermerke).where(inArray(kapestVermerke.dividendId, ids)),
  ]);
  const firma = companyIssueSentences(company).join(" ");
  return Object.fromEntries(
    zeilen.map((d) => {
      const jahr = kalenderjahr(d.zufluss);
      const problem =
        firma || ((KAPESTA_JAHRE as readonly number[]).includes(jahr) ? null : `Die Ausfüllliste gibt es für ${KAPESTA_JAHRE_TEXT}, nicht für ${jahr}.`);
      const v = vermerke.find((x) => x.dividendId === d.id);
      return [
        d.id,
        {
          liste: problem ? null : kapestPortalliste(kapestEingabe(d, company)),
          problem,
          vermerk: v ? { abgegebenAm: v.abgegebenAm, transferticket: v.transferticket } : null,
        },
      ];
    }),
  );
}

export const kapestVermerkSchema = z.object({
  id: z.uuid(),
  abgegebenAm: z.iso.date("Bitte den Tag der Abgabe angeben."),
  transferticket: z.string().trim().max(60).optional(),
});

export async function vermerkeKapest(actor: string, input: z.input<typeof kapestVermerkSchema>): Promise<void> {
  const { id, abgegebenAm, transferticket } = kapestVermerkSchema.parse(input);
  if (abgegebenAm > today()) throw new AusschuettungError("Der Tag der Abgabe liegt in der Zukunft.");
  const ticket = transferticket || null;
  const problem = ticket && transferticketProblem(ticket);
  if (problem) throw new AusschuettungError(problem);
  // Unter der Sendesperre, damit nicht zugleich aus OpenBuch gesendet wird
  await underSendLock(SPERRE.kapest(id), "send", async () => {
    const [d] = await db.select().from(schema.dividends).where(eq(schema.dividends.id, id));
    if (!d) throw new AusschuettungError("Diese Ausschüttung gibt es nicht.");
    if (await isReversed(d.entryId)) throw new AusschuettungError("Die Ausschüttung ist storniert.");
    if ((await sentIds([id], db)).size > 0) throw new AusschuettungError("Diese Anmeldung ist schon abgegeben.");
    if (abgegebenAm < d.beschlussDate) throw new AusschuettungError("Der Tag der Abgabe liegt vor dem Beschluss.");
    await withActor(actor, (tx) => tx.insert(kapestVermerke).values({ dividendId: id, abgegebenAm, transferticket: ticket }));
  });
}

export async function nimmKapestVermerkZurueck(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(kapestVermerke).where(eq(kapestVermerke.dividendId, id)));
}
