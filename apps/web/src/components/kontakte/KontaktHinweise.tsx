import { DUBLETTEN_GRUND } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import type { holeKontaktHinweise } from "../../server/functions/kontakte-liste.ts";

type Hinweise = Awaited<ReturnType<typeof holeKontaktHinweise>>;

/** Über der Kontaktseite: worin der Kontakt aufgegangen ist oder welcher ihm so gleicht, dass es derselbe sein dürfte */
export function KontaktHinweise({ id, aufgegangenIn, dubletten }: Hinweise & { id: string }) {
  const pflegt = useRecht("kontakte");
  if (aufgegangenIn)
    return (
      <div className="banner banner-info">
        Zusammengeführt mit{" "}
        <Link to="/kontakte/$id" params={{ id: aufgegangenIn.id }}>
          {aufgegangenIn.name}
        </Link>
        . Dort stehen auch die Belege dieses Kontakts.
      </div>
    );
  if (dubletten.length === 0 || !pflegt) return null;
  return (
    <div className="banner banner-info">
      {dubletten.map((d) => (
        <div key={d.id}>
          Vielleicht doppelt:{" "}
          <Link to="/kontakte/zusammenfuehren" search={{ a: id, b: d.id }}>
            {d.name} vergleichen
          </Link>{" "}
          ({d.gruende.map((grund) => DUBLETTEN_GRUND[grund]).join(", ")})
        </div>
      ))}
    </div>
  );
}
