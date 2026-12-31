import {
  amountError,
  computeInvoiceTotals,
  formatEuro,
  parseEuro,
  type PriceMode,
  TAX_TREATMENTS,
  formatTaxRate,
  leistungsdatum,
  umsatzSaetzeAm,
} from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { ContactCombobox, replaceContactChoice, savedAsChoice } from "../../components/ContactCombobox.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NewContactDialog } from "../../components/NewContactDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import { VerlassenNachfragen } from "../../components/VerlassenNachfragen.tsx";
import { useHeute } from "../../lib/heute.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { freieKorrekturAnlegenFn, type getKorrekturVorgaben } from "../../server/functions/openbuch-korrektur.ts";
import { BetroffeneRechnungen } from "../belegangaben/KorrekturFelder.tsx";
import type { Belegangaben } from "../belegangaben/vorgaben.ts";
import { GrundDrucken, StornoGrundFeld } from "../protokoll/StornoGrund.tsx";
import { KORREKTUR_STEUERFAELLE } from "./korrektur-steuerfaelle.ts";

type Vorgaben = Awaited<ReturnType<typeof getKorrekturVorgaben>>;
type Steuerfall = (typeof KORREKTUR_STEUERFAELLE)[number];
type Satz = 1900 | 1600 | 700 | 500 | 0;
type Zeile = { key: number; bezeichnung: string; betrag: string; satz: Satz };

const leereZeile = (key: number): Zeile => ({ key, bezeichnung: "", betrag: "", satz: 1900 });

function useKorrektur({ kunden: anfang, kleinunternehmer, priceMode }: Vorgaben) {
  const heute = useHeute();
  const [kunden, setKunden] = useState(anfang);
  const [kontaktId, setKontaktId] = useState("");
  const [datum, setDatum] = useState(heute);
  const [von, setVon] = useState("");
  const [bis, setBis] = useState("");
  const [steuerfall, setSteuerfall] = useState<Steuerfall>(kleinunternehmer ? "kleinunternehmer" : "regulaer");
  const [preisart, setPreisart] = useState<PriceMode>(priceMode);
  const [zeilen, setZeilen] = useState<Zeile[]>([leereZeile(1)]);
  const [rechnungen, setRechnungen] = useState<NonNullable<Belegangaben["concerns"]>>([]);
  const [grund, setGrund] = useState("");
  const [drucken, setDrucken] = useState(false);
  const mitSteuer = TAX_TREATMENTS[steuerfall].showsVat;
  /** Danach richten sich die Steuersätze: 16 % und 5 % nur im 2. Halbjahr 2020 (wie freieKorrekturIssues) */
  const leistungstag = leistungsdatum({
    belegdatum:
      rechnungen
        .map((r) => r.issueDate)
        .sort()
        .at(-1) || datum,
    leistungVon: von || null,
    leistungBis: bis || null,
  });
  const cents = (z: Zeile) => parseEuro(z.betrag) ?? 0;
  const fehler: Record<string, string | null> = {
    kunde: kontaktId ? null : "Wähle den Kunden.",
    bis: von && bis && bis < von ? "Der Zeitraum endet vor seinem Beginn." : null,
    rechnungen: rechnungen.some((r) => !r.number.trim() || !r.issueDate) ? "Trag zu jeder Rechnung Nummer und Datum ein." : null,
  };
  for (const z of zeilen) {
    fehler[`bezeichnung${z.key}`] = z.bezeichnung.trim() ? null : "Trag ein, wofür die Gutschrift ist.";
    fehler[`betrag${z.key}`] = cents(z) > 0 ? null : amountError("den Betrag ohne Minus", 119_00);
  }
  const pruefung = useSubmitCheck(fehler, { feldregeln: true });
  const summen = computeInvoiceTotals(
    zeilen.map((z) => ({ quantity: 1000, unitPrice: Math.max(0, cents(z)), taxRate: mitSteuer ? z.satz : 0 })),
    mitSteuer ? preisart : "netto",
  );
  const eingabe = () => ({
    contactId: kontaktId,
    issueDate: datum,
    serviceFrom: von || null,
    serviceTo: bis || null,
    taxTreatment: steuerfall,
    priceMode: preisart,
    lines: zeilen.map((z) => ({ description: z.bezeichnung.trim(), amount: cents(z), taxRate: z.satz })),
    concerns: rechnungen.length > 0 ? rechnungen : null,
    reason: grund.trim() || null,
    reasonPrinted: drucken && grund.trim() !== "",
  });
  const geaendert = Boolean(kontaktId || von || bis || grund || rechnungen.length > 0 || zeilen.length > 1 || zeilen.some((z) => z.bezeichnung || z.betrag));
  const setzeZeile = (key: number, teil: Partial<Zeile>) => setZeilen((alle) => alle.map((z) => (z.key === key ? { ...z, ...teil } : z)));
  const kopf = { kunden, setKunden, kontaktId, setKontaktId, datum, setDatum, von, setVon, bis, setBis, steuerfall, setSteuerfall, preisart, setPreisart };
  const inhalt = { zeilen, setZeilen, setzeZeile, rechnungen, setRechnungen, grund, setGrund, drucken, setDrucken };
  return { ...kopf, ...inhalt, leistungstag, mitSteuer, summen, pruefung, eingabe, geaendert };
}

