import {
  addDays,
  EU_SCHWELLE,
  formatEuro,
  kalenderjahr,
  type OssEintrag,
  ossGiltAm,
  ossQuartalText,
  type OssRegistrierung,
  ossRegistriertAm,
  ossRegistrierungProblem,
  ossTeilnahmeIm,
  type OssWechsel,
  ossWechselAm,
  ossWechselProblem,
  ossWirksam,
  USTG_3F_AB,
} from "@haben/core";
import { eq } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { ossRegistrierungen, ossWechsel } from "../../db/openbuch/oss.ts";
import { UserError } from "../../errors.ts";
import { euSchwellenStand } from "../rechnungen/index.ts";
import { ladeOssEinstellung } from "../stammdaten/index.ts";
import { gueltigeMeldungen, ossSperre } from "./meldungen.ts";
import { ossUmsaetze } from "./umsaetze.ts";

export class OssError extends UserError {}

type Einstellung = { eintraege: readonly OssEintrag[]; registrierungen: readonly OssRegistrierung[] };
const wirksam = (e: Einstellung): OssWechsel[] => ossWirksam(e.eintraege, e.registrierungen);

const aufzaehlung = (nummern: string[]) => (nummern.length > 3 ? `${nummern.slice(0, 3).join(", ")} und ${nummern.length - 3} weitere` : nummern.join(", "));

/** Umsätze über Ware und Digitales behalten ihre Grundlage; andere Leistungen hängen nicht an der Schwelle */
async function pruefeBelege(tx: Tx, vorher: Einstellung, nachher: Einstellung): Promise<void> {
  const [alt, neu] = [wirksam(vorher), wirksam(nachher)];
  const betroffen = (await ossUmsaetze(tx)).filter((u) => u.behandlung !== "oss_dienst" && ossGiltAm(alt, u.tag) && !ossGiltAm(neu, u.tag));
  const rest = (ursprungId: string) => betroffen.reduce((s, u) => (u.ursprungId === ursprungId ? s + u.netto : s), 0);
  const belege = [
    ...new Set(
      betroffen
        .filter((u) => (u.art === "rechnung" || u.invoiceId === null) && rest(u.ursprungId) !== 0)
        .map((u) => (u.invoiceId === null ? `Zahlung vom ${u.nummer}` : u.nummer)),
    ),
  ];
  if (belege.length > 0) throw new OssError(`Umsätze mit der Steuer des Ziellands beruhen darauf (${aufzaehlung(belege)}). Storniere sie zuerst.`);
}

/** Ab wann die Steuer des Ziellands gilt oder wieder die deutsche; ein Wechsel am selben Tag wird ersetzt */
export async function speichereOssWechsel(actor: string, neu: OssEintrag): Promise<void> {
  await withActor(actor, async (tx) => {
    await ossSperre(tx);
    const { vorjahr } = await euSchwellenStand(kalenderjahr(neu.ab), tx);
    const bisher = await ladeOssEinstellung(tx);
    const problem = ossWechselProblem(bisher.eintraege, neu, {
      vorjahrUeberSchwelle: vorjahr.schwelle > EU_SCHWELLE,
      angemeldet: ossRegistriertAm(bisher.registrierungen, neu.ab),
    });
    if (problem) throw new OssError(problem);
    await pruefeBelege(tx, bisher, { ...bisher, eintraege: [...bisher.eintraege.filter((w) => w.ab !== neu.ab), neu] });
    await tx
      .insert(ossWechsel)
      .values(neu)
      .onConflictDoUpdate({ target: ossWechsel.ab, set: { verfahren: neu.verfahren, grund: neu.grund } });
  });
}

