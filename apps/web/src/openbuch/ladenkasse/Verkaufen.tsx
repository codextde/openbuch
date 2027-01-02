import { type Cents, formatEuro } from "@haben/core";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { isDialogOpen } from "../../components/ConfirmDialog.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { Select } from "../../components/Select.tsx";
import { getKassenbon, setzeVerkaufFortFn } from "../../server/functions/ladenkasse.ts";
import { RechtLink } from "../rechte/use-recht.tsx";
import { Artikelwand, ZurUebersicht } from "./Artikelwand.tsx";
import { BarBezahlen, KarteBezahlen } from "./Bezahlen.tsx";
import type { Kassenartikel, Kassenstand, Ladenkasse, LetzterBeleg } from "./daten.ts";
import { artikelZuCode, leseEingabe, sucheArtikel } from "./eingabe.ts";
import { KarteAmGeraet } from "./KarteAmGeraet.tsx";
import { FreierBetrag, GeldBewegen, RechnungKassieren } from "./Kassendialoge.tsx";
import { qrBild, useBondruck } from "./Kassenbon.tsx";
import { type NeueWare, useVerkauf } from "./use-verkauf.ts";
import { kassenfehler } from "./verbindung.ts";
import { Warenkorb } from "./Warenkorb.tsx";

type Offen =
  | { art: "bar" | "karte" | "geraet" | "geld" | "rechnung" }
  | { art: "frei"; betrag: Cents | null; menge: number }
  | { art: "digital"; id: string; qr: string | null }
  | null;

const ausfallZeit = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" });
const alsWare = (a: Kassenartikel): NeueWare => ({ art: "artikel", artikelId: a.id, text: a.text, preis: a.preis, steuer: a.steuer });

/**
 * Tippt jemand oder schickt ein Scanner Zeichen, landen sie im Suchfeld, auch wenn der Fokus woanders steht. Von selbst
 * bekommt es ihn nur mit Maus oder Trackpad: Auf dem Tablet ginge sonst nach jedem Verkauf die Bildschirmtastatur auf.
 */
