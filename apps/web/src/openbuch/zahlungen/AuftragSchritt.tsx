import { formatEuro } from "@haben/core";
import { type FormEvent, type ReactNode, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status, type StatusTone } from "../../components/Status.tsx";
import { groupedIban } from "../../lib/format.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import type { Abgleichsergebnis, AbgleichPosten } from "../../server/modules/zahlungen/index.ts";
import { Flickergrafik } from "../fints/Flickergrafik.tsx";
import type { Bankdialog, OffenerSchritt } from "./use-bankdialog.ts";

/*
 * Ein Schritt mit der Bank beim Senden: PIN, Namensabgleich, TAN oder Freigabe in der App. Den Hinweis auf die Folgen einer
 * Abweichung verlangt Art. 5c Abs. 1 der Verordnung (EU) Nr. 260/2012, die Haftung regelt ihr Abs. 8.
 */

const ERGEBNIS: Record<AbgleichPosten["ergebnis"], { text: string; tone: StatusTone }> = {
  gleich: { text: "Name passt", tone: "ok" },
  aehnlich: { text: "Name ähnlich", tone: "warn" },
  anders: { text: "Name passt nicht", tone: "danger" },
  nicht_moeglich: { text: "Kein Abgleich möglich", tone: "warn" },
};

/** Was die Bank des Empfängers zum Namen sagt; Abweichungen zuerst, passende nur als Zahl, wenn es viele sind */
export function Namensabgleich({
  abgleich,
  onUebernehmen,
  busy = false,
}: {
  abgleich: Abgleichsergebnis;
  onUebernehmen?: (id: string) => void;
  busy?: boolean;
}) {
  const { posten, hinweis } = abgleich;
  const abweichend = posten.filter((p) => p.ergebnis !== "gleich");
  const passend = posten.filter((p) => p.ergebnis === "gleich");
  const gezeigt = [...abweichend, ...(passend.length <= 3 ? passend : [])];
  return (
    <section className="stack" style={{ gap: 8 }} aria-label="Namensabgleich">
      {gezeigt.length > 0 && (
        <div className="table">
          {gezeigt.map((p) => (
            <div key={p.endToEndId || p.iban} className="table-row zahlung-abgleich-cols">
              <div className="zahlung-wer">
                <strong style={{ overflowWrap: "anywhere" }}>{p.empfaenger}</strong>
                <span className="small mono">{groupedIban(p.iban)}</span>
                <span className="small muted">{formatEuro(p.betrag)}</span>
              </div>
              <div className="zahlung-wer">
                <Status tone={ERGEBNIS[p.ergebnis].tone}>{ERGEBNIS[p.ergebnis].text}</Status>
                {p.nameLautBank && (
                  <span className="small">
                    Bank kennt: <strong>{p.nameLautBank}</strong>
                  </span>
                )}
                {p.grund && <span className="small muted">{p.grund}</span>}
                {p.uebernehmbar && p.nameLautBank && onUebernehmen && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ justifySelf: "start", alignSelf: "flex-start" }}
                    disabled={busy}
                    onClick={() => onUebernehmen(p.endToEndId)}
                  >
                    Diesen Namen übernehmen
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {passend.length > 3 && (
        <p className="small muted" style={{ margin: 0 }}>
          Bei {passend.length} weiteren passt der Name.
        </p>
      )}
      {hinweis && (abweichend.length > 0 || posten.length === 0) && (
        <p className="small" style={{ margin: 0, whiteSpace: "pre-line" }}>
          Hinweis deiner Bank: {hinweis}
        </p>
      )}
    </section>
  );
}

const TITEL: Record<OffenerSchritt["art"], string> = { pin: "PIN eingeben", tan: "Auftrag freigeben", abgleich: "Name des Empfängers prüfen" };

export function AuftragSchritt({
  kopf,
  schritt,
  dialog,
  onAbbrechen,
  onUebernehmen,
}: {
  /** Um welchen Auftrag es geht */
  kopf?: ReactNode;
  schritt: OffenerSchritt;
  dialog: Bankdialog;
  onAbbrechen: () => void;
  onUebernehmen?: (endToEndId: string) => void;
}) {
  const [eingabe, setEingabe] = useState("");
  const eintippen = schritt.art === "pin" || (schritt.art === "tan" && !schritt.entkoppelt);
  const { form, error, check } = useSubmitCheck({
    eingabe: eintippen && !eingabe.trim() ? (schritt.art === "pin" ? "Die PIN fehlt." : "Bitte die TAN eingeben.") : null,
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dialog.busy || !check()) return;
    void dialog.weiter(
      schritt.art === "pin" ? { pin: eingabe } : schritt.art === "abgleich" ? { bestaetigt: true } : schritt.entkoppelt ? {} : { tan: eingabe },
    );
  }

  const knopf = schritt.art === "pin" ? "Weiter" : schritt.art === "abgleich" ? "Trotzdem senden" : schritt.entkoppelt ? "Freigegeben, weiter" : "TAN senden";
  return (
    <form ref={form} noValidate onSubmit={onSubmit} aria-label={TITEL[schritt.art]}>
      {kopf}
      {schritt.art === "pin" && (
        <Field
          label="PIN"
          error={error("eingabe")}
          hint={`Für ${schritt.bank}, Anmeldename ${schritt.login}. Sie geht an ${schritt.host}, OpenBuch vergisst sie nach dem Senden.`}
        >
          {(control) => (
            <input {...control} type="password" value={eingabe} onChange={(e) => setEingabe(e.target.value)} autoComplete="off" required autoFocus />
          )}
        </Field>
      )}
      {schritt.art === "abgleich" && (
        <>
          <p style={{ margin: 0 }}>
            Die Bank des Empfängers hat Name und IBAN verglichen. Noch führt deine Bank nichts aus. Sendest du trotz einer Abweichung, kann das Geld bei jemand
            anderem ankommen, und deine Bank haftet dafür nicht.
          </p>
          <Namensabgleich abgleich={schritt.abgleich} busy={dialog.busy} {...(onUebernehmen && { onUebernehmen })} />
        </>
      )}
      {schritt.art === "tan" && (
        <>
          {schritt.abgleich && <Namensabgleich abgleich={schritt.abgleich} />}
          <p style={{ margin: 0, whiteSpace: "pre-line" }}>{schritt.text}</p>
          {schritt.bild && <img src={schritt.bild} alt="Grafik der Bank für die photoTAN" style={{ maxWidth: 240 }} />}
          {schritt.flicker && <Flickergrafik code={schritt.flicker} />}
          {schritt.hinweis && (
            <div className="banner banner-info" role="status">
              {schritt.hinweis}
            </div>
          )}
          {!schritt.entkoppelt && (
            <Field label="TAN" error={error("eingabe")} hint="Vergleiche vorher Betrag und IBAN mit der Anzeige deiner Bank.">
              {(control) => (
                <input
                  {...control}
                  value={eingabe}
                  onChange={(e) => setEingabe(e.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  autoFocus
                />
              )}
            </Field>
          )}
        </>
      )}
      <NoticeBanner notice={dialog.notice} />
      <div className="actions">
        <button type="button" className="btn" disabled={dialog.busy} onClick={onAbbrechen}>
          Abbrechen
        </button>
        <button type="submit" className={schritt.art === "abgleich" ? "btn btn-danger" : "btn btn-primary"} disabled={dialog.busy}>
          {dialog.busy ? "Warte auf die Bank …" : knopf}
        </button>
      </div>
    </form>
  );
}
