import { BEDINGUNG_VORSCHLAEGE, type Belegbedingung, type PlanTemplate, type PriceMode } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { PlanTemplatesCard } from "../../components/PlanTemplatesCard.tsx";
import { Trait } from "../../components/Status.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useBereichAktiv } from "../../lib/use-bereich.ts";
import {
  archiveZahlungsbedingung,
  getZahlungsbedingungen,
  setFirmenPreisart,
  setStandardbedingung,
} from "../../server/functions/openbuch-zahlungsbedingungen.ts";
import { FreistellungCard } from "./FreistellungCard.tsx";
import { MahnlaufCard } from "../mahnen/MahnlaufCard.tsx";
import { KorrekturNummernCard } from "../rechnungen/KorrekturNummernCard.tsx";
import { zielKurz } from "./kurz.ts";
import { ZahlungsbedingungDialog } from "./ZahlungsbedingungDialog.tsx";

type Stand = Awaited<ReturnType<typeof getZahlungsbedingungen>>;
type Eintrag = Stand["bedingungen"][number];

/**
 * Was unter Einstellungen › Rechnungen auf die Nummernformate folgt: Nummern der Stornos, Zahlungsbedingungen, Preisart, Vorlagen für den
 * Zahlungsplan, Freistellungsbescheinigung und Mahnlauf
 */
export function RechnungsvorgabenKarten({ zahlungsplaene }: { zahlungsplaene: PlanTemplate[] }) {
  const mahnwesen = useBereichAktiv("mahnwesen");
  return (
    <>
      <KorrekturNummernCard />
      <BedingungenUndPreisart />
      <PlanTemplatesCard templates={zahlungsplaene} />
      <FreistellungCard />
      {mahnwesen && <MahnlaufCard />}
    </>
  );
}

/** Die Karten laden ihren Stand selbst: So lädt ihn nicht jeder andere Bereich der Einstellungen mit. */
function BedingungenUndPreisart() {
  const laden = useServerFn(getZahlungsbedingungen);
  const { notice, run } = useAction();
  const [stand, setStand] = useState<Stand | null>(null);
  const neuLaden = async () => setStand(await laden());
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen
  useEffect(() => void run(neuLaden), []);
  if (!stand) {
    return (
      <section className="card" aria-label="Zahlungsbedingungen">
        {notice ? (
          <NoticeBanner notice={notice} />
        ) : (
          <p className="muted" role="status" style={{ margin: 0 }}>
            Zahlungsbedingungen werden geladen …
          </p>
        )}
      </section>
    );
  }
  return (
    <>
      <ZahlungsbedingungenCard stand={stand} neuLaden={neuLaden} />
      <PreisartCard priceMode={stand.priceMode} neuLaden={neuLaden} />
    </>
  );
}

interface KartenProps {
  neuLaden: () => Promise<void>;
}

