import type { z } from "zod";
import { choiceProblem, inkOnAccent, legalInfo } from "@haben/core";
import { legalLines, texts } from "@haben/dokumente";
import type { PortalAnbieter, PortalAuftrag, PortalBeleg, PortalSeite, PortalZahlung } from "../../../lib/kundenportal.ts";
import { db } from "../../db/index.ts";
import { generatedPdf } from "../../erzeugtes-pdf.ts";
import { belegOf, challengeOf, type DocumentLink, loadPortalSettings, type PortalSettings } from "../kundenlinks/index.ts";
import { beginneZahlung, portalZahlung } from "../online-zahlung/index.ts";
import { getQuote } from "../rechnungen/index.ts";
import { loadCompany, loadDesign, loadLogo } from "../stammdaten/index.ts";
import { antworten, auftrag, geltendeAntwort, portalAngebot } from "./angebot.ts";
import { VeraltetError } from "./antwort.ts";
import { type Datei, type GeladenerBeleg, ladeBeleg } from "./beleg.ts";
import type { zahlungSchema } from "./eingaben.ts";
import { geltendeRechtstexte, rechtstext, rechtstextDatei } from "./rechtstexte.ts";
import { freigabe } from "./zugang.ts";

/* Inhalt der öffentlichen Seite und ihre Dateien. Alles außer der Frage nach Postleitzahl oder Code liegt hinter `freigabe`. */

const profilOf = (beleg: GeladenerBeleg) => beleg.seller?.profil?.id;

async function anbieter({ seller, ansicht }: GeladenerBeleg, settings: PortalSettings): Promise<PortalAnbieter> {
  const profil = seller?.profil?.id;
  const [company, design, logo] = await Promise.all([loadCompany(), loadDesign(db, profil), loadLogo(db, profil)]);
  const s = seller ?? company;
  const eigeneFarbe = !design.accentFromLayout && /^#[0-9a-f]{6}$/i.test(design.accent);
  return {
    name: s.name,
    anschrift: [s.namenszusatz ?? "", s.strasse, `${s.plz} ${s.ort}`.trim()].filter(Boolean),
    telefon: s.telefon ?? "",
    email: s.email,
    website: seller?.website ?? "",
    angaben: [
      ...legalLines(legalInfo(company), texts(ansicht.sprache)),
      ...(company.ustId ? [`${ansicht.sprache === "en" ? "VAT ID" : "USt-IdNr."}: ${company.ustId}`] : []),
    ],
    impressum: settings.imprintUrl,
    datenschutz: settings.privacyUrl,
    logo: logo !== undefined,
    farbe: eigeneFarbe ? { flaeche: design.accent, schrift: inkOnAccent(design.accent) } : null,
  };
}

/** Online bezahlt, aber noch nicht gebucht: Für den Kunden ist die Rechnung erledigt */
const BEZAHLT = { status: "bezahlt", offen: null, skonto: [] } as const satisfies Partial<PortalBeleg>;

function nachZahlung(zahlung: PortalZahlung | null, einbehalt: PortalBeleg["einbehalt"]): Partial<PortalBeleg> {
  if (!zahlung) return {};
  if (zahlung.art === "in_bearbeitung") return { status: "unterwegs" };
  if (zahlung.art === "bezahlt" && zahlung.offen === 0) return BEZAHLT;
  const offen = Math.max(zahlung.offen - (einbehalt?.betrag ?? 0), 0);
  // Bis auf den Sicherheitseinbehalt ist alles da
  if (offen === 0) return { status: "teilbezahlt", offen: null };
  return zahlung.art === "bezahlt" || zahlung.eingegangen.length > 0 ? { offen } : {};
}

