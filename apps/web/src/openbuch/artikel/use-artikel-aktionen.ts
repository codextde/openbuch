import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { archiveArticles, removeArticles } from "../../server/functions/articles.ts";
import type { Artikel } from "./ArtikelListe.tsx";

export const anzahlArtikel = (n: number) => `${n.toLocaleString("de-DE")} Artikel`;

/** Was nach dem Löschen zu sagen ist: Artikel, die irgendwo stehen, bleiben */
export function loeschErgebnis({ geloescht, benutzt }: { geloescht: number; benutzt: number }): string {
  const bleiben = benutzt === 1 ? "steht auf Belegen oder in Vorlagen und bleibt" : "stehen auf Belegen oder in Vorlagen und bleiben";
  return [
    geloescht > 0 && `${anzahlArtikel(geloescht)} gelöscht.`,
    benutzt > 0 && `${anzahlArtikel(benutzt)} ${bleiben}. Archiviere, was du nicht mehr anbietest.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Auswahl in der Liste, Archivieren und Löschen, einzeln und für viele; danach ist nichts mehr ausgewählt */
export function useArtikelAktionen() {
  const router = useRouter();
  const archivieren = useServerFn(archiveArticles);
  const entfernen = useServerFn(removeArticles);
  const action = useAction();
  const [gewaehlt, setGewaehlt] = useState<ReadonlySet<string>>(new Set());
  const [zuLoeschen, setZuLoeschen] = useState<Artikel[] | null>(null);
  const danach = async () => {
    setGewaehlt(new Set());
    await router.invalidate();
  };
  return {
    ...action,
    gewaehlt,
    setGewaehlt,
    zuLoeschen,
    setZuLoeschen,
    archivieren: (artikel: Artikel[], archived: boolean) =>
      action.run(async () => {
        await archivieren({ data: { ids: artikel.map((a) => a.id), archived } });
        await danach();
        const wer = artikel.length === 1 ? "Artikel" : anzahlArtikel(artikel.length);
        action.setNotice({ tone: "ok", fokus: true, text: `${wer} ${archived ? "archiviert" : "wieder aktiv"}.` });
      }),
    loeschen: (artikel: Artikel[]) =>
      action.run(async () => {
        const ergebnis = await entfernen({ data: { ids: artikel.map((a) => a.id) } });
        await danach();
        action.setNotice({ tone: ergebnis.benutzt ? "info" : "ok", fokus: true, text: loeschErgebnis(ergebnis) });
      }),
  };
}
export type ArtikelAktionen = ReturnType<typeof useArtikelAktionen>;
