import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { type ElsterKind, elsterNotice } from "../../lib/elster.ts";
import { formatDate } from "../../lib/format.ts";
import { formatMonthLabel } from "../../lib/month-picker.ts";
import { useAction } from "../../lib/use-action.ts";
import { useElsterAuftrag } from "../../lib/use-elster-auftrag.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { elstamAbholenFn, elstamSendenFn, elstamUebernehmenFn } from "../../server/functions/lohn-steuer.ts";
import { CertificateStatus, ElsterSubmit, sendeStand, TestOnlyToggle } from "../ElsterSubmit.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { ERST_KLAEREN } from "../UebermittlungKlaeren.tsx";
import { type ElstamDaten, type ElstamPerson, merkmaleText } from "./elstam.ts";
import { type MeldungArt, MeldungFelder, useMeldung } from "./MeldungFelder.tsx";

/* ELStAM über ERiC (docs/lohn-elstam.md): an- und abmelden, Listen abholen und die gelieferten Merkmale übernehmen */

/** Mit ERiC und eigener Hersteller-ID; ohne sie bleibt der Weg über Mein ELSTER */
export const mitEric = (data: ElstamDaten) => ["bereit", "ohne-zertifikat"].includes(sendeStand(data));

/** An- oder Abmeldung einer Person senden */
export function ElstamSenden({ person, art, daten, onClose }: { person: ElstamPerson; art: MeldungArt; daten: ElstamDaten; onClose: () => void }) {
  const router = useRouter();
  const senden = useServerFn(elstamSendenFn);
  const abwarten = useElsterAuftrag();
  const { busy, notice, setNotice, run } = useAction();
  const meldung = useMeldung(person, art);
  const pruefung = useSubmitCheck(meldung.fehler);
  const anmeldung = art === "anmeldung";
  const tag = meldung.gueltigAb ? formatDate(meldung.gueltigAb) : "";
  const onSubmit = (kind: ElsterKind, pin?: string) =>
    run(async () => {
      const result = await abwarten(senden({ data: { employeeId: person.id, kind, pin, ...meldung.daten } }));
      setNotice(elsterNotice(kind, result, "Übermittelt. Die Antwort holst du in den nächsten Tagen ab."));
      await router.invalidate();
    });
  return (
    <FormDialog open title={`${person.name} ${anmeldung ? "anmelden" : "abmelden"}`} onClose={onClose} gesperrt={busy}>
      <ElsterSubmit
        setup={daten}
        title={`${anmeldung ? "Anmeldung" : "Abmeldung"} bei den ELStAM`}
        className="stack"
        ready
        busy={busy}
        notice={notice}
        lockedHint={person.unklar ? ERST_KLAEREN : undefined}
        zusatzfelder={
          <div ref={pruefung.form} className="stack">
            <MeldungFelder meldung={meldung} error={pruefung.error} />
          </div>
        }
        pruefen={pruefung.check}
        bestaetigung={{
          titel: `${person.name} verbindlich ${anmeldung ? "anmelden" : "abmelden"}?`,
          text: anmeldung
            ? "Die Anmeldung geht verbindlich an die Finanzverwaltung. Melde nur an, wen die Firma beschäftigt."
            : "Die Abmeldung geht verbindlich an die Finanzverwaltung. Rechne vorher den letzten Monat ab.",
          fakten: [
            { label: "Person", value: person.name },
            { label: anmeldung ? "Referenzdatum" : "Letzter Tag", value: tag },
            ...(anmeldung ? [{ label: "Arbeitgeber", value: meldung.haupt ? "Hauptarbeitgeber" : "Nebenarbeitgeber" }] : []),
          ],
        }}
        footer="ERiC prüft nur den Aufbau. Ob die Meldung angenommen ist, steht in der Antwort, nach höchstens fünf Werktagen. Die PIN wird nicht gespeichert."
        onSubmit={onSubmit}
        onAbbrechen={onClose}
      />
    </FormDialog>
  );
}

/** Bestätigungen und Monatslisten abholen */
export function ElstamAbholen({ data }: { data: ElstamDaten }) {
  const router = useRouter();
  const abholen = useServerFn(elstamAbholenFn);
  const abwarten = useElsterAuftrag();
  const { busy, notice, setNotice, run } = useAction();
  const [pin, setPin] = useState("");
  const [testOnly, setTestOnly] = useState(false);
  const { form, error, check } = useSubmitCheck({ pin: pin.length === 0 ? "Trag die PIN des Zertifikats ein." : null });
  const unbestaetigt = data.eric.listen.filter((l) => !l.bestaetigt).length;
  if (!useRecht("elster")) return null;
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      const result = await abwarten(abholen({ data: { kind: testOnly ? "test" : "send", pin } }));
      setNotice({ tone: result.ok ? "ok" : "danger", text: result.message });
      setPin("");
      await router.invalidate();
    });
  }
  return (
    <form ref={form} className="card stack" onSubmit={absenden} aria-labelledby="elstam-abholen" noValidate>
      <h2 id="elstam-abholen" style={{ margin: 0 }}>
        Listen abholen
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Holt Bestätigungen und die Monatsliste mit geänderten Merkmalen über ERiC. Die Liste eines Monats liegt in dessen ersten Tagen bereit.
        {data.eric.wartend.length > 0
          ? ` ${data.eric.wartend.length === 1 ? "Eine Meldung wartet" : `${data.eric.wartend.length} Meldungen warten`} auf Antwort.`
          : ""}
      </p>
      {unbestaetigt > 0 && (
        <div className="banner" role="alert">
          Die Abholung ist noch nicht bestätigt. Hol die Listen erneut ab; ELSTER erwartet die Bestätigung innerhalb von 24 Stunden.
        </div>
      )}
      <CertificateStatus certificate={data.certificate} />
      <Field label="Zertifikats-PIN" error={error("pin")}>
        {(control) => <input {...control} type="password" value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="off" />}
      </Field>
      <TestOnlyToggle setup={data} testOnly={testOnly} onChange={setTestOnly} />
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy || !data.certificate}>
          {busy ? "Läuft …" : testOnly ? "Testweise abholen" : "Abholen"}
        </button>
      </div>
    </form>
  );
}