/** Die Seite zum Token. Ohne Cookie für jedes Token dieselbe Antwort, nur die Form des Tokens zählt */
export async function portalSeite(headers: Headers, token: string): Promise<PortalSeite> {
  const zugang = await freigabe(headers, token);
  const settings = await loadPortalSettings();
  if (zugang.art === "abgelaufen") return { art: "abgelaufen" };
  const beleg = zugang.art === "offen" ? await ladeBeleg(belegOf(zugang.link)) : null;
  if (zugang.art === "zu" || !beleg) {
    return { art: "zu", frage: challengeOf(token) ?? "plz", impressum: settings.imprintUrl, datenschutz: settings.privacyUrl };
  }
  const zahlung = beleg.rechnungId ? await portalZahlung(beleg.rechnungId) : null;
  const data = beleg.ansicht.art === "angebot" ? await getQuote(belegOf(zugang.link).id) : null;
  const angebot = data && (await portalAngebot(data));
  const widerrufen = angebot?.widerrufen.some((w) => w.umfang === "") ?? false;
  return {
    art: "offen",
    ansicht: {
      beleg: { ...beleg.ansicht, ...(widerrufen ? { status: "widerrufen" as const } : {}), ...nachZahlung(zahlung, beleg.ansicht.einbehalt) },
      anbieter: await anbieter(beleg, settings),
      dateien: beleg.dateien.map(({ laden: _, ...datei }) => datei),
      angebot,
      zahlung,
      gueltigBis: zugang.link.expiresAt,
    },
  };
}

/** Beginnt die Online-Zahlung und nennt die Seite des Anbieters */
export async function portalBezahlen(link: DocumentLink, { provider, betrag, offen }: z.output<typeof zahlungSchema>): Promise<{ url: string }> {
  const beleg = await ladeBeleg(belegOf(link));
  if (!beleg?.rechnungId) throw new VeraltetError("Dieser Beleg lässt sich nicht bezahlen.");
  return { url: await beginneZahlung({ linkId: link.id, invoiceId: beleg.rechnungId, provider, betrag, offen }) };
}

/** Der Auftrag nach einer Auswahl, für die laufende Summe auf der Seite */
export async function auftragNachAuswahl(quoteId: string, auswahl: number[]): Promise<PortalAuftrag> {
  const data = await getQuote(quoteId);
  if (!data || choiceProblem(data.lines, auswahl)) throw new VeraltetError("Die Auswahl passt nicht zum Angebot.");
  return auftrag(data, auswahl);
}

/** Rechtstexte zum Angebot: nach der Annahme die Fassung, die dabei vorlag, sonst die geltende, die der Kunde gleich annimmt */
async function rechtstextZum(quoteId: string, art: "agb" | "widerruf", firma: string): Promise<Datei | null> {
  const data = await getQuote(quoteId);
  const antwort = data && geltendeAntwort(data.quote.decision, await antworten(quoteId));
  const id = art === "agb" ? antwort?.termsId : antwort?.withdrawalId;
  const row = id ? await rechtstext(id) : (await geltendeRechtstexte())[art];
  return row && rechtstextDatei(row, firma);
}

async function annahmeDatei(quoteId: string): Promise<Datei | null> {
  const data = await getQuote(quoteId);
  const antwort = data && geltendeAntwort(data.quote.decision, await antworten(quoteId));
  const pdf = antwort?.sha256 ? await generatedPdf(null, antwort.sha256) : null;
  return pdf && { bytes: pdf, filename: antwort!.filename!, mimeType: "application/pdf" };
}

/** Eine Datei der Seite nach ihrem Schlüssel; unbekannte gibt es nicht */
export async function portalDatei(link: DocumentLink, key: string): Promise<Datei | null> {
  const { kind, id } = belegOf(link);
  const beleg = await ladeBeleg({ kind, id });
  if (!beleg) return null;
  if (key === "logo") {
    const logo = await loadLogo(db, profilOf(beleg));
    return logo ? { bytes: logo.data, filename: `logo.${logo.format}`, mimeType: logo.format === "png" ? "image/png" : "image/jpeg" } : null;
  }
  if (kind === "angebot" && key === "annahme") return annahmeDatei(id);
  if (kind === "angebot" && (key === "agb" || key === "widerruf")) return rechtstextZum(id, key, beleg.seller?.name ?? "");
  return beleg.dateien.find((d) => d.key === key)?.laden() ?? null;
}
