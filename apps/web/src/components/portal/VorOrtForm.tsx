import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import type { PortalKundenart, PortalUnterschrift } from "../../lib/kundenportal.ts";
import type { PortalFormat, PortalTexte } from "../../lib/portal-texte.ts";
import { useAction } from "../../lib/use-action.ts";
import { useAuftrag } from "../../lib/use-auftrag.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { getAuftragNachAuswahl, type getAngebotVorOrt, unterschreibenVorOrt } from "../../server/functions/kundenportal.ts";
import { Field } from "../Field.tsx";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import { EMAIL_MUSTER } from "./AnnahmeForm.tsx";
import { AngebotWahl } from "./AngebotWahl.tsx";
import { AuftragUebersicht } from "./AuftragUebersicht.tsx";
import { Unterschriftsfeld } from "./Unterschriftsfeld.tsx";

type Daten = NonNullable<Awaited<ReturnType<typeof getAngebotVorOrt>>>;

/** Auswahl, Übersicht, Angaben und Unterschrift auf einer Seite; mit der Unterschrift ist das Angebot angenommen */
export function VorOrtForm({ daten, t, format, onFertig }: { daten: Daten; t: PortalTexte; format: PortalFormat; onFertig: () => void }) {
  const { angebot } = daten;
  const summe = useServerFn(getAuftragNachAuswahl);
  const unterschreiben = useServerFn(unterschreibenVorOrt);
  const { auftrag, gewaehlt, setGewaehlt, stimmt, fehler } = useAuftrag(angebot.auftrag, (auswahl) =>
    summe({ data: { id: daten.id, auswahl } }).catch(() => null),
  );
  const { busy, notice, run } = useAction();
  const [kundenart, setKundenart] = useState<PortalKundenart | null>(angebot.kundenart);
  const [name, setName] = useState(daten.ansprechpartner || (angebot.kundenart === "privat" ? daten.kunde : ""));
  const [ort, setOrt] = useState(daten.ort);
  const [email, setEmail] = useState(daten.mail ? daten.email : "");
  const [sofort, setSofort] = useState(false);
  const [unterschrift, setUnterschrift] = useState<PortalUnterschrift | null>(null);
  const privat = kundenart === "privat";
  const { form, error, check } = useSubmitCheck({
    kundenart: kundenart ? null : t.kundenartFehlt,
    name: name.trim().length >= 2 ? null : t.nameFehlt,
    ort: ort.trim().length >= 2 ? null : t.vorOrt.ortFehlt,
    email: !email.trim() || EMAIL_MUSTER.test(email.trim()) ? null : t.emailFehlt,
    unterschrift: unterschrift ? null : t.vorOrt.unterschriftFehlt,
  });

  const senden = (event: FormEvent) => {
    event.preventDefault();
    if (!check() || !kundenart || !unterschrift || !stimmt) return;
    const annahme = {
      auswahl: auftrag.auswahl,
      gesamt: auftrag.gesamt,
      name,
      email: email.trim(),
      ort,
      kundenart,
      sofortBeginnen: privat && sofort,
      unterschrift,
      agb: angebot.agb,
      widerruf: angebot.widerruf,
    };
    void run(async () => {
      await unterschreiben({ data: { id: daten.id, annahme } });
      onFertig();
    });
  };

  return (
    <form className="stack" lang={daten.language} noValidate ref={form} onSubmit={senden}>
      {angebot.wahl.length > 0 && (
        <section className="card" aria-labelledby="auswahl">
          <h2 id="auswahl">{t.auswahl}</h2>
          <AngebotWahl wahl={angebot.wahl} gewaehlt={gewaehlt} onChange={setGewaehlt} waehrung={daten.currency} t={t} format={format} disabled={busy} />
        </section>
      )}
      <section className="card" aria-labelledby="auftrag">
        <h2 id="auftrag">{t.auftrag}</h2>
        <AuftragUebersicht auftrag={auftrag} preise={angebot.preise} waehrung={daten.currency} t={t} format={format} />
        {fehler && (
          <p className="banner banner-danger" role="alert">
            {t.fehler.netz}
          </p>
        )}
        <div className="actions">
          <NewTabLink className="btn" href={`/api/angebot/${daten.id}`}>
            {t.pdfOeffnen}
          </NewTabLink>
        </div>
      </section>
      <section className="card" aria-labelledby="unterschreiben">
        <h2 id="unterschreiben">{t.vorOrt.unterschreiben}</h2>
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
        <div className="form-row cols-2">
          <Field label={t.name} error={error("name")}>
            {(control) => <input {...control} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={120} />}
          </Field>
          <Field label={t.vorOrt.ort} error={error("ort")}>
            {(control) => <input {...control} value={ort} onChange={(e) => setOrt(e.target.value)} autoComplete="off" maxLength={120} />}
          </Field>
        </div>
        {daten.mail && (
          <Field label={t.vorOrt.email} error={error("email")}>
            {(control) => <input {...control} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" maxLength={200} />}
          </Field>
        )}
        {privat && (
          <label className="checkbox checkbox-lang">
            <input type="checkbox" checked={sofort} onChange={(e) => setSofort(e.target.checked)} />
            <span className="small">{t.sofort}</span>
          </label>
        )}
        {angebot.agb && (
          <p className="small">
            {t.esGelten} <NewTabLink href={`/api/rechtstext/${angebot.agb}`}>{t.agb}</NewTabLink>.
          </p>
        )}
        {privat && angebot.widerruf && (
          <p className="small">
            {t.vorOrt.belehrung} <NewTabLink href={`/api/rechtstext/${angebot.widerruf}`}>{t.belehrung}</NewTabLink>.
          </p>
        )}
        <Unterschriftsfeld
          label={`${t.unterschrift}, ${format.tag(new Date())}`}
          hinweis={t.unterschriftHinweis}
          leeren={t.unterschriftLeeren}
          wert={unterschrift}
          onChange={setUnterschrift}
          fehler={error("unterschrift")}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !stimmt}>
          {privat ? t.bestellen : t.annehmen}
        </button>
        <NoticeBanner notice={notice} />
      </section>
    </form>
  );
}
