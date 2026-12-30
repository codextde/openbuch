import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status, type StatusLook } from "../../components/Status.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import {
  brecheAuftragAbFn,
  type getAuftraege,
  type getDauerauftraege,
  klaereAuftragFn,
  raeumeAuftraegeAufFn,
} from "../../server/functions/zahlungsauftraege.ts";
import type { AuftragZeile } from "../../server/modules/zahlungen/index.ts";
import { useIstInhaber } from "../rechte/use-recht.tsx";
import { auftragsartText } from "./art.ts";
import { Dauerauftraege } from "./Dauerauftraege.tsx";
import { UeberweisungenKopf } from "./Kopf.tsx";
import { AuftragSendenDialog } from "./SendenDialog.tsx";

export interface AnDieBankDaten {
  auftraege: Awaited<ReturnType<typeof getAuftraege>>;
  dauerauftraege: Awaited<ReturnType<typeof getDauerauftraege>>;
}

const STAND: Record<AuftragZeile["stand"], StatusLook> = {
  vorbereitet: { text: "Noch nicht gesendet", tone: "warn", emphasis: "notice" },
  gesendet: { text: "Wartet auf die Bank", tone: "info", pulse: true },
  abgleich: { text: "Namensabgleich offen", tone: "info" },
  tan: { text: "Freigabe offen", tone: "info" },
  angenommen: { text: "Von der Bank angenommen", tone: "ok" },
  abgelehnt: { text: "Abgelehnt", tone: "danger" },
  unklar: { text: "Unklar", tone: "danger", emphasis: "urgent" },
  abgebrochen: { text: "Abgebrochen", tone: "neutral" },
  ausgefuehrt: { text: "Ausgeführt", tone: "ok" },
  nicht_ausgefuehrt: { text: "Nicht ausgeführt", tone: "neutral" },
};

type Dialog = { art: "senden" | "klaeren" | "verwerfen"; auftrag: AuftragZeile };

