import { alteAdressenLoeschen } from "./anmeldung-geraet.ts";
import { auchZentral } from "./firmen/kontext.ts";
import { alteSitzungenVergessen } from "./firmen/zugang.ts";
import type { ScheduledJob } from "./scheduled-job.ts";

/** Jobs von OpenBuch im Minutentakt; sie laufen neben den stündlichen */
export const openbuchMinutenjobs = ({
  sicherheitshinweise,
  runDueBelegordner,
  runDueAmazonEinkaeufe,
  runDueDatev,
  meldeDatev,
}: {
  sicherheitshinweise: () => Promise<{ gesendet: number; fehler: string[] }>;
  runDueBelegordner: () => Promise<{ neu: number; fehler: string[] }>;
  runDueAmazonEinkaeufe: () => Promise<{ neu: number; fehler: string[] }>;
  runDueDatev: () => Promise<{ bearbeitet: number; fehler: string[] }>;
  meldeDatev: () => Promise<void>;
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
    // Nimmt auch auf, was ein Neustart unterbrochen hat; ohne offene Übertragung sofort fertig
    task: "datev_transfers",
    label: "Übertragung an DATEV",
    run: async () => {
      const { fehler } = await runDueDatev();
      await meldeDatev();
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
  runDueMonatsAfa: () => Promise<{ gebucht: number }>;
  raeumeAuf: () => Promise<void>;
  meldeGeld: () => Promise<void>;
  meldeBetrieb: () => Promise<void>;
  versendeAusstehende: () => Promise<{ gesendet: number; fehler: string[] }>;
  runDueOnlineZahlungen: () => Promise<{ bezahlt: number; gebucht: number; fehler: string[] }>;
  mahnlauf: () => Promise<{ gesendet: number; fehler: string[] }>;
  runDueQonto: () => Promise<{ ok: boolean; meldung: string } | null>;
  runDueShops: () => Promise<{ shops: number; fehler: string[] }>;
  runDueKanzleiversand: () => Promise<{ gesendet: number; fehler: number; postfach: string | null } | null>;
  schluesselAufraeumen: () => Promise<number>;
  runDueTexterkennung: () => Promise<{ gelesen: number; aufgegeben: number; dienstFehlt: boolean }>;
  runDueLadenkassen: () => Promise<{ gesichert: number; fehler: string[] }>;
}

/** Stündliche Jobs von OpenBuch, nach denen von Haben; scheduler.ts reicht die Module herein */
export const openbuchJobs = ({
  versendeAusstehende,
  runDueOnlineZahlungen,
  runDueShops,
  mahnlauf,
  runDueMonatsAfa,
  runDueQonto,
  raeumeAuf,
  meldeGeld,
  meldeBetrieb,
  runDueKanzleiversand,
  schluesselAufraeumen,
  runDueTexterkennung,
  runDueLadenkassen,
}: Module): ScheduledJob[] => [
  {
    // Vor den Meldungen: Der Kassentag von gestern steht dann schon im Kassenbuch
    task: "shop_tills",
    label: "Ladenkassen",
    run: async () => {
      const { gesichert, fehler } = await runDueLadenkassen();
      if (gesichert > 0) console.log(`Ladenkassen: Aufzeichnungen von ${gesichert} TSE gesichert`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    task: "qonto_sync",
    label: "Qonto-Abruf",
    run: async () => {
      const ergebnis = await runDueQonto();
      if (ergebnis) (ergebnis.ok ? console.log : console.warn)(ergebnis.meldung);
      return ergebnis?.ok !== false;
    },
  },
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
    // Nach Kontoabruf, Zuordnung und Online-Zahlungen: Was gerade eingegangen ist, wird nicht mehr gemahnt
    task: "dunning_run",
    label: "Mahnlauf",
    run: async () => {
      const { gesendet, fehler } = await mahnlauf();
      if (gesendet > 0) console.log(`Mahnlauf: ${gesendet} ${gesendet === 1 ? "Mahnung" : "Mahnungen"} per E-Mail gesendet`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    // Nur eingeschaltet, sonst sofort fertig; am Monatsletzten bucht der erste Lauf des Tages
    task: "asset_depreciation",
    label: "Monatliche AfA",
    run: async () => {
      const { gebucht } = await runDueMonatsAfa();
      if (gebucht > 0) console.log(`Monatliche AfA: ${gebucht} Buchungen`);
      return true;
    },
  },
  {
    // Nach allen Kontoabrufen und der automatischen Zuordnung: Was schon einen Beleg hat, fehlt niemandem mehr
    task: "money_notifications",
    label: "Meldungen zu den Konten",
    run: async () => {
      await meldeGeld();
      return true;
    },
  },
  {
    task: "work_notifications",
    label: "Meldungen zu Belegen, Rechnungen und Terminen",
    run: async () => {
      await meldeBetrieb();
      return true;
    },
  },
  {
    task: "notification_cleanup",
    label: "Alte Benachrichtigungen",
    run: async () => {
      await raeumeAuf();
      return true;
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
    task: "tax_office_mails",
    label: "Belege an die Kanzlei",
    run: async () => {
      const ergebnis = await runDueKanzleiversand();
      if (ergebnis?.gesendet) console.log(`Belege an die Kanzlei: ${ergebnis.gesendet} gesendet`);
      if (ergebnis?.fehler) console.warn(`Belege an die Kanzlei: ${ergebnis.fehler} nicht gesendet, siehe Einstellungen › Meine Steuerberatung`);
      if (ergebnis?.postfach) console.warn("Belege an die Kanzlei: Das Postfach sendet nicht, die Belege warten");
      return !ergebnis?.fehler && !ergebnis?.postfach;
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
  {
    // Zuletzt: Mit vielen alten Scans liest ein Lauf bis zu zehn Minuten, die übrigen Jobs warten nicht darauf
    task: "text_recognition",
    label: "Texterkennung",
    run: async () => {
      const { gelesen, aufgegeben, dienstFehlt } = await runDueTexterkennung();
      if (gelesen > 0) console.log(`Texterkennung: ${gelesen} ${gelesen === 1 ? "Beleg" : "Belege"} gelesen`);
      if (aufgegeben > 0) console.warn(`Texterkennung: ${aufgegeben} ${aufgegeben === 1 ? "Beleg ließ" : "Belege ließen"} sich nicht lesen`);
      if (dienstFehlt)
        console.warn("Texterkennung: Der Dienst unter TEXTERKENNUNG_URL antwortet nicht oder ist ausgelastet, der nächste Lauf versucht es erneut");
      return !dienstFehlt;
    },
  },
];

interface Minuetlich {
  erinnereAnAufgaben: () => Promise<void>;
  meldeLadenkasse: () => Promise<void>;
  versendeMails: () => Promise<{ mails: number; fehler: string[] }>;
  versendePush: () => Promise<number>;
}

/** Jede Minute: Erinnerungen auf die Stunde genau, danach hinaus, was vorgemerkt ist */
export const benachrichtigungsJob = ({ erinnereAnAufgaben, meldeLadenkasse, versendeMails, versendePush }: Minuetlich): ScheduledJob => ({
  task: "notifications",
  label: "Benachrichtigungen",
  run: async () => {
    await erinnereAnAufgaben();
    await meldeLadenkasse();
    const geraete = await versendePush();
    if (geraete > 0) console.log(`Benachrichtigungen: Mitteilungen an ${geraete} ${geraete === 1 ? "Gerät" : "Geräte"}`);
    const { mails, fehler } = await versendeMails();
    if (mails > 0) console.log(`Benachrichtigungen: ${mails} ${mails === 1 ? "E-Mail" : "E-Mails"} gesendet`);
    for (const meldung of fehler) console.warn(meldung);
    return fehler.length === 0;
  },
});