type Zustand = ReturnType<typeof useKorrektur>;
type Eigene = Awaited<ReturnType<typeof freieKorrekturAnlegenFn>>["eigene"];

/** Rechnungskorrektur ohne Rechnung in den Büchern: legt den Entwurf an, der danach wie jeder andere bearbeitet und festgeschrieben wird */
export function KorrekturForm({ vorgaben }: { vorgaben: Vorgaben }) {
  const z = useKorrektur(vorgaben);
  const navigate = useNavigate();
  const anlegen = useServerFn(freieKorrekturAnlegenFn);
  const { busy, notice, run } = useAction();
  const [eigene, setEigene] = useState<Eigene>([]);
  return (
    <section className="card" aria-label="Angaben zur Korrektur">
      <VerlassenNachfragen geaendert={z.geaendert} />
      <form
        ref={z.pruefung.form}
        noValidate
        className="stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (!z.pruefung.check()) return;
          void run(async () => {
            const { id, eigene: inOpenBuch } = await anlegen({ data: z.eingabe() });
            setEigene(inOpenBuch);
            if (id) await navigate({ to: "/rechnungen/$id", params: { id }, ignoreBlocker: true });
          });
        }}
      >
        <p className="small muted" style={{ margin: 0 }}>
          Für Jahresbonus, nachträglichen Rabatt oder eine Rechnung aus deinem früheren Programm. Eine Rechnung aus OpenBuch korrigierst du an der Rechnung
          selbst.
        </p>
        <KundeFeld z={z} />
        <div className="form-row cols-3">
          <Field label="Datum">{(control) => <DatumFeld {...control} value={z.datum} onChange={z.setDatum} required />}</Field>
          <Field label="Leistungen vom">{(control) => <DatumFeld {...control} value={z.von} onChange={z.setVon} />}</Field>
          <Field label="bis" error={z.pruefung.error("bis")}>
            {(control) => <DatumFeld {...control} value={z.bis} onChange={z.setBis} />}
          </Field>
        </div>
        <BetroffeneRechnungen value={z.rechnungen} error={z.pruefung.error("rechnungen") ?? undefined} onChange={z.setRechnungen} />
        {!vorgaben.kleinunternehmer && <SteuerFelder z={z} />}
        <Zeilen z={z} />
        <div className="form-row cols-2">
          <StornoGrundFeld art="korrektur" onChange={z.setGrund} />
        </div>
        <GrundDrucken checked={z.drucken} disabled={!z.grund.trim()} onChange={z.setDrucken} />
        <p style={{ margin: 0 }}>
          Gutschrift für den Kunden: <strong className="amount">{formatEuro(z.summen.gross)}</strong>
          {z.summen.tax > 0 && <span className="muted">, darin {formatEuro(z.summen.tax)} Umsatzsteuer</span>}
        </p>
        <EigeneRechnungen eigene={eigene} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Legt an …" : "Entwurf anlegen"}
          </button>
        </div>
      </form>
    </section>
  );
}

/** Genannte Rechnungen, die in OpenBuch stehen: Dort sind Steuersatz und Höchstbetrag bekannt */
function EigeneRechnungen({ eigene }: { eigene: Eigene }) {
  if (eigene.length === 0) return null;
  return (
    <div className="banner banner-danger" role="alert">
      <span>
        {eigene.length === 1 ? "Diese Rechnung steht in OpenBuch, korrigiere sie dort: " : "Diese Rechnungen stehen in OpenBuch, korrigiere jede dort: "}
        {eigene.map(({ id, number }, i) => (
          <span key={id}>
            {i > 0 && ", "}
            <Link to="/rechnungen/$id" params={{ id }}>
              {number}
            </Link>
          </span>
        ))}
        . Bei einem Bonus über mehrere Rechnungen nenn nur den Zeitraum.
      </span>
    </div>
  );
}