/** Reiter „An die Bank“: Aufträge, die OpenBuch über FinTS sendet, und Daueraufträge */
export function AnDieBank({ data: { auftraege: a, dauerauftraege } }: { data: AnDieBankDaten }) {
  const router = useRouter();
  const verwerfen = useServerFn(brecheAuftragAbFn);
  const aufraeumen = useServerFn(raeumeAuftraegeAufFn);
  const { busy, notice, run } = useAction();
  const inhaber = useIstInhaber();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const laeuft = a.auftraege.some((x) => ["gesendet", "abgleich", "tan"].includes(x.stand));

  // Ein Ablauf, dessen Fenster zuging, bekommt nach einigen Minuten seinen endgültigen Stand
  useEffect(() => {
    if (!laeuft) return;
    aufraeumen()
      .then(({ geschlossen }) => (geschlossen > 0 ? router.invalidate() : undefined))
      .catch(() => undefined);
  }, [laeuft, aufraeumen, router]);

  const zu = () => setDialog(null);
  async function neuLaden() {
    await router.invalidate({ sync: true });
    // Wer inzwischen den nächsten Dialog geöffnet hat, behält ihn
    setDialog((jetzt) => (jetzt === dialog ? null : jetzt));
  }

  return (
    <>
      <UeberweisungenKopf />
      {!a.aktiv && (
        <section className="card" aria-label="Senden ist ausgeschaltet">
          <p style={{ margin: 0, maxWidth: 760 }}>
            OpenBuch kann Überweisungen über FinTS selbst an deine Bank senden, statt dass du eine Datei hochlädst. Das Senden ist ausgeschaltet.{" "}
            {inhaber ? (
              <>
                Du schaltest es unter <Link to="/ueberweisungen/einstellungen">Einstellungen</Link> ein.
              </>
            ) : (
              "Einschalten kann es nur ein Inhaber."
            )}
          </p>
        </section>
      )}
      <NoticeBanner notice={notice} />
      {(a.aktiv || a.auftraege.length > 0) && (
        <section className="card" aria-label="Aufträge">
          <h2 style={{ margin: 0, fontSize: 16 }}>Aufträge</h2>
          {a.auftraege.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              Noch nichts gesendet. Wähle unter <Link to="/ueberweisungen">Vorbereitet</Link> Überweisungen aus und sende sie an die Bank.
            </p>
          ) : (
            <div className="table">
              <div className="table-row head zahlung-auftrag-cols">
                <div>Angelegt</div>
                <div>Auftrag</div>
                <div>Stand</div>
                <div className="num">Betrag</div>
                <div />
              </div>
              {a.auftraege.map((auftrag) => (
                <Auftragszeile
                  key={auftrag.id}
                  auftrag={auftrag}
                  darfSenden={a.aktiv && !(auftrag.zweitePerson && auftrag.erstelltVonId === a.ich)}
                  busy={busy}
                  onAktion={(art) => setDialog({ art, auftrag })}
                />
              ))}
            </div>
          )}
        </section>
      )}
      {a.aktiv && <Dauerauftraege data={dauerauftraege} ich={a.ich} onFertig={neuLaden} />}
      {dialog?.art === "senden" && <AuftragSendenDialog auftrag={dialog.auftrag} ich={a.ich} onClose={() => void neuLaden()} />}
      {dialog?.art === "klaeren" && <KlaerenDialog auftrag={dialog.auftrag} onClose={zu} onFertig={neuLaden} />}
      {dialog?.art === "verwerfen" && (
        <ConfirmDialog
          open
          title="Auftrag verwerfen?"
          confirmLabel="Verwerfen"
          danger
          facts={[
            { label: "Empfänger", value: dialog.auftrag.empfaenger },
            { label: "Betrag", value: formatEuro(dialog.auftrag.summe), strong: true },
          ]}
          onConfirm={() =>
            void run(async () => {
              await verwerfen({ data: { id: dialog.auftrag.id } });
              await neuLaden();
            }, "Auftrag verworfen.")
          }
          onClose={() => setDialog((jetzt) => (jetzt?.art === "verwerfen" ? null : jetzt))}
        >
          <p>Gesendet ist noch nichts. Seine Überweisungen sind danach wieder offen.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function Auftragszeile({
  auftrag: a,
  darfSenden,
  busy,
  onAktion,
}: {
  auftrag: AuftragZeile;
  darfSenden: boolean;
  busy: boolean;
  onAktion: (art: Dialog["art"]) => void;
}) {
  const zurueck = a.posten.filter((p) => p.zurueck);
  const { text, ...aussehen } =
    zurueck.length > 0 && zurueck.length === a.posten.length
      ? ({ text: "Zurückgekommen", tone: "warn" } as const)
      : a.imKontoauszug && a.stand !== "unklar"
        ? ({ text: "Im Kontoauszug", tone: "ok" } as const)
        : STAND[a.stand];
  return (
    <div className="table-row zahlung-auftrag-cols">
      <div className="small">{formatDateTime(a.erstelltAm)}</div>
      <div className="zahlung-wer">
        <span className="zahlung-auftrag-wer">{a.empfaenger}</span>
        <span className="small muted">
          {auftragsartText(a)} · {a.kontoName} · Ausführung {formatDate(a.ausfuehrung)}
          {a.verschobenVon && a.stand === "vorbereitet" && ` statt ${formatDate(a.verschobenVon)}: am Tag der Freigabe`}
        </span>
        <span className="small muted">
          Vorbereitet von {a.erstelltVon || "einem gelöschten Zugang"}
          {a.freigegebenVon && ` · Freigegeben von ${a.freigegebenVon}`}
        </span>
        {a.auftragsnummer && <span className="small muted">Auftragsnummer der Bank {a.auftragsnummer}</span>}
      </div>
      <div className="zahlung-wer">
        <Status {...aussehen}>{text}</Status>
        <Bankantwort auftrag={a} />
        {zurueck.length > 0 && (
          <span className="small muted">
            {zurueck.map((p) => p.empfaenger).join(", ")}: Das Geld kam zurück. Unter <Link to="/ueberweisungen/erzeugt">Erzeugt</Link> überweist du noch
            einmal.
          </span>
        )}
        {a.posten
          .flatMap((p) => p.anders ?? [])
          .map((text) => (
            <span key={text} className="small" style={{ color: "var(--danger-ink)" }} role="note">
              {text}
            </span>
          ))}
      </div>
      <div className="num">{formatEuro(a.summe)}</div>
      <div className="actions zahlung-auftrag-knoepfe">
        {a.stand === "vorbereitet" && (
          <>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onAktion("verwerfen")}>
              Verwerfen
            </button>
            {darfSenden && (
              <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onAktion("senden")}>
                Senden …
              </button>
            )}
          </>
        )}
        {a.stand === "unklar" && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onAktion("klaeren")}>
            Klären …
          </button>
        )}
      </div>
    </div>
  );
}

