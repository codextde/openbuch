import { euGebiet, euRegelsatz, istOss, mitZiellandSatz, type OssBehandlung, ossZielland } from "@haben/core";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { ossIssues } from "./oss-pruefung.ts";
import { listQuotes } from "./quotes-read.ts";
import { RecurringError } from "./recurring-error.ts";
import { saveRecurringUpdate } from "./recurring.ts";

export interface OssUnpassend {
  art: "angebot" | "vorlage";
  id: string;
  name: string;
  kunde: string;
  problem: string;
  /** Behandlungen, die sich an einer Vorlage mit einem Klick übernehmen lassen */
  uebernahme: OssBehandlung[];
  /** Land, dessen Steuer die Übernahme setzt */
  land: string | null;
}

/** Offene Angebote und aktive Vorlagen, deren Steuer nach einem Wechsel, Umzug des Kunden oder neuem Satz nicht mehr passt */
export async function ossUnpassend(heute: string): Promise<OssUnpassend[]> {
  const { kleinunternehmer } = await loadCompany();
  const r = schema.recurringInvoices;
  const k = schema.contacts;
  const vorlagen = await db.select({ vorlage: r, kunde: k }).from(r).innerJoin(k, eq(k.id, r.contactId)).where(eq(r.active, true));
  const ergebnis: OssUnpassend[] = [];
  for (const { vorlage: v, kunde } of vorlagen) {
    const beleg = { treatment: v.taxTreatment, taxDetails: v.taxDetails, leistungstag: v.nextDate, kunde, currency: "EUR", kleinunternehmer };
    const [problem] = await ossIssues(beleg, v.lines);
    if (!problem) continue;
    const uebernahme = (istOss(v.taxTreatment) ? [v.taxTreatment] : (["oss_ware", "oss_digital"] as const)).filter(
      (ziel) => !kunde.ustId && ossZielland(ziel, kunde) !== null,
    );
    ergebnis.push({
      art: "vorlage",
      id: v.id,
      name: v.name,
      kunde: kunde.name,
      problem,
      uebernahme,
      land: uebernahme[0] ? ossZielland(uebernahme[0], kunde) : null,
    });
  }
  const offen = (await listQuotes(heute)).filter((a) => a.listStatus === "offen" || a.listStatus === "angenommen");
  const q = schema.quotes;
  const l = schema.quoteLines;
  const ids = offen.map((a) => a.id);
  if (ids.length === 0) return ergebnis;
  const angebote = await db.select().from(q).where(inArray(q.id, ids));
  const zeilen = await db.select({ quoteId: l.quoteId, taxRate: l.taxRate }).from(l).where(inArray(l.quoteId, ids));
  for (const a of angebote) {
    const beleg = { ...a, treatment: a.taxTreatment, leistungstag: heute, kunde: a.buyer, lieferung: a.deliveryAddress, kleinunternehmer };
    const [problem] = await ossIssues(
      beleg,
      zeilen.filter((z) => z.quoteId === a.id),
    );
    if (problem) ergebnis.push({ art: "angebot", id: a.id, name: a.number ?? "", kunde: a.buyer?.name ?? "", problem, uebernahme: [], land: null });
  }
  return ergebnis;
}

/** Stellt eine Vorlage auf die Steuer des Ziellands um: Land aus der Anschrift des Kunden, Sätze des Landes; Preise bleiben */
export async function uebernehmeOss(actor: string, id: string, treatment: OssBehandlung): Promise<void> {
  const gespeichert = await saveRecurringUpdate(actor, id, async (vorher, tx) => {
    const [kunde] = await tx.select().from(schema.contacts).where(eq(schema.contacts.id, vorher.contactId));
    const country = kunde && !kunde.ustId ? ossZielland(treatment, kunde) : null;
    if (!country) throw new RecurringError("Zu diesem Kunden passt keine Steuer des Ziellands. Bearbeite die Vorlage selbst.");
    const { taxDetails, lines, nextDate } = vorher;
    // Deutsche Sätze gibt es zufällig auch anderswo (19 % in Zypern): Beim Wechsel des Landes gilt immer der Regelsatz
    const gleich = istOss(vorher.taxTreatment) && taxDetails?.foreignPlace?.country === country;
    const regelsatz = euRegelsatz(country, nextDate, kunde!.plz)!;
    return {
      taxTreatment: treatment,
      taxDetails: {
        exemption: null,
        ancillary: null,
        assetDisposal: taxDetails?.assetDisposal ?? false,
        foreignPlace: { country, noForeignVat: false, ...(euGebiet(country, kunde!.plz) ? { postalCode: kunde!.plz } : {}) },
      },
      exemptionReason: "",
      lines: gleich ? mitZiellandSatz(lines, country, nextDate, kunde!.plz) : lines.map((line) => ({ ...line, taxRate: regelsatz })),
      lastError: null,
    };
  });
  if (!gespeichert) throw new RecurringError("Vorlage nicht gefunden.");
}
