import { EU_SCHWELLE, kalenderjahr, ossQuartalVon, ossQuartalKey, ossWechselProblem, type OssWechsel } from "@haben/core";
import { eq } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { ossWechsel } from "../../db/openbuch/oss.ts";
import { UserError } from "../../errors.ts";
import { euSchwellenStand } from "../rechnungen/index.ts";
import { ladeOssWechsel } from "../stammdaten/index.ts";
import { gueltigeMeldungen, ossSperre } from "./meldungen.ts";
import { ossUmsaetze } from "./umsaetze.ts";

export class OssError extends UserError {}

/** Nicht stornierte Rechnungen und Zahlungen über Ware und digitale Leistungen ab diesem Tag; andere Leistungen hängen nicht an der Schwelle */
async function belegeAb(tx: Tx, ab: string, vor?: string): Promise<string[]> {
  const betroffen = (await ossUmsaetze(tx)).filter((u) => u.behandlung !== "oss_dienst" && u.tag >= ab && (!vor || u.tag < vor));
  const rest = (ursprungId: string) => betroffen.reduce((s, u) => (u.ursprungId === ursprungId ? s + u.netto : s), 0);
  return [
    ...new Set(
      betroffen
        .filter((u) => (u.art === "rechnung" || u.art === "zahlung") && rest(u.ursprungId) !== 0)
        .map((u) => (u.art === "zahlung" ? `Zahlung vom ${u.nummer}` : u.nummer)),
    ),
  ];
}

const aufzaehlung = (nummern: string[]) => (nummern.length > 3 ? `${nummern.slice(0, 3).join(", ")} und ${nummern.length - 3} weitere` : nummern.join(", "));

/** Ab wann die Steuer des Ziellands gilt oder wieder die deutsche; ein Wechsel am selben Tag wird ersetzt */
export async function speichereOssWechsel(actor: string, neu: OssWechsel): Promise<void> {
  await withActor(actor, async (tx) => {
    await ossSperre(tx);
    const { vorjahr } = await euSchwellenStand(kalenderjahr(neu.ab), tx);
    const problem = ossWechselProblem(await ladeOssWechsel(tx), neu, vorjahr.schwelle > EU_SCHWELLE);
    if (problem) throw new OssError(problem);
    if (neu.verfahren === "inland") {
      const belege = await belegeAb(tx, neu.ab);
      if (belege.length > 0) {
        throw new OssError(
          `Für Leistungen ab dem ${formatDate(neu.ab)} gibt es schon Umsätze mit der Steuer des Ziellands (${aufzaehlung(belege)}). Storniere sie zuerst.`,
        );
      }
    }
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
    const alle = await ladeOssWechsel(tx);
    const eintrag = alle.find((w) => w.ab === ab);
    if (!eintrag) return;
    const danach = alle.find((w) => w.ab > ab);
    if (eintrag.verfahren === "zielland") {
      const belege = await belegeAb(tx, ab, danach?.ab);
      if (belege.length > 0) throw new OssError(`Umsätze mit der Steuer des Ziellands beruhen darauf (${aufzaehlung(belege)}). Storniere sie zuerst.`);
      const quartal = ossQuartalKey(ossQuartalVon(ab));
      const gemeldet = (await gueltigeMeldungen(tx)).some((m) => ossQuartalKey(m) >= quartal);
      if (gemeldet) throw new OssError("Ab diesem Quartal ist schon eine Meldung als abgegeben vermerkt.");
    }
    if (danach) throw new OssError(`Entferne zuerst den Wechsel ab ${formatDate(danach.ab)}.`);
    await tx.delete(ossWechsel).where(eq(ossWechsel.ab, ab));
  });
}
