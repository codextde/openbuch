import { istOss, type KategorieAngabe, type OssBehandlung, ossDirektFehler, ossGiltAm, ossLeistungstagFehler } from "@haben/core";
import type { Tx } from "../../db/index.ts";
import { ossEinnahmen } from "../../db/openbuch/oss.ts";
import { UserError } from "../../errors.ts";
import { ladeOssWechsel } from "../stammdaten/index.ts";

/** Direkt gebuchte Zahlung mit der Steuer des Ziellands: nur, wenn sie am Tag der Leistung gilt */
export async function pruefeOssEinnahme(tx: Tx, angabe: KategorieAngabe & { kategorie: OssBehandlung }, zahlungstag: string): Promise<void> {
  const tag = angabe.oss!.leistungstag;
  const fehler = ossDirektFehler(angabe, false, ossGiltAm(await ladeOssWechsel(tx), tag)) ?? ossLeistungstagFehler(tag, zahlungstag);
  if (fehler) throw new UserError(fehler);
}

/** Land und Tag der Leistung zur Zuordnung; Behandlung und Satz stehen an ihr selbst */
export async function merkeOssEinnahme(tx: Tx, allocationId: string, { kategorie, oss }: { kategorie: string; oss?: KategorieAngabe["oss"] }): Promise<void> {
  if (istOss(kategorie) && oss) await tx.insert(ossEinnahmen).values({ allocationId, ...oss });
}
