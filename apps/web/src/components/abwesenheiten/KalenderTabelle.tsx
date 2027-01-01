import { ABWESENHEITSARTEN } from "@haben/core";
import type { ReactNode } from "react";
import { formatDate } from "../../lib/format.ts";
import { ScrollBox } from "../ScrollTable.tsx";
import type { Zelle } from "./kalender.ts";

export interface KalenderZeile {
  key: string;
  kopf: ReactNode;
  /** Höchstens 31 Tage; ein Tag, den es im Monat nicht gibt, ist null */
  zellen: (Zelle | null)[];
  ende?: ReactNode;
}

/** Tage nebeneinander, je Zeile eine Person oder ein Monat */
export function KalenderTabelle({ label, kopf, zeilen, ende }: { label: string; kopf: string; zeilen: KalenderZeile[]; ende?: string }) {
  const tage = Math.max(...zeilen.map((z) => z.zellen.length), 28);
  return (
    <ScrollBox label={label}>
      <table className="abwesend-kalender" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">{kopf}</th>
            {Array.from({ length: tage }, (_, i) => (
              <th key={i} scope="col" className="kalendertag">
                {i + 1}
              </th>
            ))}
            {ende && (
              <th scope="col" className="num">
                {ende}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {zeilen.map((z) => (
            <tr key={z.key}>
              <th scope="row">{z.kopf}</th>
              {Array.from({ length: tage }, (_, i) => {
                const tag = z.zellen[i];
                if (!tag) return <td key={i} className="kalendertag" />;
                return (
                  <td key={i} className="kalendertag" data-ton={tag.ton} title={tag.text ? `${formatDate(tag.tag)}: ${tag.text}` : undefined}>
                    <span aria-hidden="true">{tag.kurz}</span>
                    {tag.text && <span className="visually-hidden">{tag.text}</span>}
                  </td>
                );
              })}
              {ende && <td className="num">{z.ende}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollBox>
  );
}

/** Kürzel in Worten; nur die, die es gibt */
export function Legende({ arten }: { arten: readonly (keyof typeof ABWESENHEITSARTEN)[] }) {
  const kuerzel = new Map([...new Set(arten)].map((a) => [ABWESENHEITSARTEN[a].kurz, ABWESENHEITSARTEN[a].label]));
  return (
    <p className="small muted" style={{ margin: 0 }}>
      {[...kuerzel].map(([kurz, label]) => `${kurz} ${label}`).join(" · ")}
      {kuerzel.size > 0 && " · "}
      <span className="abwesend-muster" data-ton="feiertag" aria-hidden="true" /> Feiertag{" "}
      <span className="abwesend-muster" data-ton="frei" aria-hidden="true" /> kein Arbeitstag
    </p>
  );
}
