import { formatEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { legeAuftraegeAnFn } from "../../server/functions/zahlungsauftraege.ts";
import type { AuftragPosten, AuftragZeile } from "../../server/modules/zahlungen/index.ts";
import { FrischAnmelden } from "./FrischAnmelden.tsx";
import { Postenliste } from "./Postenliste.tsx";
import { Sendeablauf, useSendeablauf } from "./Sendeablauf.tsx";

export interface Sendeauswahl {
  bankAccountId: string;
  executionDate: string;
  terminJeZahlung: boolean;
  trotzdem: boolean;
  /** IBAN und Betrag gehen mit: Der Server sendet nur, was hier zu sehen war */
  items: { key: string; skonto: boolean; iban: string; betrag: number }[];
}

/** Letzte Übersicht vor dem Senden mit Echtzeit und Verzicht auf den Namensabgleich, danach die Schritte mit der Bank */
export function SendenDialog({
  auswahl,
  posten,
  kontoName,
  arten,
  heute,
  ich,
  onClose,
}: {
  auswahl: Sendeauswahl;
  posten: readonly AuftragPosten[];
  kontoName: string;
  arten: readonly string[];
  heute: string;
  ich: string;
  /** `angelegt`: Die Aufträge gibt es, die Liste dahinter ist veraltet */
  onClose: (angelegt: boolean) => void;
}) {
  const anlegen = useServerFn(legeAuftraegeAnFn);
  const { busy, notice, run } = useAction();
  const ablauf = useSendeablauf(ich);
  const [schluessel] = useState(() => crypto.randomUUID());
  const [echtzeit, setEchtzeit] = useState(false);
  const [ohneAbgleich, setOhneAbgleich] = useState(false);
  const anzahl = auswahl.items.length;
  const angelegt = ablauf.auftraege.length > 0;
  const beschaeftigt = busy || ablauf.bank.busy;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (beschaeftigt) return;
    const starten = () =>
      run(async () => {
        const auftraege = await anlegen({ data: { ...auswahl, schluessel, echtzeit, ohneAbgleich } });
        await ablauf.beginnen(auftraege);
      });
    void run(() => ablauf.anmeldung.mitAnmeldung(starten));
  }

  return (
    <FormDialog open title="An die Bank senden" onClose={() => onClose(angelegt)} gesperrt={beschaeftigt || ablauf.bank.schritt !== null}>
      {angelegt ? (
        <Sendeablauf ablauf={ablauf} onFertig={() => onClose(true)} />
      ) : ablauf.anmeldung.stand ? (
        <FrischAnmelden anmeldung={ablauf.anmeldung} stand={ablauf.anmeldung.stand} />
      ) : (
        <form noValidate onSubmit={nachPruefung(onSubmit)} aria-label="An die Bank senden">
          <div className="zahlung-auftrag">
            <div className="zahlung-auftrag-summe">
              <strong>{formatEuro(posten.reduce((summe, p) => summe + p.betrag, 0))}</strong>
              <span className="small muted">
                {anzahl} Überweisung{anzahl === 1 ? "" : "en"}
              </span>
            </div>
            <span className="small muted">
              {kontoName} · {ausfuehrungText(auswahl, echtzeit, heute)}
            </span>
            <Postenliste posten={posten} />
          </div>
          {arten.includes(anzahl > 1 ? "sammler_echtzeit" : "echtzeit") && (
            <label className="checkbox">
              <input type="checkbox" checked={echtzeit} onChange={(e) => setEchtzeit(e.target.checked)} />
              <span>
                Als Echtzeitüberweisung
                <span className="field-hint" style={{ display: "block" }}>
                  Sofort beim Empfänger, auch nachts und am Wochenende. Zurückholen lässt sie sich nicht.
                </span>
              </span>
            </label>
          )}
          {anzahl > 1 && (
            <label className="checkbox">
              <input type="checkbox" checked={ohneAbgleich} onChange={(e) => setOhneAbgleich(e.target.checked)} />
              <span>
                Ohne Namensabgleich
                <span className="field-hint" style={{ display: "block" }}>
                  Die Bank prüft dann nicht, ob Name und IBAN zusammenpassen. Geht Geld an den Falschen, haftet sie nicht. Nicht jede Bank erlaubt das.
                </span>
              </span>
            </label>
          )}
          <p className="small muted" style={{ margin: 0 }}>
            Danach fragt deine Bank nach PIN und Freigabe. Lade für diese Überweisungen keine Datei mehr hoch.
          </p>
          <NoticeBanner notice={notice} />
          <div className="actions">
            <button type="button" className="btn" disabled={beschaeftigt} onClick={() => onClose(false)}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn-primary" disabled={beschaeftigt}>
              {beschaeftigt ? "Verbinde …" : "Jetzt senden"}
            </button>
          </div>
        </form>
      )}
    </FormDialog>
  );
}

function ausfuehrungText({ terminJeZahlung, executionDate }: Sendeauswahl, echtzeit: boolean, heute: string): string {
  if (echtzeit) return "sofort";
  if (terminJeZahlung) return "jede an ihrem Termin";
  return executionDate === heute ? "heute" : `am ${formatDate(executionDate)}`;
}

/** Sendet einen schon angelegten Auftrag, etwa als zweite Person oder nach einem Netzfehler */
export function AuftragSendenDialog({ auftrag, ich, onClose }: { auftrag: AuftragZeile; ich: string; onClose: () => void }) {
  const ablauf = useSendeablauf(ich, [auftrag]);
  return (
    <FormDialog open title="An die Bank senden" onClose={onClose} gesperrt={ablauf.bank.busy || ablauf.bank.schritt !== null}>
      <Sendeablauf ablauf={ablauf} onFertig={onClose} />
    </FormDialog>
  );
}