/** Benannte Zahlungsbedingungen: Liste, Standard, Archiv */
function ZahlungsbedingungenCard({ stand, neuLaden }: KartenProps & { stand: Stand }) {
  const [archivOffen, setArchivOffen] = useState(false);
  const archivieren = useServerFn(archiveZahlungsbedingung);
  const alsStandard = useServerFn(setStandardbedingung);
  const { busy, notice, setNotice, run } = useAction();
  /** Offener Dialog; „neu“ ohne Vorgabe */
  const [offen, setOffen] = useState<Belegbedingung | "neu" | null>(null);
  const aktiv = stand.bedingungen.filter((b) => !b.archiviert);
  const archiv = stand.bedingungen.filter((b) => b.archiviert);
  const vorschlaege = BEDINGUNG_VORSCHLAEGE.filter((v) => !aktiv.some((b) => b.name.toLowerCase() === v.name.toLowerCase()));

  const aendern = (arbeit: () => Promise<unknown>, erfolg: string) =>
    void run(async () => {
      await arbeit();
      await neuLaden();
    }, erfolg);

  const aktionen = (b: Eintrag): ActionMenuItem[] => [
    { key: "aendern", label: "Bearbeiten", icon: "pencil", onSelect: () => setOffen(b) },
    b.isDefault
      ? {
          key: "standard",
          label: "Nicht mehr Standard",
          onSelect: () =>
            aendern(() => alsStandard({ data: { id: null } }), "Kein Standard mehr. Zahlungsziel und Skonto der Firmendaten bleiben, wie sie sind."),
        }
      : {
          key: "standard",
          label: "Als Standard festlegen",
          onSelect: () => aendern(() => alsStandard({ data: { id: b.id } }), `„${b.name}“ gilt jetzt für neue Belege an Kunden ohne eigene Angabe.`),
        },
    {
      key: "archiv",
      icon: "archive",
      label: "Archivieren",
      trenner: true,
      onSelect: () => aendern(() => archivieren({ data: { id: b.id, archiviert: true } }), `„${b.name}“ ist archiviert. Belege behalten sie.`),
    },
  ];

  return (
    <section className="card" aria-labelledby="zahlungsbedingungen-heading">
      <h2 id="zahlungsbedingungen-heading">Zahlungsbedingungen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Zahlungsziel, Skonto und Satz unter einem Namen. Du wählst sie am Kunden, im Angebot, in der Rechnung und in der Vorlage. Belege behalten, was sie
        übernommen haben.
      </p>
      <NoticeBanner notice={notice} />
      {aktiv.length > 0 && (
        <ul className="bedingungen-liste">
          {aktiv.map((b) => (
            <li key={b.id}>
              <div>
                <button type="button" className="link-button" onClick={() => setOffen(b)}>
                  {b.name}
                </button>{" "}
                {b.isDefault && <Trait>Standard</Trait>}
                <div className="small muted">
                  {zielKurz(b)}
                  {(b.textDe || b.textEn) && " · eigener Satz"}
                  {b.kunden > 0 && ` · ${b.kunden === 1 ? "1 Kunde" : `${b.kunden} Kunden`}`}
                </div>
              </div>
              <MoreActionsMenu label={`Aktionen für ${b.name}`} items={aktionen(b)} ghost schwebend />
            </li>
          ))}
        </ul>
      )}
      {vorschlaege.length > 0 && aktiv.length < BEDINGUNG_VORSCHLAEGE.length && (
        <div className="stack" style={{ gap: 8 }}>
          <span className="small muted">Häufig gebraucht:</span>
          <div className="chip-row">
            {vorschlaege.map((v) => (
              <button key={v.name} type="button" className="chip" disabled={busy} onClick={() => setOffen({ id: null, ...v })}>
                {v.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn" disabled={busy} onClick={() => setOffen("neu")}>
          Neue Zahlungsbedingung
        </button>
      </div>
      {archiv.length > 0 && (
        <EinklappAbschnitt id="zahlungsbedingungen-archiv" titel="Archiviert" kurz={String(archiv.length)} offen={archivOffen} onOffen={setArchivOffen}>
          <ul className="bedingungen-liste">
            {archiv.map((b) => (
              <li key={b.id}>
                <div>
                  {b.name}
                  <div className="small muted">{zielKurz(b)}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  aria-label={`${b.name} wiederherstellen`}
                  onClick={() => aendern(() => archivieren({ data: { id: b.id, archiviert: false } }), `„${b.name}“ steht wieder zur Auswahl.`)}
                >
                  Wiederherstellen
                </button>
              </li>
            ))}
          </ul>
        </EinklappAbschnitt>
      )}
      {offen && (
        <ZahlungsbedingungDialog
          bedingung={offen === "neu" ? null : offen}
          onClose={() => setOffen(null)}
          onSaved={async (gespeichert) => {
            await neuLaden();
            setOffen(null);
            setNotice({ tone: "ok", text: `„${gespeichert.name}“ ist gespeichert.` });
          }}
        />
      )}
    </section>
  );
}

const PREISARTEN: { value: PriceMode; label: string; hint: string }[] = [
  { value: "netto", label: "Netto", hint: "Du gibst Preise ohne Umsatzsteuer ein, sie kommt unter den Positionen dazu. Üblich bei Firmenkunden." },
  { value: "brutto", label: "Brutto", hint: "Du gibst Endpreise ein, die Umsatzsteuer ist darin enthalten. Üblich bei Privatkunden und im Handel." },
];

/** Netto oder brutto für neue Rechnungen und Angebote; am Kunden abweichend, im Beleg umschaltbar */
function PreisartCard({ priceMode, neuLaden }: KartenProps & { priceMode: PriceMode }) {
  const speichern = useServerFn(setFirmenPreisart);
  const { busy, notice, run } = useAction();
  return (
    <section className="card" aria-labelledby="preisart-heading">
      <h2 id="preisart-heading">Preise auf Belegen</h2>
      <NoticeBanner notice={notice} />
      <fieldset className="fieldset-plain stack" disabled={busy} style={{ gap: 12 }}>
        <legend className="visually-hidden">Preise auf neuen Rechnungen und Angeboten</legend>
        {PREISARTEN.map(({ value, label, hint }) => (
          <div className="checkbox-hinted" key={value}>
            <label className="checkbox">
              <input
                type="radio"
                name="preisart"
                checked={priceMode === value}
                aria-describedby={`preisart-${value}`}
                onChange={() =>
                  void run(async () => {
                    await speichern({ data: { priceMode: value } });
                    await neuLaden();
                  }, `Neue Rechnungen und Angebote beginnen mit ${label}preisen.`)
                }
              />
              {label}
            </label>
            <span id={`preisart-${value}`} className="field-hint">
              {hint}
            </span>
          </div>
        ))}
      </fieldset>
      <p className="small muted" style={{ margin: 0 }}>
        Am Kunden kannst du es anders festlegen, im Beleg jederzeit umschalten. Die REST-API rechnet weiter netto, wenn sie nichts anderes nennt.
      </p>
    </section>
  );
}