function KundeFeld({ z }: { z: Zustand }) {
  const [neuerKunde, setNeuerKunde] = useState<string | null>(null);
  return (
    <>
      <Field label="Kunde" error={z.pruefung.error("kunde")}>
        {(control) => (
          <ContactCombobox
            {...control}
            rolle="kunde"
            contacts={z.kunden}
            contactId={z.kontaktId}
            onChoose={z.setKontaktId}
            onCreate={setNeuerKunde}
            onContactSaved={(saved) => z.setKunden((liste) => replaceContactChoice(liste, saved, "kunde"))}
          />
        )}
      </Field>
      <NewContactDialog
        rolle="kunde"
        name={neuerKunde}
        onSaved={(saved) => {
          z.setKunden((liste) => [...liste.filter((k) => k.id !== saved.id), savedAsChoice(saved)]);
          z.setKontaktId(saved.id);
        }}
        onPickExisting={z.setKontaktId}
        onClose={() => setNeuerKunde(null)}
      />
    </>
  );
}

function SteuerFelder({ z }: { z: Zustand }) {
  return (
    <div className="form-row cols-2" style={{ alignItems: "end" }}>
      <Field label="Umsatzsteuer">
        {(control) => (
          <select {...control} value={z.steuerfall} onChange={(e) => z.setSteuerfall(e.target.value as Steuerfall)}>
            {KORREKTUR_STEUERFAELLE.filter((fall) => fall !== "kleinunternehmer").map((fall) => (
              <option key={fall} value={fall}>
                {TAX_TREATMENTS[fall].label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {z.mitSteuer && (
        <div>
          <Segmented
            label="Beträge netto oder brutto"
            options={[
              { value: "netto", label: "Netto", name: "Beträge ohne Umsatzsteuer" },
              { value: "brutto", label: "Brutto", name: "Beträge mit Umsatzsteuer" },
            ]}
            value={z.preisart}
            onChange={z.setPreisart}
          />
        </div>
      )}
    </div>
  );
}

function Zeilen({ z }: { z: Zustand }) {
  const mehrere = z.zeilen.length > 1;
  const nr = (index: number) => (mehrere ? ` ${index + 1}` : "");
  return (
    <div className="stack" style={{ gap: 8 }}>
      {z.zeilen.map((zeile, index) => (
        <div key={zeile.key} className={z.mitSteuer || mehrere ? "form-row cols-3" : "form-row cols-2"} style={{ alignItems: "end" }}>
          <Field label={`Wofür${nr(index)}`} error={z.pruefung.error(`bezeichnung${zeile.key}`)}>
            {(control) => (
              <input
                {...control}
                value={zeile.bezeichnung}
                maxLength={500}
                placeholder="Jahresbonus 2026"
                onChange={(e) => z.setzeZeile(zeile.key, { bezeichnung: e.target.value })}
              />
            )}
          </Field>
          <Field label={`Betrag${z.mitSteuer ? ` ${z.preisart}` : ""}${nr(index)}`} error={z.pruefung.error(`betrag${zeile.key}`)}>
            {(control) => (
              <input
                {...control}
                className="amount"
                inputMode="decimal"
                value={zeile.betrag}
                onChange={(e) => z.setzeZeile(zeile.key, { betrag: e.target.value })}
              />
            )}
          </Field>
          <div className="actions" style={{ alignItems: "end", flexWrap: "nowrap" }}>
            {z.mitSteuer && (
              <Field label={`Steuersatz${nr(index)}`}>
                {(control) => (
                  <select {...control} value={zeile.satz} onChange={(e) => z.setzeZeile(zeile.key, { satz: Number(e.target.value) as Satz })}>
                    {[...new Set([...umsatzSaetzeAm(z.leistungstag), zeile.satz])].map((satz) => (
                      <option key={satz} value={satz}>
                        {formatTaxRate(satz)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            {mehrere && (
              <button type="button" className="btn" onClick={() => z.setZeilen((alle) => alle.filter((a) => a.key !== zeile.key))}>
                Entfernen
              </button>
            )}
          </div>
        </div>
      ))}
      <div className="actions">
        <button type="button" className="btn btn-sm" onClick={() => z.setZeilen((alle) => [...alle, leereZeile(Math.max(...alle.map((a) => a.key)) + 1)])}>
          Weiterer Betrag
        </button>
      </div>
    </div>
  );
}