const LISTENART: Record<string, string> = {
  ANMELDEBESTAETIGUNGSLISTE: "Antwort auf die Anmeldung",
  ABMELDEBESTAETIGUNGSLISTE: "Antwort auf die Abmeldung",
  MONATSLISTE: "Monatsliste",
  BRUTTOLISTE: "Gesamtliste",
};
type Empfangen = ElstamDaten["eric"]["empfangen"][number];

const hinweiseVon = (e: Empfangen): string[] => [
  ...e.hinweise,
  ...(e.fehler ? [e.fehler] : []),
  ...(e.beitraegeOhnePrivat
    ? ["Die Liste nennt Beiträge zur privaten Versicherung, hier steht die Person als gesetzlich versichert. Prüf die Stammdaten."]
    : []),
  ...(e.andereKirche ? ["Der Ehegatte gehört einer anderen Kirche an. OpenBuch teilt die Kirchensteuer nicht auf."] : []),
];

const uebernehmbar = (e: Empfangen) => !e.test && e.staende.length > 0;

/** Gelieferte Merkmale und Hinweise, die noch niemand übernommen oder gelesen hat, und Listen mit Problemen */
export function ElstamEmpfangen({ data }: { data: ElstamDaten }) {
  const router = useRouter();
  const uebernehmen = useServerFn(elstamUebernehmenFn);
  const { busy, notice, run } = useAction();
  const darf = useRecht("lohn");
  const { empfangen, listen } = data.eric;
  const mitWerten = empfangen.filter(uebernehmbar);
  const probleme = listen.filter((l) => l.fehler || l.hinweise.length > 0 || l.unbekannt.length > 0);
  if (empfangen.length === 0 && probleme.length === 0) return <NoticeBanner notice={notice} />;
  const erledigen = (ids: string[], text: string, merkmale: boolean) =>
    void run(async () => {
      await uebernehmen({ data: { ids, merkmale } });
      await router.invalidate({ sync: true });
    }, text);
  return (
    <section className="card stack" aria-labelledby="elstam-empfangen">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <h2 id="elstam-empfangen" style={{ margin: 0 }}>
          Vom Finanzamt
        </h2>
        {darf && mitWerten.length > 1 && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() =>
              erledigen(
                mitWerten.map((e) => e.id),
                "Merkmale übernommen, Entwürfe neu gerechnet.",
                true,
              )
            }
          >
            Alle übernehmen
          </button>
        )}
      </div>
      <NoticeBanner notice={notice} />
      <ul className="lohn-verlauf">
        {empfangen.map((e) => (
          <li key={e.id} className="elstam-person">
            <div>
              <strong>{e.name}</strong>
              {e.staende.map((s) => (
                <p key={s.ab} className="small">
                  ab {formatMonthLabel(s.ab)}: {merkmaleText(s.werte)}
                </p>
              ))}
              {hinweiseVon(e).map((h) => (
                <p key={h} className="small">
                  {h}
                </p>
              ))}
              <p className="small muted">
                {LISTENART[e.art] ?? "Liste"} vom {formatDate(e.datum)}
                {e.test ? " · Testfall, ändert keine Lohndaten" : e.abgelehnt ? " · abgelehnt" : ""}
              </p>
            </div>
            {darf && (
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => erledigen([e.id], uebernehmbar(e) ? `Merkmale von ${e.name} übernommen.` : "Als gelesen vermerkt.", uebernehmbar(e))}
                >
                  {uebernehmbar(e) ? "Übernehmen" : "Gelesen"}
                  <span className="visually-hidden">: {e.name}</span>
                </button>
              </div>
            )}
          </li>
        ))}
        {probleme.map((l) => (
          <li key={l.id}>
            <div>
              <strong>
                {LISTENART[l.art] ?? "Liste"} vom {formatDate(l.datum)}
              </strong>
              {l.fehler && <p className="small">Sie ließ sich nicht lesen: {l.fehler} Sieh in Mein ELSTER nach.</p>}
              {l.hinweise.map((h) => (
                <p key={h} className="small">
                  {h}
                </p>
              ))}
              {l.unbekannt.length > 0 && <p className="small">Hier nicht angelegt: Steuer-ID {l.unbekannt.join(", ")}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