/** Meldung zum Stand und die Rückmeldungen der Bank mit ihren Codes, wie sie kamen */
function Bankantwort({ auftrag: a }: { auftrag: AuftragZeile }) {
  if (a.stand === "vorbereitet") return a.zweitePerson ? <span className="small muted">Eine zweite Person gibt ihn frei.</span> : null;
  const abweichend = a.abgleich && Object.values(a.abgleich.zeilen).some((z) => z.ergebnis !== "gleich");
  const antwort = a.antworten.map(({ code, text }) => `${String(code).padStart(4, "0")} ${text}`).join(" ") || a.meldung;
  if (!antwort && !abweichend) return null;
  return (
    <span className="small muted" style={{ overflowWrap: "anywhere" }}>
      {antwort}
      {abweichend && " Der Name wich ab."}
    </span>
  );
}

/** Ein unklarer Auftrag wird nie von selbst zu etwas anderem und nie noch einmal gesendet; das entscheidet die Person */
function KlaerenDialog({ auftrag, onClose, onFertig }: { auftrag: AuftragZeile; onClose: () => void; onFertig: () => Promise<void> }) {
  const klaeren = useServerFn(klaereAuftragFn);
  const { busy, notice, run } = useAction();
  const setze = (ausgefuehrt: boolean) =>
    void run(async () => {
      await klaeren({ data: { id: auftrag.id, ausgefuehrt } });
      await onFertig();
    });
  return (
    <FormDialog open title="Hat die Bank ausgeführt?" onClose={onClose} gesperrt={busy}>
      <div className="form-dialog-message">
        <p style={{ margin: 0 }}>{auftrag.meldung}</p>
        {auftrag.art.startsWith("dauerauftrag") ? (
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>Warte mindestens 15 Minuten und hole dann unten die Daueraufträge von {auftrag.kontoName} von der Bank.</li>
            <li>Ihre Liste zeigt, ob die Bank den Auftrag übernommen hat. Danach wähle hier, was stimmt.</li>
          </ol>
        ) : (
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>
              Rufe unter <Link to="/bank">Bank</Link> die Umsätze von {auftrag.kontoName} ab, oder sieh im Online-Banking nach. Steht die Abbuchung dort, hat
              die Bank ausgeführt.
            </li>
            <li>
              „Nicht ausgeführt“ geht ab dem {formatDate(auftrag.klaerbarAb ?? auftrag.ausfuehrung)}, wenn du die Umsätze an diesem Tag oder danach abgerufen
              hast und sie keine Abbuchung zeigen, auch keine vorgemerkte. Danach sind die Überweisungen wieder offen.
            </li>
          </ol>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={() => setze(false)}>
            Nicht ausgeführt
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setze(true)}>
            Ausgeführt
          </button>
        </div>
      </div>
    </FormDialog>
  );
}
