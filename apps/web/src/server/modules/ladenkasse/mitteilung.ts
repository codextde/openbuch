import { datumDeutsch, type KassenAnlass, kassenMeldepflichten } from "@haben/core";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { ladenkassen, ladenkasseMitteilungen, ladenkasseTse } from "../../db/openbuch/ladenkasse.ts";
import { readAppVersion } from "../../db/app-version.ts";
import { today } from "../../today.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { MODELL, SOFTWARE } from "./ablauf/kassentag.ts";
import type { KasseRow } from "./ablauf/lesen.ts";
import { LadenkasseError } from "./fehler.ts";
import type { TseRow } from "./tse/verbinden.ts";

/*
 * Mitteilung über elektronische Aufzeichnungssysteme (§ 146a Abs. 4 AO). OpenBuch sendet sie nicht, es stellt jeden Wert
 * so bereit, wie ihn das Formular in Mein ELSTER verlangt (Ausfüllanleitung des BMF, Felder in ihrer Reihenfolge), und
 * erinnert an die Frist. Echte Kassen und ihre TSE sind nach § 146a Abs. 4 AO mitzuteilen, Testkassen nicht.
 */

export interface Angabe {
  label: string;
  wert: string;
}

/** Daran erkennt die Kasse später, ob seit der Mitteilung eine andere TSE signiert */
const TSE_SERIENNUMMER = "Seriennummer der TSE";

const ART: Record<KasseRow["art"], string> = { tablet: "Tablet-/App-Kassen-Systeme", pc: "Computergestützte/PC-Kassensysteme" };

/** Felder zu einer Kasse und ihrer TSE, wie sie im Formular heißen */
export function angabenZurKasse(kasse: KasseRow, tse: TseRow): Angabe[] {
  const tag = (wert: string | null) => (wert ? datumDeutsch(wert) : "");
  const felder: Angabe[] = [
    { label: "Art des elektronischen Aufzeichnungssystems", wert: ART[kasse.art] },
    { label: "Software", wert: SOFTWARE },
    { label: "Software-Version", wert: readAppVersion() ?? "" },
    { label: "Seriennummer des elektronischen Aufzeichnungssystems", wert: kasse.seriennummer },
    { label: "Hersteller", wert: SOFTWARE },
    { label: "Modell", wert: MODELL },
    { label: "Datum der Anschaffung", wert: tag(kasse.angeschafftAm) },
    { label: "Datum der Inbetriebnahme", wert: tag(kasse.inBetriebAm) },
    { label: "Datum der Außerbetriebnahme", wert: tag(kasse.ausserBetriebAm) },
    { label: "Grund der Außerbetriebnahme", wert: kasse.ausserBetriebGrund },
    { label: "Bemerkungen zum elektronischen Aufzeichnungssystem", wert: kasse.geraet ? `Läuft auf ${kasse.geraet}` : "" },
    { label: TSE_SERIENNUMMER, wert: tse.seriennummer ?? "" },
    { label: "BSI-Zertifizierungs-ID", wert: tse.bsiId },
    { label: "Inbetriebnahme der TSE", wert: tag(tse.inBetriebAm) },
    { label: "Art der TSE", wert: tse.art === "fiskaly" ? "Cloud" : "keine Angabe" },
  ];
  return felder.filter((f) => f.wert !== "");
}

export interface Meldepflicht {
  kasseId: string;
  kasse: string;
  anlass: KassenAnlass;
  frist: string;
}

type Zeile = { kasse: KasseRow; tse: TseRow; mitteilungen: (typeof ladenkasseMitteilungen.$inferSelect)[] };

function pflichtenVon({ kasse, tse, mitteilungen }: Zeile, heute: string): Meldepflicht[] {
  if (tse.umgebung !== "echt") return [];
  const mitgeteilt = mitteilungen.map(({ anlass, angaben }) => ({ anlass, tseSeriennummer: angaben.find((a) => a.label === TSE_SERIENNUMMER)?.wert ?? null }));
  return kassenMeldepflichten({ ...kasse, tse, mitgeteilt }, heute).map((pflicht) => ({ kasseId: kasse.id, kasse: kasse.name, ...pflicht }));
}

async function zeilen(): Promise<Zeile[]> {
  const [kassen, mitteilungen] = await Promise.all([
    db
      .select({ kasse: ladenkassen, tse: ladenkasseTse })
      .from(ladenkassen)
      .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, ladenkassen.tseId))
      .orderBy(asc(ladenkassen.createdAt)),
    db.select().from(ladenkasseMitteilungen).orderBy(asc(ladenkasseMitteilungen.createdAt)),
  ]);
  return kassen.map(({ kasse, tse }) => ({ kasse, tse, mitteilungen: mitteilungen.filter((m) => m.kasseId === kasse.id) }));
}

/** Was dem Finanzamt noch mitzuteilen ist, das Dringendste zuerst */
export const meldepflichten = async (heute = today()): Promise<Meldepflicht[]> =>
  (await zeilen()).flatMap((z) => pflichtenVon(z, heute)).toSorted((a, b) => a.frist.localeCompare(b.frist));

/** Alles für das Formular: Eine Mitteilung nennt immer alle Kassen einer Betriebsstätte (AEAO zu § 146a, Nr. 1.16) */
export async function mitteilungsDaten(heute = today()) {
  const firma = await loadCompany();
  const echte = (await zeilen()).filter((z) => z.tse.umgebung === "echt");
  const pflichten = echte.flatMap((z) => pflichtenVon(z, heute));
  const offen = new Set(pflichten.map((p) => p.kasseId));
  // Eine gemeldete Kasse außer Betrieb gehört in keine weitere Mitteilung
  const kassen = echte.filter((z) => !z.kasse.ausserBetriebAm || offen.has(z.kasse.id));
  return {
    pflichten,
    betriebsstaette: [
      { label: "Bezeichnung der Betriebsstätte", wert: firma.name },
      { label: "Straße und Hausnummer", wert: firma.strasse },
      { label: "Postleitzahl", wert: firma.plz },
      { label: "Ort", wert: firma.ort },
      { label: "Anzahl der elektronischen Aufzeichnungssysteme", wert: String(kassen.length) },
    ] satisfies Angabe[],
    kassen: kassen.map(({ kasse, tse }) => ({ id: kasse.id, name: kasse.name, angaben: angabenZurKasse(kasse, tse) })),
    verlauf: echte.flatMap(({ kasse, mitteilungen }) => mitteilungen.map((m) => ({ id: m.id, kasse: kasse.name, anlass: m.anlass, am: m.mitgeteiltAm }))),
  };
}

export const mitgeteiltSchema = z.object({ am: z.iso.date() });

/** Der Inhaber hat die Mitteilung in Mein ELSTER abgeschickt: hält fest, was zu diesem Zeitpunkt darin stand */
export async function merkeMitteilung(actor: string, input: z.input<typeof mitgeteiltSchema>, heute = today()): Promise<void> {
  const { am } = mitgeteiltSchema.parse(input);
  if (am > heute) throw new LadenkasseError("Der Tag liegt in der Zukunft.");
  const alle = await zeilen();
  const neu = alle.flatMap((z) =>
    pflichtenVon(z, heute).map((p) => ({ kasseId: p.kasseId, anlass: p.anlass, mitgeteiltAm: am, angaben: angabenZurKasse(z.kasse, z.tse), createdBy: actor })),
  );
  if (neu.length === 0) throw new LadenkasseError("Es ist nichts offen.");
  await withActor(actor, (tx) => tx.insert(ladenkasseMitteilungen).values(neu));
}
