import { formatDecimal } from "@haben/core";
import { useEffect, useState } from "react";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { useAction } from "../../../lib/use-action.ts";

/** Kantenlänge des geteilten Bilds: groß genug, damit die Banking-App den Code aus der Fotomediathek liest */
const KANTE = 800;

/** Der Code als PNG: Banking-Apps nehmen aus „Teilen“ ein Bild an, ein SVG nicht */
async function alsPng(svg: string): Promise<File> {
  const bild = new Image(KANTE, KANTE);
  bild.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await bild.decode();
  const flaeche = document.createElement("canvas");
  flaeche.width = KANTE;
  flaeche.height = KANTE;
  const stift = flaeche.getContext("2d")!;
  stift.fillStyle = "#fff";
  stift.fillRect(0, 0, KANTE, KANTE);
  stift.drawImage(bild, 0, 0, KANTE, KANTE);
  const blob = await new Promise<Blob | null>((fertig) => flaeche.toBlob(fertig, "image/png"));
  if (!blob) throw new Error("Das Bild ließ sich nicht erzeugen.");
  return new File([blob], "girocode.png", { type: "image/png" });
}

/** Am Handy lässt sich der eigene Bildschirm nicht scannen: IBAN und Betrag kopieren, den Code an die Banking-App teilen */
export function GirocodeKnoepfe({ iban, betrag, svg }: { iban: string; betrag: number; svg: string }) {
  const { busy, notice, run, setNotice } = useAction();
  // Erst im Browser bekannt; am Server fehlt der Knopf, damit die erste Anzeige dieselbe ist
  const [teilbar, setTeilbar] = useState(false);
  useEffect(() => {
    setTeilbar(navigator.canShare?.({ files: [new File([], "girocode.png", { type: "image/png" })] }) ?? false);
  }, []);
  const kopieren = (text: string, was: string) =>
    void run(async () => {
      await navigator.clipboard.writeText(text);
      setNotice({ tone: "ok", text: `${was} kopiert.` });
    });
  const teilen = () =>
    void run(async () => {
      const files = [await alsPng(svg)];
      // Abbrechen im Teilen-Menü ist kein Fehler
      await navigator.share({ files }).catch((e: unknown) => {
        if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
      });
    });
  return (
    <>
      <div className="girocode-knoepfe">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => kopieren(iban, "IBAN")}>
          IBAN kopieren
        </button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => kopieren(formatDecimal(betrag), "Betrag")}>
          Betrag kopieren
        </button>
        {teilbar && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={teilen}>
            Code teilen
          </button>
        )}
      </div>
      <NoticeBanner notice={notice} />
    </>
  );
}
