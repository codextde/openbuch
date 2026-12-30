import { currentYear, isKapitalgesellschaft } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { z } from "zod/mini";
import { JahrAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { ERSTES_JAHR, LETZTES_JAHR, naheJahre } from "../../lib/jahre.ts";
import { land } from "../../lib/land.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { Dienstwagen } from "../../openbuch/arbeitsweg/Dienstwagen.tsx";
import { FahrzeugWege } from "../../openbuch/arbeitsweg/FahrzeugWege.tsx";
import { RechtLink } from "../../openbuch/rechte/use-recht.tsx";
import { getArbeitsweg } from "../../server/functions/arbeitsweg.ts";
import styles from "../../styles/arbeitsweg.css?url";

/** Wege zwischen Wohnung und Betriebsstätte mit einem betrieblichen Fahrzeug (docs/anlagen-arbeitsweg.md) */
export const Route = createFileRoute("/_app/arbeitsweg")({
  /** `dienstwagen` zeigt den Rechner für Beschäftigte; in GmbH, UG und eG steht er immer da */
  validateSearch: z.object({
    jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
    dienstwagen: z.optional(z.literal(1)),
  }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr ?? currentYear() }),
  loader: ({ deps }) => getArbeitsweg({ data: deps.jahr }),
  head: () => ({ meta: [{ title: tabTitel("Wege zur Betriebsstätte") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ArbeitswegPage,
});

function ArbeitswegPage() {
  const { rechtsform } = Route.useRouteContext();
  const { dienstwagen } = Route.useSearch();
  return dienstwagen || isKapitalgesellschaft(rechtsform) ? <Rechner /> : <Wege />;
}

const Kopf = ({ titel, children }: { titel: string; children?: ReactNode }) => (
  <div className="page-head">
    <div>
      <div className="eyebrow">{menueGruppe("/anlagen")}</div>
      <h1>{titel}</h1>
    </div>
    {children && <div className="actions">{children}</div>}
  </div>
);

function Rechner() {
  return (
    <>
      <Kopf titel="Dienstwagen" />
      <Dienstwagen />
    </>
  );
}

function Wege() {
  const { jahr, today, fahrzeuge } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  const ziel = (j: number) => ({ to: "/arbeitsweg" as const, search: { jahr: j } });
  return (
    <>
      <Kopf titel={`Wege zur Betriebsstätte ${jahr}`}>
        <Zeitraumwahl
          label="Jahr wählen"
          zurueck={jahr > ERSTES_JAHR ? { label: `Vorjahr ${jahr - 1}`, link: ziel(jahr - 1) } : null}
          vor={jahr < LETZTES_JAHR ? { label: `Folgejahr ${jahr + 1}`, link: ziel(jahr + 1) } : null}
        >
          <JahrAuswahl jahr={jahr} jahre={naheJahre(jahr)} onWahl={(j) => void navigate(ziel(j))} />
        </Zeitraumwahl>
      </Kopf>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Fährst du mit einem Auto des Betriebs von zu Hause zur Betriebsstätte, zählt davon nur die Entfernungspauschale als Ausgabe. Trag Strecke und Tage ein,
        den Rest rechnet OpenBuch.
        {land.entfernungspauschale && (
          <>
            {" "}
            Wege mit deinem eigenen Auto gehören zu den{" "}
            <Link to="/pauschalen" search={{ jahr }}>
              Pauschalen
            </Link>
            .
          </>
        )}
      </p>
      <div className="stack" style={{ gap: 16 }}>
        {fahrzeuge.length === 0 ? <OhneFahrzeug jahr={jahr} /> : fahrzeuge.map((f) => <FahrzeugWege key={`${f.id}-${jahr}`} jahr={jahr} heute={today} f={f} />)}
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Fährt ein Mitarbeiter den Wagen, ist das Arbeitslohn:{" "}
        <Link to="/arbeitsweg" search={{ dienstwagen: 1 }}>
          Dienstwagen berechnen
        </Link>
      </p>
    </>
  );
}

function OhneFahrzeug({ jahr }: { jahr: number }) {
  return (
    <section className="card stack" aria-label="Fahrzeuge">
      <p className="muted" style={{ margin: 0 }}>
        {jahr} gehört kein Auto zum Betrieb. Ein gekauftes steht unter Anlagen als „Fahrzeug“, ein geleastes darunter; nutzt du es höchstens zur Hälfte
        betrieblich, reicht ein betriebliches Fahrzeug im Fahrtenbuch.
      </p>
      <div className="actions">
        <RechtLink to="/anlagen" className="btn">
          Zu den Anlagen
        </RechtLink>
        <RechtLink to="/fahrtenbuch" className="btn">
          Zum Fahrtenbuch
        </RechtLink>
      </div>
    </section>
  );
}
