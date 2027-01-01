import { useServerFn } from "@tanstack/react-start";
import { useCallback, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { getKassenbon } from "../../server/functions/ladenkasse.ts";
import type { Bonansicht } from "./daten.ts";

export const qrBild = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

type Zeile = Bonansicht["zeilen"][number];

/** Zwei gleiche Zeilen kommen auf einem Beleg vor, etwa zweimal „TEST, kein Beleg“ */
const mitSchluessel = (zeilen: readonly Zeile[]) => zeilen.map((zeile, i) => ({ zeile, key: `${i}:${zeile.art}` }));

function Bonzeile({ zeile }: { zeile: Zeile }) {
  if (zeile.art === "strich") return <hr />;
  if (zeile.art === "qr") return <img className="lk-bon-qr" src={qrBild(zeile.svg)} alt="QR-Code mit den Angaben der TSE" />;
  if (zeile.art === "paar")
    return (
      <div className="lk-bon-paar" data-stil={zeile.stil}>
        <span>{zeile.links}</span>
        <span>{zeile.rechts}</span>
      </div>
    );
  return <p data-stil={zeile.stil}>{zeile.text}</p>;
}

/** Der Beleg, Zeile für Zeile wie im PDF (kassenbonZeilen) */
export function Kassenbon({ bon }: { bon: Bonansicht }) {
  return (
    <article className="lk-bon" aria-label={`Beleg ${bon.nummer}`}>
      {mitSchluessel(bon.zeilen).map(({ zeile, key }) => (
        <Bonzeile key={key} zeile={zeile} />
      ))}
    </article>
  );
}

/**
 * Druckt einen Beleg über den Druckdialog des Browsers. Auf dem Papier steht nur er: Beim Drucken blendet ladenkasse.css
 * alles andere aus. `druck` gehört irgendwo in die Seite.
 */
export function useBondruck() {
  const [bon, setBon] = useState<Bonansicht | null>(null);
  const papier = useRef<HTMLDivElement>(null);
  const lade = useServerFn(getKassenbon);
  const drucke = useCallback(
    async (id: string) => {
      const geladen = await lade({ data: id });
      flushSync(() => setBon(geladen));
      // Ohne das Warten fehlte beim ersten Druck der QR-Code
      await Promise.all([...(papier.current?.querySelectorAll("img") ?? [])].map((bild) => bild.decode()));
      window.print();
    },
    [lade],
  );
  return {
    drucke,
    druck:
      bon &&
      createPortal(
        <div ref={papier} className="lk-bon-druck">
          <Kassenbon bon={bon} />
        </div>,
        document.body,
      ),
  };
}
