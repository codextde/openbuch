import { alteAdressenLoeschen } from "./anmeldung-geraet.ts";
import { auchZentral } from "./firmen/kontext.ts";
import { alteSitzungenVergessen } from "./firmen/zugang.ts";
import type { Job } from "./metriken.ts";

/**
 * Ein Hintergrundjob: `label` steht im Log, `run` gibt false zurück, wenn er Fehler gemeldet hat, ohne zu werfen
 * (etwa eine abgelaufene Bankverbindung). Beides zählt in /api/metrics als gescheiterter Lauf.
 */
export interface ScheduledJob {
  task: Job;
  label: string;
  run: () => Promise<boolean>;
}

/** Jobs von OpenBuch im Minutentakt; sie laufen neben den stündlichen */
export const openbuchMinutenjobs = ({
  sicherheitshinweise,
  runDueBelegordner,
  runDueAmazonEinkaeufe,
}: {
  sicherheitshinweise: () => Promise<{ gesendet: number; fehler: string[] }>;
  runDueBelegordner: () => Promise<{ neu: number; fehler: string[] }>;
  runDueAmazonEinkaeufe: () => Promise<{ neu: number; fehler: string[] }>;
}): ScheduledJob[] => [
  {
    task: "receipt_folders",
    label: "Belegordner",
    run: async () => {
      const { neu, fehler } = await runDueBelegordner();
      if (neu > 0) console.log(`Belegordner: ${neu} Belege übernommen`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    // Die Umsätze liest er einmal am Tag; im Minutentakt holt er nur, was Amazon inzwischen bereitgelegt hat
    task: "amazon_purchases",
    label: "Amazon-Einkäufe",
    run: async () => {
      const { neu, fehler } = await runDueAmazonEinkaeufe();
      if (neu > 0) console.log(`Amazon-Einkäufe: ${neu} Belege geholt`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    task: "security_mails",
    label: "Sicherheitshinweise",
    run: async () => {
      const laeufe = await auchZentral(sicherheitshinweise);
      const gesendet = laeufe.reduce((summe, lauf) => summe + lauf.gesendet, 0);
      const fehler = laeufe.flatMap((lauf) => lauf.fehler);
      if (gesendet > 0) console.log(`Sicherheitshinweise: ${gesendet} gesendet`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
];

interface Module {
  versendeAusstehende: () => Promise<{ gesendet: number; fehler: string[] }>;
  runDueOnlineZahlungen: () => Promise<{ bezahlt: number; gebucht: number; fehler: string[] }>;
  runDueShops: () => Promise<{ shops: number; fehler: string[] }>;
  schluesselAufraeumen: () => Promise<number>;
}

/** Stündliche Jobs von OpenBuch, nach denen von Haben; scheduler.ts reicht die Module herein */
export const openbuchJobs = ({ versendeAusstehende, runDueOnlineZahlungen, runDueShops, schluesselAufraeumen }: Module): ScheduledJob[] => [
  {
    // Die Umsätze der Zahlungsdienstleister sind da schon abgerufen (psp_sync), bezahlte Rechnungen werden gleich gebucht
    task: "online_payments",
    label: "Online-Zahlungen",
    run: async () => {
      const { bezahlt, gebucht, fehler } = await runDueOnlineZahlungen();
      if (bezahlt > 0 || gebucht > 0) console.log(`Online-Zahlungen: ${bezahlt} eingegangen, ${gebucht} gebucht`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    // Nach dem Abruf der Zahlungsdienstleister: Die Zahlungen zu den Bestellungen sind da
    task: "webshops",
    label: "Webshops",
    run: async () => {
      const { fehler } = await runDueShops();
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    task: "exchange_mails",
    label: "E-Mails zum Austausch",
    run: async () => {
      const { gesendet, fehler } = await versendeAusstehende();
      if (gesendet > 0) console.log(`E-Mails zum Austausch: ${gesendet} gesendet`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    task: "login_addresses",
    label: "IP-Adressen der Anmeldungen",
    run: async () => {
      const geloescht = (await auchZentral(alteAdressenLoeschen)).reduce((summe, anzahl) => summe + anzahl, 0);
      await alteSitzungenVergessen();
      if (geloescht > 0) console.log(`IP-Adressen der Anmeldungen: ${geloescht} nach Ablauf der Frist gelöscht`);
      return true;
    },
  },
  {
    task: "api_key_cleanup",
    label: "Wiederholungsschlüssel der REST-API",
    run: async () => {
      const geloescht = await schluesselAufraeumen();
      if (geloescht > 0) console.log(`Wiederholungsschlüssel der REST-API: ${geloescht} nach einem Tag gelöscht`);
      return true;
    },
  },
];
