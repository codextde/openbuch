import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type holeBenachrichtigungen, speichereBenachrichtigungWahl } from "../../server/functions/benachrichtigungen.ts";
import { BENACHRICHTIGUNGEN, type BenachrichtigungArt, WEG_LABEL, WEGE, type Wege } from "./arten.ts";
import { GeldFelder, grenzeFehler, grenzenAus, grenzenText } from "./GeldFelder.tsx";

type Daten = Awaited<ReturnType<typeof holeBenachrichtigungen>>;
type Wahl = Daten["wahl"];

const GRUPPEN = { arbeit: "Zusammenarbeit", geld: "Konten", betrieb: "Belege und Termine" } as const;
const inGruppe = (gruppe: keyof typeof GRUPPEN) => (art: BenachrichtigungArt) => BENACHRICHTIGUNGEN[art].gruppe === gruppe;
const STUNDEN = Array.from({ length: 24 }, (_, stunde) => ({ value: String(stunde), label: `${stunde} Uhr` }));
const MAIL_HINWEIS = {
  ja: null,
  fehlt: "E-Mails gehen erst hinaus, wenn unter Einstellungen › E-Mail ein Zugang eingetragen ist.",
  sso: "Bei zentraler Anmeldung verschickt OpenBuch keine Benachrichtigungen per E-Mail.",
} as const;

const STOERUNG = {
  abgelehnt: (adresse: string) =>
    `Der Mailserver lehnt ${adresse} ab. Alles steht deshalb nur unter der Glocke. Prüf deine Adresse unter „Mein Zugang“; stimmt sie, speichere hier neu, dann versucht OpenBuch es noch einmal.`,
  wartet: (adresse: string) => `Die letzte E-Mail an ${adresse} ging nicht hinaus. OpenBuch versucht es später noch einmal.`,
} as const;

/** Was jemand wie erfahren will; gilt nur für ihn selbst */
export function WahlKarte({ arten, wahl: gespeichert, adresse, mail, stoerung }: Pick<Daten, "arten" | "wahl" | "adresse" | "mail" | "stoerung">) {
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const speichere = useServerFn(speichereBenachrichtigungWahl);
  const [wahl, setWahl] = useState(gespeichert);
  const [grenzen, setGrenzen] = useState(() => grenzenText(gespeichert));
  const { form, error, check } = useSubmitCheck({
    eingangAb: grenzeFehler("eingangAb", grenzen.eingangAb),
    ausgangAb: grenzeFehler("ausgangAb", grenzen.ausgangAb),
    standUnter: grenzeFehler("standUnter", grenzen.standUnter),
    ruheBis: wahl.ruheVon !== null && wahl.ruheVon === wahl.ruheBis ? "Anfang und Ende sind gleich." : null,
  });
  const gruppen = (Object.keys(GRUPPEN) as (keyof typeof GRUPPEN)[]).filter((gruppe) => arten.some(inGruppe(gruppe)));
  const setze = (neu: Partial<Wahl>) => setWahl((alt) => ({ ...alt, ...neu }));
  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichere({ data: { ...wahl, ...grenzenAus(grenzen) } });
      await router.invalidate({ sync: true });
    }, "Gespeichert.");
  }
  return (
    <section className="card" id="wahl" aria-labelledby="wahl-heading">
      <h2 id="wahl-heading">Was du erfahren willst</h2>
      {mail === "ja" && stoerung && (
        <NoticeBanner notice={{ ruhig: true, tone: stoerung === "abgelehnt" ? "danger" : "info", text: STOERUNG[stoerung](adresse) }} />
      )}
      <form ref={form} noValidate className="stack" onSubmit={absenden}>
        <fieldset className="fieldset-plain stack" disabled={busy}>
          {gruppen.map((gruppe) => (
            <Gruppe key={gruppe} gruppe={gruppe} arten={arten} wahl={wahl} onWege={(art, wege) => setze({ wege: { ...wahl.wege, [art]: wege } })} />
          ))}
          {gruppen.includes("geld") && <GeldFelder text={grenzen} onText={setGrenzen} fehler={error} />}
          <MailFelder wahl={wahl} setze={setze} adresse={adresse} hinweis={MAIL_HINWEIS[mail]} />
          <Ruhezeit wahl={wahl} setze={setze} fehler={error("ruheBis")} />
        </fieldset>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </section>
  );
}

