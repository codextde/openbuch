import { type FormEvent, useState } from "react";
import type { AnnahmeEingabe, PortalAngebot, PortalAuftrag, PortalKundenart, PortalUnterschrift } from "../../lib/kundenportal.ts";
import { portalPfad } from "../../lib/kundenportal.ts";
import { type PortalFehler, portalSenden } from "../../lib/portal-senden.ts";
import type { PortalFormat, PortalTexte } from "../../lib/portal-texte.ts";
import { useAuftrag } from "../../lib/use-auftrag.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { Field } from "../Field.tsx";
import { NewTabLink } from "../NewTabLink.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import { AngebotWahl } from "./AngebotWahl.tsx";
import { AuftragUebersicht } from "./AuftragUebersicht.tsx";
import { Unterschriftsfeld } from "./Unterschriftsfeld.tsx";

export const EMAIL_MUSTER = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Props = {
  token: string;
  angebot: PortalAngebot;
  waehrung: string;
  t: PortalTexte;
  format: PortalFormat;
  onFertig: (mail: "gesendet" | "fehler" | "keine") => void;
  onFehler: (fehler: PortalFehler) => void;
};

/** Hinweis auf die Rechtstexte vor der Bestellung (§ 305 Abs. 2, § 312d Abs. 1 BGB), als PDF zum Lesen und Speichern */
function Rechtstexte({ token, angebot, privat, t }: Pick<Props, "token" | "angebot" | "t"> & { privat: boolean }) {
  return (
    <>
      {angebot.agb && (
        <p className="small">
          {t.esGelten} <NewTabLink href={portalPfad(token, "datei/agb")}>{t.agb}</NewTabLink>.
        </p>
      )}
      {privat && angebot.widerruf && (
        <p className="small">
          {t.widerrufsrecht} <NewTabLink href={portalPfad(token, "datei/widerruf")}>{t.belehrung}</NewTabLink>.
        </p>
      )}
    </>
  );
}

/** Annahme: Auswahl, Angaben, dann die Übersicht direkt über dem Knopf (§ 312j Abs. 2 und 3 BGB) */
export function AnnahmeForm({ token, angebot, waehrung, t, format, onFertig, onFehler }: Props) {
  const { auftrag, gewaehlt, setGewaehlt, stimmt, fehler } = useAuftrag(angebot.auftrag, async (auswahl, signal) => {
    const antwort = await portalSenden<PortalAuftrag>(token, "summe", { auswahl }, signal);
    return antwort.ok ? antwort.daten : null;
  });
  const [kundenart, setKundenart] = useState<PortalKundenart | null>(angebot.kundenart);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [sofort, setSofort] = useState(false);
  const [mitUnterschrift, setMitUnterschrift] = useState(false);
  const [unterschrift, setUnterschrift] = useState<PortalUnterschrift | null>(null);
  const [busy, setBusy] = useState(false);
  const { form, error, check } = useSubmitCheck({
    kundenart: kundenart ? null : t.kundenartFehlt,
    name: name.trim().length >= 2 ? null : t.nameFehlt,
    email: EMAIL_MUSTER.test(email.trim()) ? null : t.emailFehlt,
  });
  const privat = kundenart === "privat";
  const erlaubt = kundenart === null || angebot.annehmbar[kundenart];

  const senden = async (event: FormEvent) => {
    event.preventDefault();
    if (!check() || !kundenart || !stimmt) return;
    setBusy(true);
    const eingabe: AnnahmeEingabe = {
      auswahl: auftrag.auswahl,
      gesamt: auftrag.gesamt,
      name,
      email: email.trim(),
      ort: "",
      kundenart,
      sofortBeginnen: privat && sofort,
      unterschrift: mitUnterschrift ? unterschrift : null,
      agb: angebot.agb,
      widerruf: angebot.widerruf,
    };
    const antwort = await portalSenden<{ mail: "gesendet" | "fehler" | "keine" }>(token, "annehmen", eingabe);
    if (antwort.ok) return onFertig(antwort.daten.mail);
    setBusy(false);
    onFehler(antwort.fehler);
  };

  return (
    <form className="card" noValidate ref={form} onSubmit={(e) => void senden(e)} aria-labelledby="annehmen">
      <h2 id="annehmen">{t.annehmenTitel}</h2>
      {angebot.wahl.length > 0 && (
        <AngebotWahl wahl={angebot.wahl} gewaehlt={gewaehlt} onChange={setGewaehlt} waehrung={waehrung} t={t} format={format} disabled={busy} />
      )}
      {angebot.kundenart === null && (
        <Optionsfelder
          label={t.kundenart}
          options={[
            { value: "privat", label: t.privat },
            { value: "unternehmen", label: t.unternehmen },
          ]}
          value={kundenart}
          onChange={setKundenart}
          error={error("kundenart")}
        />
      )}
      {!erlaubt ? (
        <p className="banner banner-info">{t.nurUnternehmen}</p>
      ) : (
        <>
          <Field label={t.name} error={error("name")}>
            {(control) => <input {...control} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} />}
          </Field>
          <Field label={t.email} error={error("email")}>
            {(control) => <input {...control} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={200} />}
          </Field>
          <label className="checkbox">
            <input type="checkbox" checked={mitUnterschrift} onChange={(e) => setMitUnterschrift(e.target.checked)} />
            <span>{t.unterschreiben}</span>
          </label>
          {mitUnterschrift && (
            <Unterschriftsfeld
              label={t.unterschrift}
              hinweis={t.unterschriftHinweis}
              leeren={t.unterschriftLeeren}
              wert={unterschrift}
              onChange={setUnterschrift}
            />
          )}
          {privat && (
            <label className="checkbox checkbox-lang">
              <input type="checkbox" checked={sofort} onChange={(e) => setSofort(e.target.checked)} />
              <span className="small">{t.sofort}</span>
            </label>
          )}
          <h3>{t.auftrag}</h3>
          <AuftragUebersicht auftrag={auftrag} preise={angebot.preise} waehrung={waehrung} t={t} format={format} />
          {fehler && (
            <p className="banner banner-danger" role="alert">
              {t.fehler.netz}
            </p>
          )}
          <Rechtstexte token={token} angebot={angebot} privat={privat} t={t} />
          <button type="submit" className="btn btn-primary" disabled={busy || !stimmt}>
            {privat ? t.bestellen : t.annehmen}
          </button>
        </>
      )}
    </form>
  );
}
