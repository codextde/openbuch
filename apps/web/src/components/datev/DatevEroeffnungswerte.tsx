import type { MouseEvent } from "react";
import { downloadFrom } from "../../lib/download.ts";
import type { useAction } from "../../lib/use-action.ts";

/** Bestände zum Jahresbeginn als eigener Stapel, wo es sie gibt (gibtEroeffnungswerte) */
export function DatevEroeffnungswerte({ year, run }: { year: number } & Pick<ReturnType<typeof useAction>, "run">) {
  function laden(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    const { href } = event.currentTarget;
    void run(() => downloadFrom(href, `EXTF_Buchungsstapel_${year}-Eroeffnungswerte.csv`));
  }
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Neu bei der Kanzlei oder zum Abstimmen:{" "}
      <a href={`/api/datev/${year}?eroeffnung=1`} onClick={laden}>
        Bestände zum Beginn von {year}
      </a>{" "}
      als eigener Stapel gegen 9000.
    </p>
  );
}
