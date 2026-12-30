import { ibanProblem } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ChangeEvent, type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FilePicker } from "../../components/FilePicker.tsx";
import { IbanInput } from "../../components/IbanInput.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { groupedIban } from "../../components/SepaDatei.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { entsperreIbanFn, type getZahlungseinstellungen, leseSperrenFn, setzeSammelbuchungFn, sperreIbanFn } from "../../server/functions/zahlungen.ts";
import type { getSendeneinstellung } from "../../server/functions/zahlungsauftraege.ts";
import { UeberweisungenKopf } from "./Kopf.tsx";
import { Sendeeinstellung } from "./Sendeeinstellung.tsx";
import { Steuerwege } from "./Steuerwege.tsx";

type Data = Awaited<ReturnType<typeof getZahlungseinstellungen>> & { senden: Awaited<ReturnType<typeof getSendeneinstellung>> };

export function Zahlungseinstellungen({ data }: { data: Data }) {
  return (
    <>
      <UeberweisungenKopf />
      <Steuerwege steuern={data.steuern} />
      <Sammelbuchung konten={data.konten} />
      <Sendeeinstellung key={String(data.senden.zweitePersonAb)} data={data.senden} ich={data.senden.ich} />
      <Sperrliste sperren={data.sperren} />
    </>
  );
}

function Sammelbuchung({ konten }: { konten: Data["konten"] }) {
  const router = useRouter();
  const setzen = useServerFn(setzeSammelbuchungFn);
  const { busy, notice, run } = useAction();
  return (
    <section className="card" aria-label="Buchung auf dem Konto">
      <h2 style={{ margin: 0, fontSize: 16 }}>Buchung auf dem Konto</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Mehrere Überweisungen einer Datei bucht die Bank einzeln ab oder als eine Summe. Einzeln findet der Bankabgleich zu jeder Abbuchung ihren Beleg, bei
        einer Summe teilst du sie von Hand auf. Manche Banken halten sich nicht an die Angabe, dann gilt die Vereinbarung mit ihnen.
      </p>
      {konten.length === 0 && <p className="muted">Noch kein Bankkonto mit IBAN.</p>}
      {konten.map((k) => (
        <Field key={k.id} label={k.name} hint={groupedIban(k.iban)}>
          {(control) => (
            <select
              {...control}
              disabled={busy}
              value={k.sammelbuchung ? "summe" : "einzeln"}
              onChange={(e) =>
                void run(async () => {
                  await setzen({ data: { id: k.id, sammelbuchung: e.target.value === "summe" } });
                  await router.invalidate();
                }, `${k.name}: gespeichert.`)
              }
            >
              <option value="einzeln">Jede Überweisung einzeln</option>
              <option value="summe">Eine Summe je Datei und Termin</option>
            </select>
          )}
        </Field>
      ))}
      <NoticeBanner notice={notice} />
    </section>
  );
}

function Sperrliste({ sperren }: { sperren: Data["sperren"] }) {
  const router = useRouter();
  const sperre = useServerFn(sperreIbanFn);
  const entsperre = useServerFn(entsperreIbanFn);
  const einlesen = useServerFn(leseSperrenFn);
  const { busy, notice, setNotice, run } = useAction();
  const [iban, setIban] = useState("");
  const [grund, setGrund] = useState("");
  const { form, error, check } = useSubmitCheck({ iban: iban.trim() === "" ? "Gib die IBAN ein." : ibanProblem(iban) });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await sperre({ data: { iban, grund } });
      setIban("");
      setGrund("");
      await router.invalidate();
    }, "IBAN gesperrt.");
  }

  async function onDatei(event: ChangeEvent<HTMLInputElement>) {
    const feld = event.currentTarget;
    const datei = feld.files?.[0];
    if (!datei) return;
    await run(async () => {
      const { neu, bekannt, ungueltig } = await einlesen({ data: { text: await datei.text() } });
      await router.invalidate();
      const rest = [bekannt > 0 && `${bekannt} standen schon darauf`, ungueltig > 0 && `${ungueltig} Zeilen ohne gültige IBAN übersprungen`].filter(Boolean);
      setNotice({ tone: "ok", text: `${neu} ${neu === 1 ? "IBAN" : "IBANs"} gesperrt${rest.length ? `, ${rest.join(", ")}` : ""}.` });
    });
    feld.value = "";
  }

  return (
    <section className="card" aria-label="Sperrliste">
      <h2 style={{ margin: 0, fontSize: 16 }}>Sperrliste</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        An eine IBAN auf dieser Liste erzeugt OpenBuch keine Überweisung, etwa nach einer gefälschten Rechnung. Eine amtliche Liste gibt es nicht; hast du eine
        von deinem Verband oder deiner Bank, lies sie als CSV ein: je Zeile eine IBAN, dahinter der Grund.
      </p>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label="IBAN sperren" className="zahlung-sperre">
        <Field label="IBAN" error={error("iban")}>
          {(control) => (
            <IbanInput {...control} className="mono" required autoComplete="off" autoCapitalize="off" spellCheck={false} value={iban} onChange={setIban} />
          )}
        </Field>
        <Field label="Grund (optional)">
          {(control) => <input {...control} maxLength={200} autoComplete="off" value={grund} onChange={(e) => setGrund(e.target.value)} />}
        </Field>
        <button type="submit" className="btn" disabled={busy}>
          Sperren
        </button>
      </form>
      <Field label="Liste als CSV einlesen">
        {(control) => <FilePicker {...control} accept=".csv,.txt,text/csv,text/plain" disabled={busy} onChange={onDatei} />}
      </Field>
      <NoticeBanner notice={notice} />
      {sperren.length > 0 && (
        <div className="table">
          <div className="table-row head zahlung-sperre-cols">
            <div>IBAN</div>
            <div>Grund</div>
            <div>Seit</div>
            <div />
          </div>
          {sperren.map((s) => (
            <div key={s.id} className="table-row zahlung-sperre-cols">
              <div className="small mono">{groupedIban(s.iban)}</div>
              <div className="small">{s.grund || "–"}</div>
              <div className="small muted">{formatDate(s.createdAt)}</div>
              <div style={{ justifySelf: "end" }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  aria-label={`Sperre von ${groupedIban(s.iban)} aufheben`}
                  onClick={() =>
                    void run(async () => {
                      await entsperre({ data: { id: s.id } });
                      await router.invalidate();
                    }, "Sperre aufgehoben.")
                  }
                >
                  Aufheben
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