interface GruppeProps {
  gruppe: keyof typeof GRUPPEN;
  arten: readonly BenachrichtigungArt[];
  wahl: Wahl;
  onWege: (art: BenachrichtigungArt, wege: Wege) => void;
}

function Gruppe({ gruppe, arten, wahl, onWege }: GruppeProps) {
  return (
    <div className="wahl-gruppe" role="group" aria-label={GRUPPEN[gruppe]}>
      <div className="wahl-zeile wahl-kopf" aria-hidden="true">
        <span>{GRUPPEN[gruppe]}</span>
        {WEGE.map((weg) => (
          <span key={weg}>{WEG_LABEL[weg]}</span>
        ))}
      </div>
      {arten.filter(inGruppe(gruppe)).map((art) => {
        const { label, hinweis } = BENACHRICHTIGUNGEN[art];
        const wege = wahl.wege[art] ?? BENACHRICHTIGUNGEN[art].vorgabe;
        return (
          <div key={art} className="wahl-zeile" role="group" aria-label={label}>
            <span>
              {label}
              <span className="small muted">{hinweis}</span>
            </span>
            {WEGE.map((weg) => (
              <label key={weg} className="wahl-haken">
                <input type="checkbox" checked={wege[weg]} onChange={(e) => onWege(art, { ...wege, [weg]: e.target.checked })} aria-label={WEG_LABEL[weg]} />
              </label>
            ))}
          </div>
        );
      })}
    </div>
  );
}

interface FelderProps {
  wahl: Wahl;
  setze: (neu: Partial<Wahl>) => void;
}

function MailFelder({ wahl, setze, adresse, hinweis }: FelderProps & { adresse: string; hinweis: string | null }) {
  return (
    <div className="form-row cols-2">
      <Field label="E-Mails" hint={hinweis ?? `An ${adresse}. Mehreres kommt zusammen in einer E-Mail.`}>
        {(control) => (
          <Select
            {...control}
            value={wahl.mailTakt}
            options={[
              { value: "sofort", label: "Gleich" },
              { value: "taeglich", label: "Einmal am Tag" },
            ]}
            onChange={(mailTakt) => setze({ mailTakt: mailTakt as Wahl["mailTakt"] })}
          />
        )}
      </Field>
      {wahl.mailTakt === "taeglich" && (
        <Field label="Uhrzeit">
          {(control) => <Select {...control} value={String(wahl.mailStunde)} options={STUNDEN} onChange={(stunde) => setze({ mailStunde: Number(stunde) })} />}
        </Field>
      )}
    </div>
  );
}

const ABEND = 20;
const MORGEN = 7;

function Ruhezeit({ wahl: { ruheVon, ruheBis }, setze, fehler }: FelderProps & { fehler: string | undefined }) {
  const an = ruheVon !== null && ruheBis !== null;
  return (
    <div className="stack-klein">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={an}
          onChange={(e) => setze(e.target.checked ? { ruheVon: ABEND, ruheBis: MORGEN } : { ruheVon: null, ruheBis: null })}
        />
        Ruhezeit ohne E-Mails und Mitteilungen
      </label>
      {an && (
        <div className="form-row cols-2">
          <Field label="Von">
            {(control) => <Select {...control} value={String(ruheVon)} options={STUNDEN} onChange={(stunde) => setze({ ruheVon: Number(stunde) })} />}
          </Field>
          <Field label="Bis" error={fehler}>
            {(control) => <Select {...control} value={String(ruheBis)} options={STUNDEN} onChange={(stunde) => setze({ ruheBis: Number(stunde) })} />}
          </Field>
        </div>
      )}
    </div>
  );
}
