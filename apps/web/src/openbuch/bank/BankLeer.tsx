import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import type { ImportMessage } from "../../components/BankImportMeldungen.tsx";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { NeuesKontoForm } from "../../routes/_app/-bank-konto-neu.tsx";
import type { SachkontoDaten } from "../../routes/_app/-bank-sachkonto.tsx";
import { useIstInhaber } from "../rechte/use-recht.tsx";

/** Anker, der unter Einstellungen › Bank gleich die Auswahl „Wie verbinden?“ oder „Zahlungsdienstleister hinzufügen“ öffnet */
export const VERBINDEN_ANKER = { bank: "bank-verbinden", anbieter: "anbieter-verbinden" } as const;

function Leer({ titel, text, children }: { titel: string; text: ReactNode; children?: ReactNode }) {
  return (
    <section className="card">
      <h2>{titel}</h2>
      <p className="muted" style={{ margin: 0, maxWidth: 640 }}>
        {text}
      </p>
      {children && (
        <div className="actions" style={{ marginTop: 16 }}>
          {children}
        </div>
      )}
    </section>
  );
}

/** Bankseite ohne Konto: beide Wege als Knopf, IBAN und Name stehen im Formular schon da */
export function BankOhneKonto({
  daten,
  onMessage,
}: {
  daten: SachkontoDaten & { firmenkonto: { name: string; iban: string } | null };
  onMessage: (messages: ImportMessage[]) => void;
}) {
  const inhaber = useIstInhaber();
  const navigate = useNavigate();
  const [offen, setOffen] = useState(false);
  if (!inhaber) return <Leer titel="Noch kein Konto" text="Ein Inhaber fügt das Bankkonto hinzu, danach stehen hier die Umsätze." />;
  return (
    <>
      <Leer
        titel="Noch kein Konto"
        text="Verbinde deine Bank, dann kommen die Umsätze von selbst. Oder lade Kontoauszüge bei deiner Bank herunter und importiere sie als Datei (CSV, CAMT, MT940)."
      >
        <button id="bank-datei-import" type="button" className="btn" onClick={() => setOffen(true)}>
          Mit Dateien arbeiten
        </button>
        <Link className="btn btn-primary" to="/einstellungen" search={{ bereich: "bank" }} hash={VERBINDEN_ANKER.bank}>
          Bank verbinden
        </Link>
      </Leer>
      {offen && (
        <NeuesKontoForm
          datei
          vorgabe={daten.firmenkonto}
          sachkonten={daten}
          onClose={() => setOffen(false)}
          onCreated={(id) => void navigate({ to: "/bank", search: { konto: id } })}
          onMessage={onMessage}
          onZahlungsdienstleister={() => void navigate({ to: "/einstellungen", search: { bereich: "bank" }, hash: VERBINDEN_ANKER.anbieter })}
        />
      )}
    </>
  );
}

const ABRUF_FEHLT = "Hier kommt noch nichts von selbst an. Richte den Abruf ein, danach stehen hier die Umsätze.";
const NAECHSTER: Readonly<Record<string, string>> = {
  datei: "Lade den Kontoauszug bei deiner Bank als CSV, CAMT oder MT940 herunter und importiere ihn hier. Doppelte Umsätze erkennt OpenBuch.",
  einrichten: ABRUF_FEHLT,
  verbindungen: ABRUF_FEHLT,
};

/** Der nächste Schritt aus den Aktionen des Kontos: abrufen, Datei oder Abruf einrichten; ohne eines davon die Verbindungen */
export function naechsterSchritt(punkte: readonly ActionMenuItem[]): { text: string; knopf: ActionMenuItem | null } {
  const schritt =
    punkte.find(({ key }) => ["abrufen", "amazon", "zugang", "datei", "einrichten"].includes(key)) ?? punkte.find(({ key }) => key === "verbindungen");
  const text = NAECHSTER[schritt?.key ?? "verbindungen"];
  return text ? { text, knopf: schritt ?? null } : { text: "Mit dem nächsten Abruf stehen hier die Umsätze des Kontos.", knopf: null };
}

/** Konto ohne einen einzigen Umsatz: ein Satz und der nächste Schritt statt zweier leerer Karten */
export function KontoOhneUmsatz({ punkte }: { punkte: readonly ActionMenuItem[] }) {
  const { text, knopf } = naechsterSchritt(punkte);
  return (
    <Leer titel="Noch keine Umsätze" text={text}>
      {knopf && (
        <button type="button" className="btn btn-primary" disabled={knopf.disabled} onClick={knopf.onSelect}>
          {knopf.key === "verbindungen" ? "Abruf einrichten" : knopf.label}
        </button>
      )}
    </Leer>
  );
}
