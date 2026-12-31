import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { ActionBar } from "../../../components/ActionBar.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Segmented } from "../../../components/Segmented.tsx";
import { Trait } from "../../../components/Status.tsx";
import { UploadButton } from "../../../components/UploadButton.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import {
  type Adresskarte,
  ausAuswahl,
  dekodiere,
  type GewaehlterKontakt,
  KARTEN_MAX,
  kartenName,
  leseVcard,
  VCARD_MAX_BYTES,
} from "../../../openbuch/kontakte/adresskarte.ts";
import { pruefeTelefonbuch, uebernehmeTelefonbuch } from "../../../server/functions/telefonbuch.ts";
import styles from "../../../styles/openbuch-kontakte.css?url";

/** Kontakte aus dem Telefonbuch des Handys oder einer vCard-Datei übernehmen */
export const Route = createFileRoute("/_app/kontakte/telefonbuch")({
  head: () => ({ meta: [{ title: tabTitel("Aus dem Telefonbuch") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: TelefonbuchPage,
});

interface Eintrag {
  karte: Adresskarte;
  vorhanden: { id: string; name: string } | null;
  gewaehlt: boolean;
}

interface Kontaktauswahl {
  select: (felder: string[], optionen: { multiple: boolean }) => Promise<GewaehlterKontakt[]>;
  getProperties: () => Promise<string[]>;
}
const FELDER = ["name", "email", "tel", "address"];
const auswahlDesBrowsers = () => (navigator as { contacts?: Kontaktauswahl }).contacts;

const ROLLEN = [
  { value: "kunde", label: "Kunden", name: "Als Kunden anlegen" },
  { value: "lieferant", label: "Lieferanten", name: "Als Lieferanten anlegen" },
] as const;
type Rolle = (typeof ROLLEN)[number]["value"];

function TelefonbuchPage() {
  const pruefe = useServerFn(pruefeTelefonbuch);
  const uebernimm = useServerFn(uebernehmeTelefonbuch);
  const router = useRouter();
  const { busy, notice, setNotice, run } = useAction();
  const [mitAuswahl, setMitAuswahl] = useState(false);
  const [liste, setListe] = useState<Eintrag[]>([]);
  const [rolle, setRolle] = useState<Rolle>("kunde");
  useEffect(() => setMitAuswahl(auswahlDesBrowsers() !== undefined), []);
  const gewaehlt = liste.filter((eintrag) => eintrag.gewaehlt);

  const zeige = (karten: Adresskarte[]) =>
    run(async () => {
      if (karten.length === 0) throw new Error("Darin steht kein Kontakt mit Namen.");
      if (karten.length > KARTEN_MAX) throw new Error(`Das sind ${karten.length} Kontakte. Teil die Datei in mehrere mit höchstens ${KARTEN_MAX}.`);
      const vorhanden = await pruefe({ data: karten.map((karte) => ({ name: kartenName(karte), emails: karte.emails })) });
      setListe(karten.map((karte, i) => ({ karte, vorhanden: vorhanden[i] ?? null, gewaehlt: !vorhanden[i] })));
    });
  async function lies(dateien: File[]) {
    if (dateien.some(({ size }) => size > VCARD_MAX_BYTES))
      return setNotice({ tone: "danger", text: "Die Datei ist größer als 50 MB. Exportiere die Kontakte ohne Fotos." });
    const texte = await Promise.all(dateien.map(async (datei) => dekodiere(new Uint8Array(await datei.arrayBuffer()))));
    await zeige(texte.flatMap(leseVcard));
  }
  async function waehle() {
    const auswahl = auswahlDesBrowsers();
    if (!auswahl) return;
    const kann = await auswahl.getProperties().catch(() => ["name", "tel"]);
    const kontakte = await auswahl
      .select(
        FELDER.filter((feld) => kann.includes(feld)),
        { multiple: true },
      )
      .catch(() => []);
    if (kontakte.length > 0) await zeige(ausAuswahl(kontakte));
  }
  const setze = (index: number, an: boolean) => setListe((alle) => alle.map((eintrag, i) => (i === index ? { ...eintrag, gewaehlt: an } : eintrag)));
  const uebernehmen = () =>
    run(async () => {
      const { kontakte, personen } = await uebernimm({ data: { karten: gewaehlt.map(({ karte }) => karte), rolle } });
      setListe([]);
      await router.invalidate();
      const wieViele = `${kontakte} ${kontakte === 1 ? "Kontakt" : "Kontakte"} angelegt`;
      setNotice({ tone: "ok", text: personen > 0 ? `${wieViele}, dazu ${personen} Ansprechpartner.` : `${wieViele}.`, fokus: true });
    });

  const knopf = (
    <button type="button" className="btn btn-primary" disabled={busy || gewaehlt.length === 0} onClick={() => void uebernehmen()}>
      {gewaehlt.length === 1 ? "1 Kontakt übernehmen" : `${gewaehlt.length} Kontakte übernehmen`}
    </button>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/kontakte">Kontakte</Link>
          </div>
          <h1>Aus dem Telefonbuch</h1>
        </div>
        {liste.length > 0 && <div className="actions">{knopf}</div>}
      </div>
      <section className="card" aria-labelledby="telefonbuch-quelle">
        <h2 id="telefonbuch-quelle">Kontakte holen</h2>
        <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
          {mitAuswahl
            ? "Wähle Kontakte aus dem Telefonbuch dieses Handys, oder nimm eine vCard-Datei (.vcf)."
            : "Nimm eine vCard-Datei (.vcf). Auf dem iPhone: in der App Kontakte eine Liste oder einen Kontakt gedrückt halten, dann „Exportieren“ oder „Kontakt teilen“ und „In Dateien sichern“."}{" "}
          Übernommen wird nur, was du unten auswählst.
        </p>
        <div className="actions" style={{ justifyContent: "flex-start" }}>
          {mitAuswahl && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void waehle()}>
              Aus dem Telefonbuch wählen
            </button>
          )}
          <UploadButton
            className={mitAuswahl ? "btn" : "btn btn-primary"}
            accept=".vcf,text/vcard,text/x-vcard,text/directory"
            multiple
            disabled={busy}
            inputLabel="vCard-Datei"
            onFiles={lies}
          >
            vCard-Datei wählen
          </UploadButton>
        </div>
        <NoticeBanner notice={notice} />
      </section>
      {liste.length > 0 && (
        <section className="card" aria-labelledby="telefonbuch-liste">
          <h2 id="telefonbuch-liste">{liste.length === 1 ? "1 Kontakt gefunden" : `${liste.length} Kontakte gefunden`}</h2>
          <div className="actions" style={{ justifyContent: "space-between" }}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={gewaehlt.length === liste.length}
                ref={(feld) => {
                  if (feld) feld.indeterminate = gewaehlt.length > 0 && gewaehlt.length < liste.length;
                }}
                onChange={(event) => {
                  const an = event.currentTarget.checked;
                  setListe((alle) => alle.map((eintrag) => ({ ...eintrag, gewaehlt: an })));
                }}
              />
              Alle
            </label>
            <Segmented label="Anlegen als" value={rolle} options={[...ROLLEN]} disabled={busy} onChange={setRolle} />
          </div>
          <ul className="telefonbuch-liste">
            {liste.map(({ karte, vorhanden, gewaehlt: an }, index) => (
              <li key={index}>
                <label className="checkbox">
                  <input type="checkbox" checked={an} onChange={(event) => setze(index, event.currentTarget.checked)} />
                  <span>
                    <span className="row-title">{kartenName(karte)}</span> {vorhanden && <Trait>gibt es schon</Trait>}
                    <span className="small muted" style={{ display: "block" }}>
                      {[
                        karte.firma && [karte.vorname, karte.nachname].filter(Boolean).join(" "),
                        karte.emails[0] ?? karte.telefone[0]?.nummer,
                        [karte.plz, karte.ort].filter(Boolean).join(" "),
                      ]
                        .filter(Boolean)
                        .join(" · ") || "nur der Name"}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
      {liste.length > 0 && <ActionBar>{knopf}</ActionBar>}
    </>
  );
}
