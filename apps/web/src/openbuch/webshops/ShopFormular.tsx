import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { fehlerFelder } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { saveWebshop } from "../../server/functions/webshops.ts";
import { ANLEITUNG, BELEGARTEN, type Webshop, type WebshopDaten } from "./texte.ts";

type Anbieter = Webshop["anbieter"];
type Werte = Pick<Webshop, "name" | "adresse" | "ab" | "belegart" | "zeitpunkt" | "leistung" | "senden"> & { zahlungen: boolean };

const neueWerte = (heute: string): Werte => ({
  name: "",
  adresse: "",
  ab: `${heute.slice(0, 7)}-01`,
  belegart: "rechnung",
  zeitpunkt: "zahlung",
  leistung: "ware",
  senden: false,
  zahlungen: true,
});

type Setzen = (teil: Partial<Werte>) => void;

function BelegFelder({ werte, setze, versandMoeglich, fehler }: { werte: Werte; setze: Setzen; versandMoeglich: boolean; fehler: string | undefined }) {
  const belegart = BELEGARTEN.find((b) => b.value === werte.belegart)!;
  return (
    <>
      <Field label="Belege" hint={belegart.hinweis}>
        {(control) => (
          <select {...control} name="belegart" value={werte.belegart} onChange={(event) => setze({ belegart: event.target.value as Werte["belegart"] })}>
            {BELEGARTEN.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Optionsfelder
        label="Du verkaufst"
        value={werte.leistung}
        onChange={(leistung) => setze({ leistung })}
        options={[
          { value: "ware", label: "Waren" },
          { value: "digital", label: "Digitales oder Leistungen" },
        ]}
      />
      {(versandMoeglich || werte.zeitpunkt === "versand") && (
        <Optionsfelder
          label="Beleg anlegen"
          value={werte.zeitpunkt}
          onChange={(zeitpunkt) => setze({ zeitpunkt })}
          error={fehler}
          options={[
            { value: "zahlung", label: "Sobald bezahlt" },
            { value: "versand", label: "Sobald verschickt" },
          ]}
        />
      )}
      {werte.belegart !== "shop" && (
        <label className="checkbox">
          <input type="checkbox" checked={werte.senden} onChange={(event) => setze({ senden: event.target.checked })} />
          Rechnungen dem Kunden per E-Mail schicken
        </label>
      )}
    </>
  );
}

function Zugangsfelder({
  daten,
  anbieter,
  shop,
  fehler,
}: {
  daten: WebshopDaten;
  anbieter: Anbieter;
  shop: Webshop | undefined;
  fehler: (feld: string) => string | undefined;
}) {
  const { text, link } = ANLEITUNG[anbieter];
  return (
    <>
      {typeof text === "string" ? (
        <p className="small muted" style={{ margin: 0 }}>
          {text} <NewTabLink href={link.url}>{link.text}</NewTabLink>
        </p>
      ) : (
        <div className="small">
          <ol className="stack" style={{ margin: "0 0 6px", paddingLeft: 20, gap: 4 }}>
            {text.map((schritt) => (
              <li key={schritt}>{schritt}</li>
            ))}
          </ol>
          <NewTabLink href={link.url}>{link.text}</NewTabLink>
        </div>
      )}
      {daten.anbieter
        .find((a) => a.wert === anbieter)!
        .felder.map((feld) => (
          <Field key={feld.name} label={shop?.verbunden ? `${feld.label} (leer lassen zum Behalten)` : feld.label} hint={feld.hint} error={fehler(feld.name)}>
            {(control) => <input {...control} name={feld.name} type="password" autoComplete="off" spellCheck={false} maxLength={500} />}
          </Field>
        ))}
    </>
  );
}

/** Shop verbinden oder ändern; `onFertig` bekommt die Hinweise der Prüfung */
export function ShopFormular({ daten, shop, onFertig }: { daten: WebshopDaten; shop?: Webshop; onFertig: (hinweise?: string[]) => void }) {
  const router = useRouter();
  const save = useServerFn(saveWebshop);
  const { busy, notice, run } = useAction();
  const [anbieter, setAnbieter] = useState<Anbieter>(shop?.anbieter ?? "woocommerce");
  const [werte, setWerte] = useState<Werte>(shop ? { ...shop, zahlungen: shop.konto !== null } : neueWerte(daten.heute));
  const [vomServer, setVomServer] = useState<{ felder: readonly string[]; text: string }>({ felder: [], text: "" });
  const setze: Setzen = (teil) => setWerte((alt) => ({ ...alt, ...teil }));
  const { form, error, check } = useSubmitCheck({
    name: werte.name.trim() ? null : "Gib dem Shop einen Namen.",
    adresse: werte.adresse.trim() ? null : "Trag die Adresse des Shops ein.",
    ab: datumFehler(werte.ab, "2020-01-01", daten.heute),
  });
  // Nennt der Server mehrere Felder (Schlüssel und Secret), steht die Meldung am ersten
  const fehler = (feld: string): string | undefined => (vomServer.felder[0] === feld ? vomServer.text : undefined);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const formular = new FormData(event.currentTarget);
    const eingabe = Object.fromEntries(daten.anbieter.find((a) => a.wert === anbieter)!.felder.map((f) => [f.name, String(formular.get(f.name) ?? "")]));
    setVomServer({ felder: [], text: "" });
    void run(async () => {
      try {
        const { hinweise } = await save({ data: { ...werte, ...(shop ? { id: shop.id } : {}), anbieter, eingabe } });
        await router.invalidate();
        onFertig(hinweise);
      } catch (error) {
        const felder = fehlerFelder(error);
        if (felder.length === 0 || !(error instanceof Error)) throw error;
        setVomServer({ felder, text: error.message });
      }
    });
  }

  return (
    <form ref={form} onSubmit={onSubmit} noValidate aria-label={shop ? `${shop.name} bearbeiten` : "Shop verbinden"}>
      {!shop && (
        <Optionsfelder label="Shop-System" value={anbieter} onChange={setAnbieter} options={daten.anbieter.map((a) => ({ value: a.wert, label: a.name }))} />
      )}
      <Field label="Name" hint="So heißt der Shop in OpenBuch und auf Sammelbelegen" error={error("name")}>
        {(control) => (
          <input
            {...control}
            name="name"
            value={werte.name}
            onChange={(event) => setze({ name: event.target.value })}
            maxLength={100}
            required
            autoComplete="off"
          />
        )}
      </Field>
      <Field label="Adresse des Shops" hint={ANLEITUNG[anbieter].adresse} error={error("adresse") ?? fehler("adresse")}>
        {(control) => (
          <input
            {...control}
            name="adresse"
            value={werte.adresse}
            onChange={(event) => setze({ adresse: event.target.value })}
            maxLength={300}
            required
            autoCapitalize="none"
            spellCheck={false}
            inputMode="url"
          />
        )}
      </Field>
      <Zugangsfelder daten={daten} anbieter={anbieter} shop={shop} fehler={fehler} />
      <Field
        label="Bestellungen ab"
        hint="Ältere bezahlte Bestellungen lässt OpenBuch liegen. Nimm den ersten Tag, den du noch nicht gebucht hast."
        error={error("ab") ?? fehler("ab")}
      >
        {(control) => <DatumFeld {...control} name="ab" required max={daten.heute} value={werte.ab} onChange={(ab) => setze({ ab })} />}
      </Field>
      <BelegFelder werte={werte} setze={setze} versandMoeglich={daten.versandMoeglich} fehler={fehler("zeitpunkt")} />
      {!shop?.konto && (
        <div className="checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={werte.zahlungen}
              onChange={(event) => setze({ zahlungen: event.target.checked })}
              aria-describedby="shop-zahlungen-hinweis"
            />
            Zahlungen, Gebühren und Auszahlungen abrufen
          </label>
          <div id="shop-zahlungen-hinweis" className="field-hint">
            {anbieter === "shopify"
              ? "Nur mit Shopify Payments. Sie kommen auf ein eigenes Verrechnungskonto."
              : "Auf ein eigenes Verrechnungskonto. Überweisungen, PayPal und Stripe bleiben aus, die holt OpenBuch dort selbst."}
          </div>
        </div>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => onFertig()}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Prüfe …" : shop ? "Prüfen und speichern" : "Prüfen und verbinden"}
        </button>
      </div>
    </form>
  );
}
