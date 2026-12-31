import type { Abschnitt } from "@haben/core";
import type { ReactNode } from "react";
import { NewTabLink } from "../NewTabLink.tsx";
import { Formular } from "../sv-meldeportal/Formular.tsx";

/** Karte mit Werten zum Abtippen im SV-Meldeportal, auf Wunsch als PDF zum Weitergeben */
export function WerteKarte({
  id,
  titel,
  formular,
  pdf,
  abschnitte,
  children,
}: {
  id: string;
  titel: string;
  formular: string;
  pdf?: string | undefined;
  abschnitte: Abschnitt[];
  children?: ReactNode;
}) {
  return (
    <section className="card stack" aria-labelledby={id}>
      <div className="karten-kopf">
        <h2 id={id} style={{ margin: 0 }}>
          {titel}
        </h2>
        {pdf && (
          <a className="btn btn-sm" href={pdf} download>
            Als PDF<span className="visually-hidden">: {titel}</span>
          </a>
        )}
      </div>
      {children}
      <p className="small muted" style={{ margin: 0 }}>
        Für das <NewTabLink href="https://www.sv-meldeportal.de">SV-Meldeportal</NewTabLink>, Bereich {formular}. OpenBuch übermittelt nichts.
      </p>
      <Formular abschnitte={abschnitte} titel="h3" />
    </section>
  );
}
