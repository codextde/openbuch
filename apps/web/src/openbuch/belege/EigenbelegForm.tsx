import { amountError, formatEuro, ownerLabels, parseEuro } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { CategoryCombobox } from "../../components/CategoryCombobox.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { VerlassenNachfragen } from "../../components/VerlassenNachfragen.tsx";
import { useHeute } from "../../lib/heute.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { eigenbelegErfassenFn, type getEigenbelegVorgaben } from "../../server/functions/openbuch-ohne-datei.ts";
import { ladestrom, type LadestromEingabe } from "./ladestrom.ts";
import { useRecht } from "../rechte/use-recht.tsx";

type Vorgaben = Awaited<ReturnType<typeof getEigenbelegVorgaben>>;
type Art = "ausgabe" | "laden";
type Zahlweg = "privat" | "bank" | "kasse";

const LADEGRUND = "Strom zu Hause geladen, die Stromrechnung läuft auf den Haushalt.";
const leereLadung = { fahrzeug: "", von: "", bis: "", zaehlerAnfang: "", zaehlerEnde: "", kwh: "", centJeKwh: "" };
type Ladung = typeof leereLadung;

const fehlt = (text: string, meldung: string) => (text.trim().length < 2 ? meldung : null);

function useEigenbeleg(vorgaben: Vorgaben) {
  const heute = useHeute();
  const [art, setArt] = useState<Art>("ausgabe");
  const [datum, setDatum] = useState(heute);
  const [empfaenger, setEmpfaenger] = useState("");
  const [wofuer, setWofuer] = useState("");
  const [betrag, setBetrag] = useState("");
  const [category, setCategory] = useState("");
  const [payment, setPayment] = useState<Zahlweg>("privat");
  const [warum, setWarum] = useState("");
  const [laden, setLaden] = useState<Ladung>(leereLadung);
  const strom = art === "laden" ? ladestrom(laden) : null;
  const cents = art === "laden" ? (strom?.betrag ?? null) : parseEuro(betrag);
  const pruefung = useSubmitCheck(
    {
      empfaenger: fehlt(empfaenger, art === "laden" ? "Trag deinen Stromanbieter ein." : "Trag ein, wer das Geld bekommen hat."),
      wofuer: art === "laden" ? null : fehlt(wofuer, "Trag ein, wofür das Geld war."),
      betrag: art === "ausgabe" && (cents === null || cents <= 0) ? amountError("den Betrag", 12_50) : null,
      category: category ? null : "Wähl eine Kategorie.",
      warum: art === "laden" ? null : fehlt(warum, "Trag ein, warum es keine Rechnung gibt."),
      fahrzeug: art === "laden" ? fehlt(laden.fahrzeug, "Trag Auto und Kennzeichen ein.") : null,
      zeitraum: art === "laden" && (!laden.von || !laden.bis || laden.von > laden.bis) ? "Trag Anfang und Ende des Zeitraums ein." : null,
      menge: art === "laden" && laden.centJeKwh.trim() && !strom ? "Trag die kWh oder beide Zählerstände ein." : null,
      preis: art === "laden" && !laden.centJeKwh.trim() ? "Trag den Preis je kWh aus deinem Stromvertrag ein." : null,
    },
    { feldregeln: true },
  );
  function waehleArt(neu: Art) {
    setArt(neu);
    const kfz = vorgaben.categories.some((k) => k.value === "kfzBetrieb");
    if (neu === "laden" && !category && kfz) setCategory("kfzBetrieb");
  }
  const angaben = (buchen: boolean) => ({
    datum,
    empfaenger,
    wofuer: art === "laden" ? `Strom für ${laden.fahrzeug.trim()}, zu Hause geladen` : wofuer,
    warum: art === "laden" ? LADEGRUND : warum,
    betrag: cents ?? 0,
    category: category as "kfzBetrieb",
    payment,
    laden: art === "laden" ? laden : null,
    buchen,
  });
  const geaendert = [empfaenger, wofuer, betrag, warum, ...Object.values(laden)].some((text) => text.trim() !== "");
  const felder = {
    datum,
    setDatum,
    empfaenger,
    setEmpfaenger,
    wofuer,
    setWofuer,
    betrag,
    setBetrag,
    category,
    setCategory,
    payment,
    setPayment,
    warum,
    setWarum,
  };
  return { art, waehleArt, laden, setLaden, strom, cents, pruefung, angaben, geaendert, ...felder };
}

