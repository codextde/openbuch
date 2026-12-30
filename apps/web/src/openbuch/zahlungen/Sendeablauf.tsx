import { formatEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { formatDate } from "../../lib/format.ts";
import { brecheAuftragAbFn, sendeAuftragFn, uebernehmeBankNamenFn } from "../../server/functions/zahlungsauftraege.ts";
import type { AuftragZeile } from "../../server/modules/zahlungen/index.ts";
import { AuftragSchritt, Namensabgleich } from "./AuftragSchritt.tsx";
import { auftragsartText, planText } from "./art.ts";
import { FrischAnmelden, useFrischeAnmeldung } from "./FrischAnmelden.tsx";
import { Postenliste } from "./Postenliste.tsx";
import { type Ende, useBankdialog } from "./use-bankdialog.ts";

type Ergebnis = Extract<Ende, { art: "fertig" }>;

const LAUT: Record<Ergebnis["stand"], { klasse: string; titel: string }> = {
  angenommen: { klasse: "banner banner-ok", titel: "Die Bank hat den Auftrag angenommen." },
  abgelehnt: { klasse: "banner banner-danger", titel: "Die Bank führt den Auftrag nicht aus." },
  unklar: { klasse: "banner banner-warn", titel: "Unklar, ob die Bank ausführt." },
  vorbereitet: { klasse: "banner banner-warn", titel: "Nicht gesendet." },
};

/** Sendet angelegte Aufträge nacheinander, einen je Ausführungstag; jeder beginnt mit einem Klick von `ich` */
export function useSendeablauf(ich: string, anfang: AuftragZeile[] = []) {
  const senden = useServerFn(sendeAuftragFn);
  const verwerfen = useServerFn(brecheAuftragAbFn);
  const uebernehmen = useServerFn(uebernehmeBankNamenFn);
  const [auftraege, setAuftraege] = useState(anfang);
  const [stelle, setStelle] = useState(0);
  const [ergebnis, setErgebnis] = useState<Ergebnis | null>(null);
  const bank = useBankdialog((ende) => {
    if (ende.art === "fertig") setErgebnis(ende);
  });
  const anmeldung = useFrischeAnmeldung();
  const auftrag = auftraege[stelle] ?? null;

  async function beginnen(liste: AuftragZeile[], ab = 0) {
    setAuftraege(liste);
    setStelle(ab);
    setErgebnis(null);
    const { id, zweitePerson, erstelltVonId } = liste[ab]!;
    if (zweitePerson && erstelltVonId === ich) return;
    await bank.run(() => anmeldung.mitAnmeldung(() => bank.starten(() => senden({ data: { id } }))));
  }

  return {
    auftraege,
    auftrag,
    stelle,
    ergebnis,
    bank,
    anmeldung,
    /** Den gezeigten Auftrag gibt jemand anderes frei */
    zweite: auftrag?.zweitePerson === true && auftrag.erstelltVonId === ich,
    beginnen,
    abbrechen: () =>
      bank.run(async () => {
        const vorgang = bank.schritt?.vorgang;
        bank.vergessen();
        const { unklar } = await verwerfen({ data: { id: auftrag!.id, ...(vorgang ? { vorgang } : {}) } });
        setErgebnis({
          art: "fertig",
          stand: unklar ? "unklar" : "abgelehnt",
          meldung: unklar
            ? "Der Auftrag wartet bei der Bank auf deine Freigabe in ihrer App. Stimme dort nicht mehr zu und kläre ihn später unter „An die Bank“."
            : "Du hast abgebrochen. Die Überweisungen sind wieder offen.",
          abgleich: null,
        });
      }),
    /** Der Name der Bank gilt ab jetzt; der eingereichte Auftrag lässt sich nicht ändern und fällt weg */
    nameUebernehmen: (endToEndId: string) =>
      bank.run(async () => {
        await uebernehmen({ data: { id: auftrag!.id, endToEndId, vorgang: bank.schritt!.vorgang } });
        bank.vergessen();
        setErgebnis({
          art: "fertig",
          stand: "vorbereitet",
          meldung: "Der Name ist übernommen. Wähle die Überweisung unter „Vorbereitet“ aus und sende sie neu.",
          abgleich: null,
        });
      }),
  };
}

type Ablauf = ReturnType<typeof useSendeablauf>;

/** Inhalt des Dialogs, sobald die Aufträge angelegt sind */
export function Sendeablauf({ ablauf, onFertig }: { ablauf: Ablauf; onFertig: () => void }) {
  const { auftraege, auftrag, stelle, bank, anmeldung } = ablauf;
  if (!auftrag) return null;
  if (anmeldung.stand) return <FrischAnmelden anmeldung={anmeldung} stand={anmeldung.stand} />;
  const { schritt } = bank;
  const kopf = <Auftragskopf auftrag={auftrag} titel={auftraege.length > 1 ? `Auftrag ${stelle + 1} von ${auftraege.length}` : null} />;
  if (!schritt) return <Ergebnisanzeige kopf={kopf} ablauf={ablauf} onFertig={onFertig} />;
  return (
    <AuftragSchritt
      key={schritt.vorgang}
      kopf={kopf}
      schritt={schritt}
      dialog={bank}
      onAbbrechen={() => void ablauf.abbrechen()}
      onUebernehmen={(id) => void ablauf.nameUebernehmen(id)}
    />
  );
}

/** Vor dem ersten Schritt, nach einem Fehler und am Ende: was gilt und wie es weitergeht */
function Ergebnisanzeige({ kopf, ablauf, onFertig }: { kopf: ReactNode; ablauf: Ablauf; onFertig: () => void }) {
  const { auftraege, stelle, ergebnis, bank, zweite } = ablauf;
  const { busy } = bank;
  const erledigt = ergebnis !== null || zweite;
  const weitere = auftraege.length - stelle - 1;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!erledigt) void ablauf.beginnen(auftraege, stelle);
    else if (weitere > 0) void ablauf.beginnen(auftraege, stelle + 1);
    else onFertig();
  }

  return (
    <form noValidate onSubmit={nachPruefung(onSubmit)} aria-label="An die Bank senden">
      {kopf}
      {ergebnis && (
        <div className={LAUT[ergebnis.stand].klasse} role="status">
          <strong>{LAUT[ergebnis.stand].titel}</strong> <span style={{ whiteSpace: "pre-line" }}>{ergebnis.meldung}</span>
          {ergebnis.stand === "unklar" && " Sende die Überweisung nicht noch einmal, bevor du deine Umsätze geprüft hast."}
        </div>
      )}
      {ergebnis?.abgleich && <Namensabgleich abgleich={ergebnis.abgleich} />}
      {!ergebnis && zweite && (
        <div className="banner banner-info">Diesen Auftrag gibt eine zweite Person frei, die senden darf. Sie findet ihn unter „An die Bank“.</div>
      )}
      {!ergebnis && bank.notice && (
        <div className="banner banner-danger" role="alert">
          {bank.notice.text} Der Auftrag steht unter „An die Bank“.
        </div>
      )}
      <div className="actions">
        {(!erledigt || weitere > 0) && (
          <button type="button" className="btn" disabled={busy} onClick={onFertig}>
            Schließen
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Warte auf die Bank …" : !erledigt ? "Jetzt senden" : weitere > 0 ? "Nächsten Auftrag senden" : "Schließen"}
        </button>
      </div>
    </form>
  );
}

/** Was hinausgeht; wer freigibt, sieht hier jeden Empfänger, bevor etwas an die Bank geht */
export function Auftragskopf({ auftrag: a, titel }: { auftrag: AuftragZeile; titel: string | null }) {
  return (
    <div className="zahlung-auftrag">
      {titel && <span className="small muted">{titel}</span>}
      <div className="zahlung-auftrag-summe">
        <strong>{formatEuro(a.summe)}</strong>
        <span className="small muted">{auftragsartText(a)}</span>
      </div>
      <span className="small muted">
        {a.kontoName} · {a.plan ? dauerText(a.plan) : `Ausführung ${formatDate(a.ausfuehrung)}`}
        {a.erstelltVon && ` · vorbereitet von ${a.erstelltVon}`}
      </span>
      {a.verschobenVon && (
        <span className="small" style={{ color: "var(--warn-ink)" }} role="note">
          Angelegt war er für den {formatDate(a.verschobenVon)}. Ohne Termin führt die Bank am Tag der Freigabe aus,{" "}
          {a.stand === "vorbereitet" ? "jetzt also" : "hier"} am {formatDate(a.ausfuehrung)}.
        </span>
      )}
      {a.ohneAbgleich && (
        <span className="small zahlung-posten-hinweis" role="note">
          Ohne Namensabgleich: Die Bank prüft nicht, ob Name und IBAN zusammenpassen.
        </span>
      )}
      <Postenliste posten={a.posten} />
    </div>
  );
}

const dauerText = (plan: NonNullable<AuftragZeile["plan"]>) =>
  `${planText(plan)}, ab ${formatDate(plan.ab)}${plan.bis ? ` bis ${formatDate(plan.bis)}` : " ohne Ende"}`;