/** Einen Wechsel wieder entfernen, solange nichts darauf beruht */
export async function entferneOssWechsel(actor: string, ab: string): Promise<void> {
  await withActor(actor, async (tx) => {
    await ossSperre(tx);
    const bisher = await ladeOssEinstellung(tx);
    if (!bisher.eintraege.some((w) => w.ab === ab)) return;
    const danach = bisher.eintraege.find((w) => w.ab > ab);
    if (danach) throw new OssError(`Entferne zuerst den Wechsel ab ${formatDate(danach.ab)}.`);
    await pruefeBelege(tx, bisher, { ...bisher, eintraege: bisher.eintraege.filter((w) => w.ab !== ab) });
    await tx.delete(ossWechsel).where(eq(ossWechsel.ab, ab));
  });
}

/** Zu jeder vermerkten Abgabe gehört eine Anmeldung in ihrem Quartal */
async function pruefeMeldungen(tx: Tx, vorher: readonly OssRegistrierung[], nachher: readonly OssRegistrierung[]): Promise<void> {
  const ohne = (await gueltigeMeldungen(tx)).find((m) => ossTeilnahmeIm(vorher, m) && !ossTeilnahmeIm(nachher, m));
  if (ohne) throw new OssError(`Für das ${ossQuartalText(ohne)} ist eine Abgabe vermerkt, dort warst du angemeldet.`);
}

/** Wer über der Schwelle liegt, bleibt auch ohne Anmeldung bei der Steuer des Ziellands; seit 2027 stand dafür bisher die Anmeldung */
async function pruefeSchwelleNachAbmeldung(tx: Tx, eintraege: readonly OssEintrag[], bis: string): Promise<void> {
  const danach = addDays(bis, 1);
  if (danach < USTG_3F_AB || ossWechselAm(eintraege, danach)?.verfahren === "zielland") return;
  const { jahr, vorjahr, laufend } = await euSchwellenStand(kalenderjahr(danach), tx);
  if (vorjahr.schwelle <= EU_SCHWELLE && laufend.schwelle <= EU_SCHWELLE) return;
  throw new OssError(
    `Deine Umsätze lagen ${vorjahr.schwelle > EU_SCHWELLE ? jahr - 1 : jahr} über ${formatEuro(EU_SCHWELLE)}: Auch ohne Anmeldung gilt danach die Steuer des Ziellands. Trag zuerst „Schwelle überschritten“ mit dem ersten Tag ein.`,
  );
}

/** Anmeldung beim BZSt eintragen oder ihr Ende; mit `id` ändert es einen Zeitraum */
export async function speichereOssAnmeldung(actor: string, { id, ...neu }: OssRegistrierung & { id?: string | undefined }): Promise<void> {
  await withActor(actor, async (tx) => {
    await ossSperre(tx);
    const bisher = await ladeOssEinstellung(tx);
    if (id && !bisher.registrierungen.some((r) => r.id === id)) throw new OssError("Die Anmeldung gibt es nicht mehr. Lade die Seite neu.");
    const andere = bisher.registrierungen.filter((r) => r.id !== id);
    const problem = ossRegistrierungProblem(andere, neu);
    if (problem) throw new OssError(problem);
    const registrierungen = [...andere, neu];
    await pruefeMeldungen(tx, bisher.registrierungen, registrierungen);
    if (neu.bis) await pruefeSchwelleNachAbmeldung(tx, bisher.eintraege, neu.bis);
    await pruefeBelege(tx, bisher, { ...bisher, registrierungen });
    await (id ? tx.update(ossRegistrierungen).set(neu).where(eq(ossRegistrierungen.id, id)) : tx.insert(ossRegistrierungen).values(neu));
  });
}

/** Eine irrtümlich eingetragene Anmeldung entfernen, solange nichts darauf beruht */
export async function entferneOssAnmeldung(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    await ossSperre(tx);
    const bisher = await ladeOssEinstellung(tx);
    const registrierungen = bisher.registrierungen.filter((r) => r.id !== id);
    await pruefeMeldungen(tx, bisher.registrierungen, registrierungen);
    await pruefeBelege(tx, bisher, { ...bisher, registrierungen });
    await tx.delete(ossRegistrierungen).where(eq(ossRegistrierungen.id, id));
  });
}
