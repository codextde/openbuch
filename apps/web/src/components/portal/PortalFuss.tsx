import type { PortalAnbieter } from "../../lib/kundenportal.ts";
import type { PortalTexte } from "../../lib/portal-texte.ts";
import { NewTabLink } from "../NewTabLink.tsx";

/** Impressum und Datenschutz der Firma, wo sie hinterlegt sind (§ 5 DDG, Art. 13 DSGVO) */
export function RechtlicheLinks({ impressum, datenschutz, t }: { impressum: string; datenschutz: string; t: PortalTexte }) {
  if (!impressum && !datenschutz) return null;
  return (
    <p className="portal-links small">
      {impressum && <NewTabLink href={impressum}>{t.impressum}</NewTabLink>}
      {datenschutz && <NewTabLink href={datenschutz}>{t.datenschutz}</NewTabLink>}
    </p>
  );
}

const webadresse = (website: string) => (/^https?:\/\//i.test(website) ? website : `https://${website}`);

/** Anbieter mit Kontakt und Pflichtangaben */
export function PortalFuss({ anbieter: a, gueltigBis, t }: { anbieter: PortalAnbieter; gueltigBis: string; t: PortalTexte }) {
  return (
    <footer className="portal-fuss">
      <section aria-labelledby="kontakt">
        <h2 id="kontakt">{t.kontakt}</h2>
        <address>
          {[a.name, ...a.anschrift].map((zeile) => (
            <span key={zeile}>{zeile}</span>
          ))}
          {a.telefon && <a href={`tel:${a.telefon.replace(/[^+\d]/g, "")}`}>{a.telefon}</a>}
          {a.email && <a href={`mailto:${a.email}`}>{a.email}</a>}
          {a.website && <NewTabLink href={webadresse(a.website)}>{a.website.replace(/^https?:\/\//i, "")}</NewTabLink>}
        </address>
      </section>
      {a.angaben.length > 0 && <p className="small muted">{a.angaben.join(" · ")}</p>}
      <p className="small muted">{gueltigBis}</p>
      <RechtlicheLinks impressum={a.impressum} datenschutz={a.datenschutz} t={t} />
    </footer>
  );
}
