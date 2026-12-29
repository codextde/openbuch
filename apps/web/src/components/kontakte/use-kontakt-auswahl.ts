import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { saveBase64File } from "../../lib/download.ts";
import { useAction } from "../../lib/use-action.ts";
import { exportiereKontakte, sammelaktionFn } from "../../server/functions/kontakte-liste.ts";

type Sammelaktion = Parameters<typeof sammelaktionFn>[0]["data"]["aktion"];
export type Ausgelassen = Awaited<ReturnType<typeof sammelaktionFn>>["ausgelassen"];
export type ExportFormat = "csv" | "vcf";

const kontakte = (anzahl: number) => (anzahl === 1 ? "1 Kontakt" : `${anzahl} Kontakte`);

const ERLEDIGT: Record<Sammelaktion["art"], string> = {
  archivieren: "archiviert",
  wiederherstellen: "wiederhergestellt",
  loeschen: "gelöscht",
  tagsHinzufuegen: "geändert",
  tagsEntfernen: "geändert",
  zahlungsziel: "geändert",
};

/** Kontakte als Datei speichern; ohne `ids` alle */
export function useKontaktExport() {
  const holen = useServerFn(exportiereKontakte);
  return async (format: ExportFormat, ids: string[] | null) =>
    saveBase64File(await holen({ data: { format, ids } }), format === "csv" ? "text/csv;charset=utf-8" : "text/vcard;charset=utf-8");
}

/**
 * Auswahl in der Kontaktliste. Gewählt bleibt nur, was die Liste gerade zeigt: Ein anderer Filter nimmt der Auswahl, was
 * man nicht mehr sieht.
 */
export function useKontaktAuswahl(sichtbar: readonly { id: string }[]) {
  const router = useRouter();
  const senden = useServerFn(sammelaktionFn);
  const speichern = useKontaktExport();
  const { busy, notice, setNotice, run } = useAction();
  const [an, setAn] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<ReadonlySet<string>>(new Set());
  const [ausgelassen, setAusgelassen] = useState<Ausgelassen>([]);
  const ids = sichtbar.map(({ id }) => id).filter((id) => gewaehlt.has(id));

  function schalten(neu: boolean) {
    setAn(neu);
    setGewaehlt(new Set());
    setAusgelassen([]);
    setNotice(null);
  }

  function ausfuehren(aktion: Sammelaktion): Promise<boolean> {
    setAusgelassen([]);
    return run(async () => {
      const ergebnis = await senden({ data: { ids, aktion } });
      await router.invalidate({ sync: true });
      setAusgelassen(ergebnis.ausgelassen);
      setNotice({ tone: ergebnis.geaendert > 0 ? "ok" : "info", text: `${kontakte(ergebnis.geaendert)} ${ERLEDIGT[aktion.art]}.` });
    });
  }

  return {
    an,
    ids,
    busy,
    notice,
    ausgelassen,
    schalten,
    umschalten: (id: string) => setGewaehlt((alt) => (alt.has(id) ? new Set([...alt].filter((eine) => eine !== id)) : new Set([...alt, id]))),
    alle: (ja: boolean) => setGewaehlt(new Set(ja ? sichtbar.map(({ id }) => id) : [])),
    ausfuehren,
    exportieren: (format: ExportFormat, welche: string[] | null) => void run(() => speichern(format, welche)),
  };
}

export type KontaktAuswahl = ReturnType<typeof useKontaktAuswahl>;
