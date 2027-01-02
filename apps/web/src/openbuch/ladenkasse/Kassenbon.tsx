import { useServerFn } from "@tanstack/react-start";
import { useCallback, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { getKassenbon, getTagesabschluss } from "../../server/functions/ladenkasse.ts";
import type { Bonansicht } from "./daten.ts";

export const qrBild = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

type Zeile = Bonansicht["zeilen"][number];

/** Was auf 80 mm breitem Papier steht: ein Beleg oder ein Tagesabschluss */
interface Blatt {
  titel: string;
  zeilen: readonly Zeile[];
}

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

function Bonblatt({ blatt: { titel, zeilen } }: { blatt: Blatt }) {
  return (
    <article className="lk-bon" aria-label={titel}>
      {mitSchluessel(zeilen).map(({ zeile, key }) => (
        <Bonzeile key={key} zeile={zeile} />
      ))}
    </article>
  );
}

const alsBlatt = (bon: Bonansicht): Blatt => ({ titel: `Beleg ${bon.nummer}`, zeilen: bon.zeilen });

/** Der Beleg, Zeile für Zeile wie im PDF (kassenbonZeilen) */
export const Kassenbon = ({ bon }: { bon: Bonansicht }) => <Bonblatt blatt={alsBlatt(bon)} />;

/**
 * Druckt über den Druckdialog des Browsers. Auf dem Papier steht nur das Blatt: Beim Drucken blendet ladenkasse.css alles
 * andere aus. `druck` gehört irgendwo in die Seite.
 */
function useBlattdruck(lade: (id: string) => Promise<Blatt>) {
  const [blatt, setBlatt] = useState<Blatt | null>(null);
  const papier = useRef<HTMLDivElement>(null);
  const drucke = useCallback(
    async (id: string) => {
      const geladen = await lade(id);
      flushSync(() => setBlatt(geladen));
      // Ohne das Warten fehlte beim ersten Druck der QR-Code
      await Promise.all([...(papier.current?.querySelectorAll("img") ?? [])].map((bild) => bild.decode()));
      window.print();
    },
    [lade],
  );
  return {
    drucke,
    druck:
      blatt &&
      createPortal(
        <div ref={papier} className="lk-bon-druck">
          <Bonblatt blatt={blatt} />
        </div>,
        document.body,
      ),
  };
}

export function useBondruck() {
  const lade = useServerFn(getKassenbon);
  return useBlattdruck(useCallback(async (id) => alsBlatt(await lade({ data: id })), [lade]));
}

export function useAbschlussdruck() {
  const lade = useServerFn(getTagesabschluss);
  return useBlattdruck(useCallback((id) => lade({ data: id }), [lade]));
}
