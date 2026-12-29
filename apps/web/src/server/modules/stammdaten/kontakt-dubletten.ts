import { dubletten, dublettenVon, type DublettenGrund, type DublettenKontakt, kontaktBankverbindungen } from "@haben/core";
import { eq, isNull } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { alleKontaktangaben, kontaktangaben } from "./kontaktangaben.ts";

export interface KontaktKurz {
  id: string;
  name: string;
  kundennummer: string | null;
  lieferantennummer: string | null;
  ort: string;
}

export interface DublettenPaar {
  a: KontaktKurz;
  b: KontaktKurz;
  gruende: DublettenGrund[];
}

export interface Dublette {
  id: string;
  name: string;
  gruende: DublettenGrund[];
}

/** Mehr sieht niemand durch; nach dem Zusammenführen rücken die übrigen nach */
const HOECHSTENS = 100;

/** Aktive Kontakte mit dem, was sie vergleichbar macht; Laufkundschaft und Sammelkontakte stehen für viele und fehlen */
async function vergleichbare(): Promise<{ kurz: KontaktKurz; merkmale: DublettenKontakt }[]> {
  const [kontakte, angaben] = await Promise.all([db.select().from(schema.contacts).where(isNull(schema.contacts.archivedAt)), alleKontaktangaben()]);
  return kontakte
    .filter((k) => !k.isSammelkontakt && !angaben.get(k.id)?.systemkontakt)
    .map(({ id, name, kundennummer, lieferantennummer, plz, ort, ustId, iban, bankverbindungen }) => ({
      kurz: { id, name, kundennummer, lieferantennummer, ort: [plz, ort].filter(Boolean).join(" ") },
      merkmale: { id, name, plz, ustId, ibans: kontaktBankverbindungen({ iban, bankverbindungen }).map((b) => b.iban) },
    }));
}

/** Kontakte, die wahrscheinlich dieselbe Firma oder Person meinen */
export async function kontaktDubletten(): Promise<{ paare: DublettenPaar[]; gesamt: number }> {
  const alle = await vergleichbare();
  const je = new Map(alle.map(({ kurz }) => [kurz.id, kurz]));
  const paare = dubletten(alle.map(({ merkmale }) => merkmale));
  return { paare: paare.slice(0, HOECHSTENS).map(({ a, b, gruende }) => ({ a: je.get(a)!, b: je.get(b)!, gruende })), gesamt: paare.length };
}

/** Hinweise über einem Kontakt: worin er aufgegangen ist und wer ihm gleicht */
export async function kontaktHinweise(id: string): Promise<{ aufgegangenIn: { id: string; name: string } | null; dubletten: Dublette[] }> {
  const { zusammengefuehrtIn } = await kontaktangaben(id);
  if (zusammengefuehrtIn) {
    const [ziel] = await db
      .select({ id: schema.contacts.id, name: schema.contacts.name })
      .from(schema.contacts)
      .where(eq(schema.contacts.id, zusammengefuehrtIn));
    return { aufgegangenIn: ziel ?? null, dubletten: [] };
  }
  const alle = await vergleichbare();
  const eigen = alle.find(({ kurz }) => kurz.id === id);
  if (!eigen) return { aufgegangenIn: null, dubletten: [] };
  const je = new Map(alle.map(({ kurz }) => [kurz.id, kurz.name]));
  const treffer = dublettenVon(
    eigen.merkmale,
    alle.map(({ merkmale }) => merkmale),
  );
  return { aufgegangenIn: null, dubletten: treffer.slice(0, 3).map(({ b, gruende }) => ({ id: b, name: je.get(b)!, gruende })) };
}