function useScannerfeld(imDialog: boolean) {
  const feld = useRef<HTMLInputElement>(null);
  const zurueck = () => {
    if (window.matchMedia("(pointer: fine)").matches) feld.current?.focus({ preventScroll: true });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: beim Öffnen und sobald ein Dialog zu ist
  useEffect(() => {
    if (!imDialog) zurueck();
  }, [imDialog]);
  useEffect(() => {
    const taste = (event: KeyboardEvent) => {
      const ziel = event.target as HTMLElement | null;
      if (event.key.length !== 1 || event.key === " " || event.ctrlKey || event.metaKey || event.altKey || isDialogOpen()) return;
      if (ziel?.closest("input, textarea, select, [role='combobox']")) return;
      feld.current?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, []);
  return { feld, zurueck };
}

function Kopf({ stand, kassen }: { stand: Kassenstand; kassen: Ladenkasse["kassen"] }) {
  const navigate = useNavigate();
  return (
    <header className="lk-kopf">
      <ZurUebersicht />
      {kassen.length > 1 ? (
        <Select
          label="Kasse"
          value={stand.id}
          onChange={(kasse) => void navigate({ to: "/ladenkasse/verkaufen", search: { kasse } })}
          options={kassen.map((k) => ({ value: k.id, label: k.name }))}
        />
      ) : (
        <h1>{stand.name}</h1>
      )}
      <span className="lk-kopf-rechts">
        {stand.test && <strong className="lk-test">Testkasse: kein Verkauf ist echt</strong>}
        <RechtLink to="/ladenkasse/abschluss" search={{ kasse: stand.id }} className="btn">
          Abschließen
        </RechtLink>
      </span>
    </header>
  );
}

/** Der Bildschirm an der Kasse: links die Artikel, rechts der Verkauf mit Summe und Bezahlen, alles ohne Scrollen erreichbar */
export function Verkaufen({ daten, stand }: { daten: Ladenkasse; stand: Kassenstand }) {
  const router = useRouter();
  const verkauf = useVerkauf(stand.id, stand.verkauf);
  const { drucke, druck } = useBondruck();
  const ladeBon = useServerFn(getKassenbon);
  const setzeFort = useServerFn(setzeVerkaufFortFn);
  const [suche, setSuche] = useState("");
  const [menge, setMenge] = useState(1);
  const [offen, setOffen] = useState<Offen>(stand.verkauf?.kartenzahlung ? { art: "geraet" } : null);
  const { feld, zurueck } = useScannerfeld(offen !== null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [letzter, setLetzter] = useState<LetzterBeleg | null>(stand.letzter ? { ...stand.letzter, tseAusgefallen: false } : null);

  const arbeite = async (arbeit: () => Promise<void>) => {
    setBusy(true);
    setFehler(null);
    try {
      await arbeit();
    } catch (error) {
      if (verkauf.beende(error)) setOffen(null);
      else setFehler(kassenfehler(error));
    } finally {
      setBusy(false);
    }
  };
  const schliesse = () => {
    setOffen(null);
    setFehler(null);
  };

  const nimmAuf = (ware: NeueWare, stueck: number) => {
    verkauf.nimmAuf(ware, stueck);
    setSuche("");
    setMenge(1);
    zurueck();
  };
  const enter = () => {
    const eingabe = leseEingabe(suche);
    if (eingabe.art === "leer") {
      if (verkauf.waren.length > 0) setOffen({ art: "bar" });
      return;
    }
    const stueck = eingabe.menge > 1 ? eingabe.menge : menge;
    if (eingabe.art === "menge") {
      setMenge(eingabe.menge);
      setSuche("");
      return;
    }
    if (eingabe.art === "betrag") {
      setOffen({ art: "frei", betrag: eingabe.betrag, menge: stueck });
      setSuche("");
      return;
    }
    const treffer = artikelZuCode(daten.artikel, eingabe.text) ?? einziger(sucheArtikel(daten.artikel, eingabe.text, 2));
    // Kennt der Bildschirm ihn nicht, fragt er den Server: Der Artikel kann eben erst angelegt sein
    nimmAuf(treffer ? alsWare(treffer) : { art: "code", code: eingabe.text }, stueck);
  };

  const kassiere = (zahlart: "bar" | "karte", gegeben: Cents | null, ohneGeraet?: string) =>
    arbeite(async () => {
      setLetzter(await verkauf.kassiere(zahlart, verkauf.summe, gegeben, ohneGeraet));
      setOffen(null);
    });
  const fertig = (beleg: LetzterBeleg) => {
    setLetzter(beleg);
    void router.invalidate();
  };
  const zeigeDigital = () =>
    arbeite(async () => {
      if (letzter) setOffen({ art: "digital", id: letzter.id, qr: (await ladeBon({ data: letzter.id })).link?.qr ?? null });
    });

  if (stand.verkauf?.ende)
    return (
      <Unvollendet
        ende={stand.verkauf.ende}
        busy={busy}
        fehler={fehler}
        onWeiter={() => arbeite(async () => void (await setzeFort({ data: stand.id }).then(() => router.invalidate())))}
      />
    );
  const meldung = verkauf.fehler ?? (offen ? null : fehler);
  return (
    <div className="lk">
      <Kopf stand={stand} kassen={daten.kassen} />
      {stand.problem && (
        <p className="banner banner-danger" role="alert">
          {stand.problem}
        </p>
      )}
      {stand.ausfall && (
        <p className="banner banner-warn" role="status">
          Die TSE ist seit {ausfallZeit.format(new Date(stand.ausfall.beginn))} ausgefallen: {stand.ausfall.grund} Du darfst weiterverkaufen, der Beleg weist
          darauf hin. Sag dem Inhaber sofort Bescheid.
        </p>
      )}
      {daten.grenze && verkauf.summe > 0 && verkauf.summe > daten.grenze.frei && (
        <p className="banner banner-danger" role="alert">
          Mit diesem Verkauf liegst du über {formatEuro(daten.grenze.grenze)} Umsatz in diesem Jahr. Schon er ist mit Umsatzsteuer (§ 19 Abs. 1 UStG), die Kasse
          würde ihn steuerfrei verkaufen. Brich ihn ab. Der Inhaber nimmt zuerst unter Einstellungen den Haken „Kleinunternehmer“ heraus, mit dem heutigen Tag
          bei „Regelbesteuerung ab“. Dann schließt du den Kassentag ab und verkaufst mit Umsatzsteuer weiter.
        </p>
      )}
      {meldung && (
        <p className="banner banner-danger" role="alert">
          {meldung}
        </p>
      )}
      <main className="lk-flaeche">
        <section className="lk-waren" aria-label="Artikel">
          <Artikelwand
            artikel={daten.artikel}
            suche={suche}
            onSuche={setSuche}
            onEnter={enter}
            onArtikel={(a) => nimmAuf(alsWare(a), menge)}
            menge={menge}
            feld={feld}
          />
          <div className="lk-mehr">
            <button type="button" className="btn" onClick={() => setOffen({ art: "frei", betrag: null, menge })}>
              Freier Betrag
            </button>
            <button type="button" className="btn" disabled={verkauf.waren.length > 0} onClick={() => setOffen({ art: "rechnung" })}>
              Rechnung kassieren
            </button>
            <button type="button" className="btn" disabled={verkauf.waren.length > 0} onClick={() => setOffen({ art: "geld" })}>
              Geld bewegen
            </button>
          </div>
        </section>
        <Warenkorb
          waren={verkauf.waren}
          summe={verkauf.summe}
          letzter={letzter}
          busy={busy || Boolean(stand.problem)}
          onMenge={verkauf.setzeMenge}
          onAbbrechen={() => void arbeite(verkauf.verwirf).then(zurueck)}
          onBar={() => setOffen({ art: "bar" })}
          onKarte={() => setOffen({ art: stand.kartengeraet ? "geraet" : "karte" })}
          onDrucken={() => letzter && void arbeite(() => drucke(letzter.id))}
          onQr={() => void zeigeDigital()}
        />
      </main>
      {offen?.art === "bar" && (
        <BarBezahlen
          summe={verkauf.summe}
          heute={stand.heute}
          busy={busy}
          fehler={fehler}
          onClose={schliesse}
          onBezahlt={(gegeben) => void kassiere("bar", gegeben)}
        />
      )}
      {offen?.art === "karte" && (
        <KarteBezahlen
          summe={verkauf.summe}
          geraet={stand.kartengeraet}
          busy={busy}
          fehler={fehler}
          onClose={schliesse}
          onBezahlt={(grund) => void kassiere("karte", null, grund)}
        />
      )}
      {offen?.art === "geraet" && (
        <KarteAmGeraet
          summe={verkauf.summe}
          geraet={stand.kartengeraet ?? ""}
          laufend={stand.verkauf?.kartenzahlung ?? null}
          verkauf={verkauf.fertigErfasst}
          onFertig={(beleg) => {
            setLetzter(beleg);
            verkauf.bezahlt();
            schliesse();
          }}
          onFehler={(error) => {
            if (!verkauf.beende(error)) return false;
            schliesse();
            return true;
          }}
          onClose={schliesse}
          onSelbst={() => setOffen({ art: "karte" })}
        />
      )}
      {offen?.art === "frei" && (
        <FreierBetrag betrag={offen.betrag} steuern={stand.steuern} onClose={schliesse} onWare={(ware) => nimmAuf(ware, offen.menge)} />
      )}
      {offen?.art === "geld" && <GeldBewegen kasseId={stand.id} arten={stand.bewegungen} bargeld={stand.bargeld} onClose={schliesse} onFertig={fertig} />}
      {offen?.art === "rechnung" && <RechnungKassieren kasseId={stand.id} heute={stand.heute} onClose={schliesse} onFertig={fertig} />}
      {offen?.art === "digital" && <Digital qr={offen.qr} summe={letzter?.summe ?? 0} onClose={schliesse} />}
      {druck}
    </div>
  );
}

const einziger = <T,>(liste: readonly T[]): T | null => (liste.length === 1 ? liste[0]! : null);

/** Der Kunde scannt den Code und bekommt den Beleg als PDF auf sein Telefon */
function Digital({ qr, summe, onClose }: { qr: string | null; summe: Cents; onClose: () => void }) {
  return (
    <FormDialog open title="Beleg digital" onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onClose();
        }}
      >
        {qr ? (
          <div className="stack lk-digital">
            <p>Der Kunde scannt den Code mit seinem Telefon und öffnet den Beleg über {formatEuro(Math.abs(summe))}.</p>
            <img src={qrBild(qr)} alt="QR-Code zum Beleg" />
          </div>
        ) : (
          <p>
            Dafür muss OpenBuch von außen erreichbar und das Kundenportal eingeschaltet sein. Bis dahin druckst du den Beleg.{" "}
            <RechtLink to="/einstellungen/kundenportal">Zum Kundenportal</RechtLink>
          </p>
        )}
        <div className="actions">
          <button type="submit" className="btn btn-primary">
            Schließen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

const UNVOLLENDET = {
  beleg: {
    titel: "Der letzte Verkauf ist bezahlt, sein Beleg fehlt noch",
    text: "Die TSE hat ihn noch nicht signiert. Der Beleg entsteht jetzt, kassiere nichts noch einmal.",
  },
  abbruch: {
    titel: "Der letzte Verkauf ist abgebrochen, sein Beleg fehlt noch",
    text: "Kassiert ist damit nichts. Auch einen Abbruch signiert die TSE, und das fehlt noch. Der Beleg entsteht jetzt, danach verkaufst du weiter.",
  },
} as const;

/** Nach einem Absturz zwischen dem Ende des Verkaufs und seinem Beleg, oder wenn die TSE ihn abgelehnt hat */
function Unvollendet({ ende, busy, fehler, onWeiter }: { ende: keyof typeof UNVOLLENDET; busy: boolean; fehler: string | null; onWeiter: () => void }) {
  return (
    <div className="lk lk-mitte">
      <div className="card stack">
        <h1>{UNVOLLENDET[ende].titel}</h1>
        <p>{UNVOLLENDET[ende].text}</p>
        {fehler && (
          <p className="banner banner-danger" role="alert">
            {fehler}
          </p>
        )}
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={onWeiter}>
            {busy ? "Beleg wird erstellt …" : "Beleg erstellen"}
          </button>
        </div>
      </div>
    </div>
  );
}
