import {
  type BareinnahmeAngabe,
  type Cents,
  cashDifferenceText,
  formatEuro,
  isKapitalgesellschaft,
  kleinunternehmerImMonat,
  ownerLabels,
  parseEuro,
  type Tageseinnahme,
  tageseinnahmeBar,
  tageseinnahmeFehler,
} from "@haben/core";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FilePicker } from "../../components/FilePicker.tsx";
import { GbrPartnerSelect } from "../../components/GbrPartnerSelect.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { VerlassenNachfragen } from "../../components/VerlassenNachfragen.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { nachtragAus, NachtragFeld } from "../../openbuch/ladenkasse/NachtragFeld.tsx";
import { bucheTageseinnahmeFn, getBestandAm, getTagesformular } from "../../server/functions/kasse.ts";
import styles from "../../styles/kasse.css?url";
import type { BankKostenwahl } from "./-bank-kostenstellen.tsx";
import { KasseKostenstellen } from "./-kasse-kostenstellen.tsx";
import { KartenFelder, type Kartenzeile, OhneUmsatz, UmsatzFelder } from "./-kasse-tag-felder.tsx";

export const Route = createFileRoute("/_app/kasse_/tageseinnahme")({
  loader: () => getTagesformular(),
  head: () => ({ meta: [{ title: tabTitel("Tageseinnahme") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: TageseinnahmeSeite,
});

type Daten = Awaited<ReturnType<typeof getTagesformular>>;

const LEER = { zNummer: "", kasse: "", trinkgeld: "", privatentnahme: "", zurBank: "", gezaehlt: "" };
type Felder = typeof LEER;

/** Leer zählt als 0; null, wenn der Text kein Betrag ist */
const betragAus = (text: string): Cents | null => (text.trim() === "" ? 0 : parseEuro(text));
const BETRAG_FEHLER = "Gib einen Betrag wie 12,50 ein.";

/** Steuersätze, die am Tag gelten: als Kleinunternehmer nur ohne Umsatzsteuer */
const saetzeAm = (kleinunternehmer: boolean): BareinnahmeAngabe[] =>
  kleinunternehmer
    ? [{ behandlung: "kleinunternehmer", steuersatz: 0 }]
    : [
        { behandlung: "regulaer", steuersatz: 1900 },
        { behandlung: "regulaer", steuersatz: 700 },
        { behandlung: "steuerfrei", steuersatz: 0 },
      ];
const schluessel = (s: BareinnahmeAngabe) => `${s.behandlung}:${s.steuersatz}`;

const naechsteNummer = (daten: Daten, kasse: string) => {
  const letzte = daten.kassen.find((k) => k.kasse.toLowerCase() === kasse.trim().toLowerCase())?.letzte ?? null;
  return letzte === null ? "" : String(letzte + 1);
};

/** Bestand am Ende des gewählten Tages: Wer nachträgt, zählt gegen den Tag, nicht gegen heute */
function useBestand(daten: Daten, datum: string): Cents {
  const laden = useServerFn(getBestandAm);
  const [stand, setStand] = useState({ datum: daten.today, bestand: daten.bestand });
  useEffect(() => {
    const lauf = { gilt: true };
    if (datum && datum <= daten.today) void laden({ data: datum }).then((bestand) => lauf.gilt && setStand({ datum, bestand }));
    return () => {
      lauf.gilt = false;
    };
  }, [laden, datum, daten.today]);
  return stand.bestand;
}

function useTag(daten: Daten) {
  const [datum, setDatum] = useState(daten.today);
  const vorgabe = daten.kassen[0]?.kasse ?? "";
  const [felder, setFelder] = useState<Felder>({ ...LEER, kasse: vorgabe, zNummer: naechsteNummer(daten, vorgabe) });
  const [umsatz, setUmsatz] = useState<Record<string, string>>({});
  const [karten, setKarten] = useState<Kartenzeile[]>(() => daten.anbieter.slice(0, 3).map((anbieter) => ({ id: anbieter, anbieter, betrag: "" })));
  const [ausgezahlt, setAusgezahlt] = useState(true);
  const saetze = saetzeAm(kleinunternehmerImMonat(daten.kleinunternehmer, datum || daten.today));
  const zahl = (text: string) => betragAus(text) ?? 0;
  const mitBetrag = karten.filter((k) => k.betrag.trim() !== "" || k.anbieter.trim() !== "");
  const tag: Tageseinnahme = {
    datum,
    zNummer: felder.zNummer.trim() === "" ? null : Number(felder.zNummer),
    kasse: felder.kasse.trim(),
    umsaetze: saetze.map((steuer) => ({ steuer, betrag: zahl(umsatz[schluessel(steuer)] ?? "") })).filter((u) => u.betrag > 0),
    karten: mitBetrag.map((k) => ({ anbieter: k.anbieter.trim(), betrag: zahl(k.betrag) })).filter((k) => k.betrag > 0),
    trinkgeld: zahl(felder.trinkgeld),
    trinkgeldAusgezahlt: ausgezahlt,
    privatentnahme: zahl(felder.privatentnahme),
    zurBank: zahl(felder.zurBank),
  };
  // Eine getippte 0 sagt, dass der Tag keinen Umsatz hatte; ein leeres Feld ist vielleicht nur vergessen
  const ohneUmsatz = tag.zNummer !== null && saetze.some((s) => betragAus(umsatz[schluessel(s)] || "leer") === 0);
  const falsch = (text: string) => ((betragAus(text) ?? -1) < 0 ? BETRAG_FEHLER : null);
  const fehler: Record<string, string | null> = {
    ...Object.fromEntries(
      saetze.map((s, i) => [
        schluessel(s),
        falsch(umsatz[schluessel(s)] ?? "") ??
          (i === 0 && tag.umsaetze.length === 0 && !ohneUmsatz ? "Trage den Umsatz des Tages ein, ohne Umsatz eine 0." : null),
      ]),
    ),
    ...Object.fromEntries(karten.map((k) => [k.id, falsch(k.betrag) ?? (zahl(k.betrag) > 0 && !k.anbieter.trim() ? "Nenne den Anbieter." : null)])),
    ...Object.fromEntries((["trinkgeld", "privatentnahme", "zurBank", "gezaehlt"] as const).map((k) => [k, falsch(felder[k])])),
    zNummer: tag.zNummer === null || (Number.isInteger(tag.zNummer) && tag.zNummer > 0) ? null : "Die Z-Nummer ist eine ganze Zahl.",
  };
  const setze = (teil: Partial<Felder>) => setFelder((alt) => ({ ...alt, ...teil }));
  const geaendert = Object.values(umsatz).some(Boolean) || karten.some((k) => k.betrag) || Boolean(felder.gezaehlt || felder.trinkgeld);
  return { datum, setDatum, felder, setze, umsatz, setUmsatz, karten, setKarten, ausgezahlt, setAusgezahlt, saetze, tag, fehler, geaendert };
}

function TageseinnahmeSeite() {
  const daten = Route.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const buche = useServerFn(bucheTageseinnahmeFn);
  const { busy, notice, setNotice, run } = useAction();
  const z = useTag(daten);
  const { tag, felder, setze, fehler } = z;
  const [kosten, setKosten] = useState<BankKostenwahl>({});
  const bestand = useBestand(daten, tag.datum);
  const pruefung = useSubmitCheck<string>(fehler, { feldregeln: true });
  const kasse = daten.kassen.find((k) => k.kasse.toLowerCase() === tag.kasse.toLowerCase());
  // Neben der laufenden Ladenkasse zählt nur der Z-Bon einer anderen Kasse, mit Name und Nummer
  const neben = daten.ladenkasse && tag.datum >= daten.ladenkasse.seit ? daten.ladenkasse : null;
  const erwartet = kasse?.letzte ? kasse.letzte + 1 : null;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pruefung.check()) return;
    const problem = tageseinnahmeFehler(tag);
    if (problem) return setNotice({ tone: "danger", text: problem });
    const form = new FormData(event.currentTarget);
    const upload = new FormData();
    const gezaehlt = felder.gezaehlt.trim() === "" ? null : betragAus(felder.gezaehlt);
    upload.set(
      "angaben",
      JSON.stringify({ ...tag, gezaehlt, partnerNumber: Number(form.get("partnerNumber")) || undefined, nachtrag: nachtragAus(form), ...kosten }),
    );
    const file = form.get("file");
    if (file instanceof File && file.name) upload.set("file", file);
    void run(async () => {
      await buche({ data: upload });
      await router.invalidate();
      // Ohne Umsatz steht nichts im Kassenbuch: Hier bleiben, wo der Z-Bon aufgeführt ist
      if (tag.umsaetze.length > 0) return navigate({ to: "/kasse", ignoreBlocker: true });
      setze({ ...LEER, kasse: tag.kasse, zNummer: String(tag.zNummer! + 1) });
      z.setUmsatz({});
      setNotice({ tone: "ok", text: `Z ${tag.zNummer} ohne Umsatz eingetragen.` });
    });
  }

  const betragFeld = (key: "trinkgeld" | "privatentnahme" | "zurBank", label: string, hint?: string) => (
    <Field label={`${label} (€)`} hint={hint} error={pruefung.error(key)}>
      {(control) => <input {...control} inputMode="decimal" placeholder="0,00" value={felder[key]} onChange={(e) => setze({ [key]: e.target.value })} />}
    </Field>
  );

  return (
    <>
      <VerlassenNachfragen geaendert={z.geaendert && !busy} />
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/kasse">Kasse</Link>
          </div>
          <h1>Tageseinnahme</h1>
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Übertrage die Summen vom Z-Bon. OpenBuch bucht den Umsatz je Steuersatz und nimmt die Kartenzahlungen gleich wieder aus der Kasse, bis der Anbieter sie
        auszahlt. Hast du viele Tage, <Link to="/kasse/einlesen">lies den Export deiner Kasse ein</Link>.
      </p>
      <form ref={pruefung.form} noValidate onSubmit={onSubmit} aria-label="Tageseinnahme eintragen">
        <fieldset className="fieldset-plain zaehlen" disabled={busy}>
          <div className="stack" style={{ gap: 16 }}>
            <section className="card" aria-labelledby="tag-zbon">
              <h2 id="tag-zbon">Z-Bon</h2>
              <div className="form-grid">
                <Field label="Tag">{(control) => <DatumFeld {...control} value={z.datum} onChange={z.setDatum} max={daten.today} required />}</Field>
                <Field
                  label={neben ? "Z-Nummer" : "Z-Nummer (optional)"}
                  error={pruefung.error("zNummer")}
                  hint={
                    erwartet !== null &&
                    tag.zNummer !== null &&
                    tag.zNummer !== erwartet &&
                    `Nach Z ${kasse!.letzte} kommt Z ${erwartet}. Prüfe, ob ein Tag fehlt.`
                  }
                >
                  {(control) => <input {...control} inputMode="numeric" value={felder.zNummer} onChange={(e) => setze({ zNummer: e.target.value })} />}
                </Field>
                <Field
                  label={neben ? "Kasse" : "Kasse (optional)"}
                  hint={
                    neben
                      ? `Name der anderen Kasse. Die Tage deiner Ladenkasse „${neben.name}“ bucht OpenBuch selbst.`
                      : "Nur bei mehreren Kassen: Jede zählt ihre Z-Bons selbst."
                  }
                >
                  {(control) => (
                    <>
                      <input
                        {...control}
                        maxLength={60}
                        list="kassen"
                        value={felder.kasse}
                        onChange={(e) => setze({ kasse: e.target.value, zNummer: naechsteNummer(daten, e.target.value) })}
                      />
                      <datalist id="kassen">
                        {daten.kassen.map((k) => (
                          <option key={k.kasse} value={k.kasse} />
                        ))}
                      </datalist>
                    </>
                  )}
                </Field>
                <Field label="Z-Bon als Datei (optional)" hint="PDF, JPG oder PNG, höchstens 20 MB.">
                  {(control) => <FilePicker {...control} name="file" accept="application/pdf,image/jpeg,image/png" />}
                </Field>
                {!(tag.kasse && tag.zNummer) && <NachtragFeld ladenkasse={daten.ladenkasse} datum={tag.datum} />}
              </div>
              <Luecken daten={daten} />
              <OhneUmsatz tage={daten.ohneUmsatz} onNotice={setNotice} />
            </section>
            <UmsatzFelder saetze={z.saetze} umsatz={z.umsatz} schluessel={schluessel} fehler={pruefung.error} onChange={z.setUmsatz} />
            <KartenFelder zeilen={z.karten} anbieter={daten.anbieter} fehler={pruefung.error} onChange={z.setKarten} />
            <section className="card" aria-labelledby="tag-weiteres">
              <h2 id="tag-weiteres">Trinkgeld und Geld aus der Kasse</h2>
              <div className="form-grid">
                {betragFeld("trinkgeld", "Trinkgeld für Angestellte auf Karte", "In den Kartenzahlungen enthalten. Dein eigenes Trinkgeld gehört zum Umsatz.")}
                {tag.trinkgeld > 0 && (
                  <label className="checkbox" style={{ alignSelf: "center" }}>
                    <input type="checkbox" checked={z.ausgezahlt} onChange={(e) => z.setAusgezahlt(e.target.checked)} />
                    <span>Bar aus der Kasse ausgezahlt</span>
                  </label>
                )}
                {betragFeld("privatentnahme", isKapitalgesellschaft(daten.rechtsform) ? ownerLabels(daten.rechtsform).cashOut : "Privat entnommen")}
                {betragFeld("zurBank", "Zur Bank gebracht")}
                {daten.gbrPartners && tag.privatentnahme > 0 && <GbrPartnerSelect partners={daten.gbrPartners} />}
                <KasseKostenstellen art="einnahme" kostenstellen={daten.kostenstellen} wert={kosten} onChange={setKosten} />
              </div>
            </section>
          </div>
          <Abschluss
            bestand={bestand}
            bar={tageseinnahmeBar(tag)}
            gezaehlt={felder.gezaehlt}
            fehler={pruefung.error("gezaehlt")}
            onGezaehlt={(gezaehlt) => setze({ gezaehlt })}
          >
            <NoticeBanner notice={notice} />
            <div className="actions">
              <Link to="/kasse" className="btn">
                Abbrechen
              </Link>
              <button type="submit" className="btn btn-primary">
                {busy ? "Bucht …" : "Buchen"}
              </button>
            </div>
          </Abschluss>
        </fieldset>
      </form>
    </>
  );
}

function Luecken({ daten }: { daten: Daten }) {
  const luecken = daten.kassen.filter((k) => k.fehlend.length > 0);
  if (luecken.length === 0) return null;
  return (
    <div className="banner" role="status">
      <span>
        {luecken.map((k) => (
          <span key={k.kasse} style={{ display: "block" }}>
            {k.kasse && `${k.kasse}: `}
            {k.fehlend.length === 1 ? "Es fehlt" : "Es fehlen"} {k.fehlend.map((n) => `Z ${n}`).join(", ")}
            {k.fehlend.length >= 5 && " und vielleicht weitere"}.
          </span>
        ))}
        Eine Lücke fällt bei einer Prüfung auf. Trage den Tag nach.
      </span>
    </div>
  );
}

/** Was in der Kasse sein müsste, daneben das gezählte Geld */
function Abschluss({
  bestand,
  bar,
  gezaehlt,
  fehler,
  onGezaehlt,
  children,
}: {
  bestand: Cents;
  bar: Cents;
  gezaehlt: string;
  fehler: string | undefined;
  onGezaehlt: (text: string) => void;
  children: React.ReactNode;
}) {
  const soll = bestand + bar;
  const ist = gezaehlt.trim() === "" ? null : betragAus(gezaehlt);
  const differenz = ist === null ? null : ist - soll;
  return (
    <section className="card sticky-panel" aria-labelledby="tag-abschluss">
      <h2 id="tag-abschluss">In der Kasse</h2>
      <dl className="facts zaehlen-ergebnis">
        <dt>Bestand bisher</dt>
        <dd className="num">{formatEuro(bestand)}</dd>
        <dt>Bar an diesem Tag</dt>
        <dd className="num">{formatEuro(bar)}</dd>
        <dt>Müsste drin sein</dt>
        <dd className="kpi-value">{formatEuro(soll)}</dd>
      </dl>
      <Field
        label="Gezählt (€, optional)"
        error={fehler}
        hint={differenz !== null && `${cashDifferenceText(differenz)}${differenz === 0 ? "" : ` ${formatEuro(Math.abs(differenz))}`}`}
        announceHint
      >
        {(control) => <input {...control} inputMode="decimal" placeholder="0,00" value={gezaehlt} onChange={(e) => onGezaehlt(e.target.value)} />}
      </Field>
      {differenz !== null && differenz !== 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          Die Differenz bucht OpenBuch nicht von selbst. Auf der Seite Kasse kannst du sie danach buchen.
        </p>
      )}
      {children}
    </section>
  );
}