type Zustand = ReturnType<typeof useEigenbeleg>;

/** Ausgabe ohne Rechnung oder Quittung: OpenBuch schreibt den Eigenbeleg und bucht ihn ohne Vorsteuer */
export function EigenbelegForm({ vorgaben }: { vorgaben: Vorgaben }) {
  const z = useEigenbeleg(vorgaben);
  const navigate = useNavigate();
  const erfassen = useServerFn(eigenbelegErfassenFn);
  const { busy, notice, run } = useAction();
  const darfBuchen = useRecht("buchen");
  /** Gebucht hat es nicht geklappt: Der Entwurf steht, der Grund auch */
  const [entwurf, setEntwurf] = useState<{ id: string; grund: string } | null>(null);

  function speichern(buchen: boolean) {
    if (!z.pruefung.check()) return;
    void run(async () => {
      const { id, grund } = await erfassen({ data: z.angaben(buchen) });
      if (grund) setEntwurf({ id, grund });
      else await navigate({ to: "/belege/$id", params: { id }, ignoreBlocker: true });
    });
  }

  if (entwurf) {
    return (
      <section className="card" aria-label="Als Entwurf gespeichert">
        <div className="banner banner-info banner-aktion" role="status">
          <Icon name="info" size={18} />
          <span>Der Eigenbeleg liegt als Entwurf bei den Belegen. Gebucht ist er noch nicht: {entwurf.grund}</span>
          <Link to="/belege/$id" params={{ id: entwurf.id }} className="btn btn-sm">
            Beleg öffnen
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="card" aria-label="Angaben zur Ausgabe">
      <VerlassenNachfragen geaendert={z.geaendert} />
      <form
        ref={z.pruefung.form}
        noValidate
        className="stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          speichern(darfBuchen);
        }}
      >
        <Optionsfelder<Art>
          label="Was war das?"
          options={[
            { value: "ausgabe", label: "Ausgabe ohne Rechnung" },
            { value: "laden", label: "Betriebsauto zu Hause geladen" },
          ]}
          value={z.art}
          onChange={z.waehleArt}
        />
        {z.art === "laden" ? <LadenFelder z={z} /> : <AusgabeFelder z={z} />}
        <div className="form-row cols-2">
          <Field label="Kategorie" error={z.pruefung.error("category")}>
            {(control) => <CategoryCombobox {...control} categories={vorgaben.categories} value={z.category} onChoose={z.setCategory} required />}
          </Field>
          <Field label="Bezahlt">
            {(control) => (
              <select {...control} value={z.payment} onChange={(e) => z.setPayment(e.target.value as Zahlweg)}>
                <option value="privat">{ownerLabels(vorgaben.rechtsform).documentPaid}</option>
                <option value="bank">Geschäftskonto</option>
                <option value="kasse">Kasse</option>
              </select>
            )}
          </Field>
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          OpenBuch schreibt daraus einen Eigenbeleg als PDF{darfBuchen && " und bucht den ganzen Betrag als Ausgabe"}. Vorsteuer gibt es nur mit einer Rechnung
          (§ 15 Abs. 1 UStG).
        </p>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {darfBuchen && (
            <button type="button" className="btn" disabled={busy} onClick={() => speichern(false)}>
              Als Entwurf speichern
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {darfBuchen ? (busy ? "Bucht …" : "Erfassen und buchen") : busy ? "Speichert …" : "Als Entwurf speichern"}
          </button>
        </div>
      </form>
    </section>
  );
}

function AusgabeFelder({ z }: { z: Zustand }) {
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Datum der Ausgabe">{(control) => <DatumFeld {...control} value={z.datum} onChange={z.setDatum} required />}</Field>
        <Field label="Betrag" error={z.pruefung.error("betrag")}>
          {(control) => <input {...control} className="amount" inputMode="decimal" value={z.betrag} onChange={(e) => z.setBetrag(e.target.value)} />}
        </Field>
      </div>
      <Field label="Empfänger" error={z.pruefung.error("empfaenger")} hint="Wer das Geld bekommen hat, etwa „Parkhaus am Bahnhof, Regensburg“">
        {(control) => <input {...control} value={z.empfaenger} maxLength={200} onChange={(e) => z.setEmpfaenger(e.target.value)} />}
      </Field>
      <Field label="Wofür" error={z.pruefung.error("wofuer")} hint="So genau, dass es auch in ein paar Jahren noch klar ist">
        {(control) => <input {...control} value={z.wofuer} maxLength={300} onChange={(e) => z.setWofuer(e.target.value)} />}
      </Field>
      <Field label="Warum es keine Rechnung gibt" error={z.pruefung.error("warum")} hint="Etwa „Automat ohne Quittung“ oder „Quittung verloren“">
        {(control) => <input {...control} value={z.warum} maxLength={300} onChange={(e) => z.setWarum(e.target.value)} />}
      </Field>
    </>
  );
}

