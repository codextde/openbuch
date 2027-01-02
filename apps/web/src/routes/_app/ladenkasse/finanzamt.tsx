import { createFileRoute, Link } from "@tanstack/react-router";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { Ausfallliste, NebenDerKasse, Pruefungsexport } from "../../../openbuch/ladenkasse/Pruefungsexport.tsx";
import { Mitteilung } from "../../../openbuch/ladenkasse/Mitteilung.tsx";
import { getKassenpruefung } from "../../../server/functions/ladenkasse.ts";
import { getKassenmitteilung } from "../../../server/functions/ladenkasse-einrichten.ts";
import tabellen from "../../../styles/auswertungen.css?url";
import styles from "../../../styles/ladenkasse.css?url";

/** Was die Ladenkasse dem Finanzamt schuldet: die Mitteilung in Mein ELSTER und der Export für eine Prüfung */
export const Route = createFileRoute("/_app/ladenkasse/finanzamt")({
  loader: async () => {
    const [pruefung, mitteilung] = await Promise.all([getKassenpruefung(), getKassenmitteilung()]);
    return { pruefung, mitteilung };
  },
  head: () => ({ meta: [{ title: tabTitel("Ladenkasse für das Finanzamt") }], links: [tabellen, styles].map((href) => ({ rel: "stylesheet", href })) }),
  component: FinanzamtSeite,
});

function FinanzamtSeite() {
  const { pruefung, mitteilung } = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/ladenkasse">Ladenkasse</Link>
          </div>
          <h1>Für das Finanzamt</h1>
        </div>
      </div>
      <Mitteilung daten={mitteilung} />
      <Pruefungsexport kassen={pruefung.kassen} />
      <Ausfallliste ausfaelle={pruefung.ausfaelle} />
      <NebenDerKasse daneben={pruefung.daneben} />
    </>
  );
}
