import { datumDeutsch } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { legeEpsonTseAnFn, sucheEpsonTseFn } from "../../server/functions/ladenkasse-einrichten.ts";

type Fund = Awaited<ReturnType<typeof sucheEpsonTseFn>>;
const PIN = /^\d{5}$/;

/** TSE in einem Epson-Drucker oder EPS TSE Server: suchen, ansehen, in Betrieb nehmen. Braucht keinen Vertrag, aber dasselbe Netz */
export function EpsonEinrichten({ onFertig }: { onFertig?: () => void }) {
  const router = useRouter();
  const suche = useServerFn(sucheEpsonTseFn);
  const lege = useServerFn(legeEpsonTseAnFn);
  const { busy, notice, run } = useAction();
  const [host, setHost] = useState("");
  const [port, setPort] = useState("8009");
  const [geraet, setGeraet] = useState("local_TSE");
  const [name, setName] = useState("TSE im Drucker");
  const [adminPin, setAdminPin] = useState("");
  const [timeAdminPin, setTimeAdminPin] = useState("");
  const [fund, setFund] = useState<Fund | null>(null);
  const [fragen, setFragen] = useState(false);
  const mitPins = fund?.inBetrieb === true;
  const portNummer = Number(port);
  const pruefung = useSubmitCheck({
    host: host.trim() ? null : "Trag die Adresse des Druckers ein.",
    port: Number.isInteger(portNummer) && portNummer > 0 && portNummer < 65_536 ? null : "Trag eine Zahl ein, ab Werk 8009.",
    geraet: geraet.trim() ? null : "Trag den Namen der TSE ein, ab Werk local_TSE.",
    name: name.trim() ? null : "Gib der TSE einen Namen.",
    adminPin: mitPins && !PIN.test(adminPin.trim()) ? "Die Admin-PIN hat fünf Ziffern." : null,
    timeAdminPin: mitPins && !PIN.test(timeAdminPin.trim()) ? "Die PIN für die Uhr hat fünf Ziffern." : null,
  });
  const adresse = { host, port: portNummer, geraet };
  const neueAdresse = (setze: (wert: string) => void) => (wert: string) => {
    setze(wert);
    setFund(null);
  };
  const absenden = (event: FormEvent) => {
    event.preventDefault();
    if (!pruefung.check()) return;
    if (fund) return setFragen(true);
    void run(async () => {
      const gefunden = await suche({ data: adresse });
      setFund(gefunden);
      if (!gefunden.inBetrieb) setFragen(true);
    });
  };
  const anlegen = async () => {
    setFragen(false);
    const pins = mitPins ? { adminPin, timeAdminPin } : null;
    const fertig = await run(() => lege({ data: { ...adresse, name, umgebung: fund!.umgebung, pins } }));
    await router.invalidate();
    if (fertig) onFertig?.();
  };
  return (
    <form ref={pruefung.form} className="stack" noValidate onSubmit={absenden} aria-label="TSE im Drucker verbinden">
      <p style={{ margin: 0 }}>
        Das geht nur, wenn dein OpenBuch im selben Netz läuft wie der Drucker, etwa auf einem Rechner im Laden. Läuft es bei einem Anbieter im Internet, nimm
        fiskaly. Die Adresse druckt der Drucker auf seinem Statusblatt aus.
      </p>
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <Field label="Adresse des Druckers" hint="Etwa 192.168.1.50. Gib ihm im Router eine feste." error={pruefung.error("host")}>
          {(feld) => (
            <input {...feld} type="text" autoComplete="off" spellCheck={false} required value={host} onChange={(e) => neueAdresse(setHost)(e.target.value)} />
          )}
        </Field>
        <div className="lk-filter">
          <Field label="Port" error={pruefung.error("port")}>
            {(feld) => (
              <input
                {...feld}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                required
                value={port}
                onChange={(e) => neueAdresse(setPort)(e.target.value)}
              />
            )}
          </Field>
          <Field label="Name der TSE im Gerät" error={pruefung.error("geraet")}>
            {(feld) => (
              <input
                {...feld}
                type="text"
                autoComplete="off"
                spellCheck={false}
                maxLength={60}
                required
                value={geraet}
                onChange={(e) => neueAdresse(setGeraet)(e.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label="Name der TSE in OpenBuch" error={pruefung.error("name")}>
          {(feld) => <input {...feld} type="text" maxLength={60} required value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        {mitPins && (
          <>
            <p className="banner banner-info" role="status">
              Diese TSE hat schon ein anderes Programm in Betrieb genommen. Trag die PINs ein, die du damals notiert hast. Nach drei falschen Eingaben sperrt
              sie sich.
            </p>
            <Field label="Admin-PIN" hint="OpenBuch prüft sie und speichert sie nicht." error={pruefung.error("adminPin")}>
              {(feld) => (
                <input
                  {...feld}
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={5}
                  required
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                />
              )}
            </Field>
            <Field
              label="PIN für die Uhr (TimeAdmin)"
              hint="Damit meldet sich die Kasse nach dem Einschalten des Druckers an."
              error={pruefung.error("timeAdminPin")}
            >
              {(feld) => (
                <input
                  {...feld}
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={5}
                  required
                  value={timeAdminPin}
                  onChange={(e) => setTimeAdminPin(e.target.value)}
                />
              )}
            </Field>
          </>
        )}
      </fieldset>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Einen Moment, das kann zwei Minuten dauern …" : fund ? "TSE übernehmen" : "TSE suchen"}
        </button>
      </div>
      <ConfirmDialog
        open={fragen && fund !== null}
        title={fund?.umgebung === "echt" ? "Diese TSE in Betrieb nehmen?" : "TSE für Entwickler verbinden?"}
        confirmLabel={fund?.umgebung === "echt" ? "In Betrieb nehmen" : "Als Test verbinden"}
        facts={[
          { label: "Zertifizierung des BSI", value: fund?.bsiId || "keine", strong: true },
          { label: "Zertifikat bis", value: fund?.zertifikatBis ? datumDeutsch(fund.zertifikatBis) : "unbekannt" },
        ]}
        onClose={() => setFragen(false)}
        onConfirm={() => void anlegen()}
      >
        {fund?.umgebung === "echt" ? (
          <p>
            {fund.inBetrieb
              ? "OpenBuch meldet sich mit deinen PINs an der TSE an."
              : "OpenBuch legt ihre PINs und ihre PUK fest und zeigt sie dir danach einmal. Ohne sie ist die TSE später nicht mehr zu verwalten."}{" "}
            Steckt eine TSE für Entwickler im Drucker, brich ab: Mit ihr darfst du nicht verkaufen, und nicht jede gibt sich zu erkennen.
          </p>
        ) : (
          <p>Diese TSE nennt keine Zertifizierung. Mit ihr verkaufst du nur zur Probe, die Belege tragen den Vermerk „TEST, kein Beleg“.</p>
        )}
      </ConfirmDialog>
    </form>
  );
}