function LadenFelder({ z }: { z: Zustand }) {
  const { laden, setLaden, pruefung } = z;
  const setze = (teil: Partial<Ladung>) => setLaden({ ...laden, ...teil });
  const zahl = (name: keyof LadestromEingabe, label: string, hint?: string, error?: string) => (
    <Field label={label} hint={hint} error={error}>
      {(control) => <input {...control} className="amount" inputMode="decimal" value={laden[name]} onChange={(e) => setze({ [name]: e.target.value })} />}
    </Field>
  );
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Auto" error={pruefung.error("fahrzeug")} hint="Modell und Kennzeichen">
          {(control) => <input {...control} value={laden.fahrzeug} maxLength={100} onChange={(e) => setze({ fahrzeug: e.target.value })} />}
        </Field>
        <Field label="Stromanbieter" error={pruefung.error("empfaenger")}>
          {(control) => <input {...control} value={z.empfaenger} maxLength={200} onChange={(e) => z.setEmpfaenger(e.target.value)} />}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="Geladen von" error={pruefung.error("zeitraum")}>
          {(control) => <DatumFeld {...control} value={laden.von} onChange={(von) => setze({ von })} required />}
        </Field>
        <Field label="Geladen bis">
          {(control) => (
            <DatumFeld
              {...control}
              value={laden.bis}
              onChange={(bis) => {
                setze({ bis });
                if (bis) z.setDatum(bis);
              }}
              required
            />
          )}
        </Field>
      </div>
      <div className="form-row cols-2">
        {zahl("zaehlerAnfang", "Zählerstand am Anfang (kWh)")}
        {zahl("zaehlerEnde", "Zählerstand am Ende (kWh)")}
        {zahl("kwh", "Oder geladene kWh", "Etwa aus der App der Wallbox", pruefung.error("menge"))}
        {zahl("centJeKwh", "Preis je kWh in Cent", "Mit Umsatzsteuer, wie auf der Stromrechnung", pruefung.error("preis"))}
      </div>
      <p style={{ margin: 0 }} aria-live="polite">
        {z.strom ? (
          <>
            Das sind <strong>{formatEuro(z.strom.betrag)}</strong>.
          </>
        ) : (
          <span className="muted">Den Betrag rechnet OpenBuch aus Menge und Preis.</span>
        )}
      </p>
      <p className="small muted" style={{ margin: 0 }}>
        Heb die Stromrechnung und die Zählerstände dazu auf. Die Monatspauschalen fürs Laden gelten seit 2026 nicht mehr (BMF-Schreiben vom 11.11.2025).
      </p>
    </>
  );
}
