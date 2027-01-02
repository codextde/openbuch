import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { useAction } from "../../lib/use-action.ts";
import { connectDatev, type getDatevVerbindung } from "../../server/functions/datev-verbindung.ts";
import { AnmeldeFelder } from "../anmeldung/AnmeldeFelder.tsx";
import { DIENST } from "./begriffe.ts";

export type Verbindungsstand = Awaited<ReturnType<typeof getDatevVerbindung>>;

const DIENSTE = [
  { value: "buchungen", label: DIENST.buchungen },
  { value: "belege", label: DIENST.belege },
] as const;

/** Client-ID und Schlüssel eintragen, Dienst wählen und zur Anmeldeseite von DATEV gehen */
export function VerbindungFormular({ stand }: { stand: Verbindungsstand }) {
  const verbinden = useServerFn(connectDatev);
  const { busy, notice, run } = useAction();
  const [dienst, setDienst] = useState(stand.dienst);
  const [nummern, setNummern] = useState({ beraterNr: "", mandantNr: "" });
  const sandbox = stand.umgebung === "sandbox";
  return (
    <div className="stack">
      <AnmeldeFelder
        stand={{ ...stand, tenant: "" }}
        redirectUrl={stand.redirectUrl}
        knopf="Mit DATEV verbinden"
        busy={busy}
        onAnmelden={({ clientId, clientSecret }) =>
          void run(async () => {
            const { url } = await verbinden({ data: { umgebung: stand.umgebung, clientId, clientSecret, dienst, steuer: stand.steuer, ...nummern } });
            window.location.assign(url);
          })
        }
      >
        <ol className="small" style={{ margin: 0, paddingInlineStart: 20 }}>
          <li>
            Leg im <NewTabLink href="https://developer.datev.de">Entwicklerportal von DATEV</NewTabLink> eine App vom Typ „Confidential“ mit dieser
            Weiterleitungsadresse an.
          </li>
          <li>{sandbox ? "Trag Client-ID und Clientschlüssel der Testumgebung ein." : "Trag Client-ID und Clientschlüssel der freigegebenen App ein."}</li>
          <li>
            {sandbox
              ? "Melde dich bei DATEV mit Benutzername und Passwort der Testumgebung an. Beides steht bei deiner App im Entwicklerportal."
              : "Melde dich bei DATEV mit SmartLogin, SmartCard oder mIDentity an. Das Medium und die Rechte vergibt die Kanzlei."}
          </li>
        </ol>
        <Optionsfelder label="Was geht an DATEV?" options={DIENSTE} value={dienst} onChange={setDienst} />
        {sandbox ? (
          <div className="form-row cols-2">
            <Field label="Beraternummer des Testmandanten" hint="DATEV nennt sie im Entwicklerportal">
              {(control) => (
                <input {...control} inputMode="numeric" value={nummern.beraterNr} onChange={(e) => setNummern({ ...nummern, beraterNr: e.target.value })} />
              )}
            </Field>
            <Field label="Mandantennummer des Testmandanten">
              {(control) => (
                <input {...control} inputMode="numeric" value={nummern.mandantNr} onChange={(e) => setNummern({ ...nummern, mandantNr: e.target.value })} />
              )}
            </Field>
          </div>
        ) : (
          <FirmenNummern firma={stand.firma} />
        )}
      </AnmeldeFelder>
      <NoticeBanner notice={notice} />
    </div>
  );
}

const FirmenNummern = ({ firma }: Pick<Verbindungsstand, "firma">) => (
  <p className="small" style={{ margin: 0 }}>
    {firma.beraterNr && firma.mandantNr
      ? `Verbunden wird Beraternummer ${firma.beraterNr}, Mandant ${firma.mandantNr}. Sie stehen unter `
      : "Die Berater- und die Mandantennummer fehlen noch. Trag sie ein unter "}
    <Link to="/einstellungen" search={{ bereich: "export" }}>
      Einstellungen › Export
    </Link>
    .
  </p>
);
