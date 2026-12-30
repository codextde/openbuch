import { addDays, kontenblattToCsv, saldenlisteToCsv, wirtschaftsjahrZu, zeitraumImDateinamen } from "@haben/core";
import { companyFilename } from "@haben/dokumente";
import { createFileRoute } from "@tanstack/react-router";
import { lesend } from "../../../server/lese-route.ts";
import { PERSONEN_ARTEN } from "../../../lib/konten-auswahl.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { yearSchema } from "../../../server/functions/schemas.ts";
import { personensaldenDatei } from "../../../server/modules/auswertungen/index.ts";
import {
  inHeutigenNummern,
  kontenblattMitVortrag,
  kontenblattPdf,
  type LedgerRange,
  ledgerPeriodSchema,
  ledgerRange,
  ledgerRangeVonBis,
  ledgerVonBisSchema,
  mitLeerenKonten,
  saldenlisteMitVortrag,
  saldenlistePdf,
} from "../../../server/modules/buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../../../server/modules/stammdaten/index.ts";
import { today } from "../../../server/today.ts";

/** „Saldenliste-2026-Q1-Muster-GmbH.csv“, „Kontenblatt-1200-2026-03-Muster-GmbH.csv“: der Zeitraum wie bei der BWA (#2535) */
const dateiname = (stamm: string, { from, to }: LedgerRange, firma: string) =>
  companyFilename(`${stamm}-${zeitraumImDateinamen({ von: from, bis: addDays(to, -1) })}`, firma, "csv");

const pdfDatei = ({ pdf, filename }: { pdf: Uint8Array; filename: string }) => fileResponse(pdf, { mimeType: "application/pdf", filename }, true);

/**
 * Saldenliste bzw. mit ?konto= das Kontenblatt eines Zeitraums als CSV, auch mit ?von=&bis= im Jahr; ?art=kunden oder lieferanten für die
 * Salden je Kontakt, ?format=pdf zum Drucken, ?leer=ja mit Konten ohne Buchungen
 */
export const Route = createFileRoute("/api/konten/$jahr")({
  server: {
    handlers: {
      GET: lesend<"jahr">(async ({ request, params }) => {
        const url = new URL(request.url);
        const year = yearSchema.safeParse(Number(params.jahr));
        const period = ledgerPeriodSchema.safeParse(url.searchParams.get("zeitraum") ?? undefined);
        const konto = url.searchParams.get("konto");
        const von = url.searchParams.get("von");
        const vonBis = von === null ? null : ledgerVonBisSchema.safeParse({ von, bis: url.searchParams.get("bis") });
        const company = await loadCompany();
        const einstellung = wirtschaftsjahrEinstellung(company);
        // Von und bis liegen im Wirtschaftsjahr des Pfads
        const imJahr = (tag: string) => year.success && wirtschaftsjahrZu(tag, einstellung).jahr === year.data;
        if (
          !year.success ||
          !period.success ||
          (konto !== null && !/^\d{4,8}$/.test(konto)) ||
          (vonBis && (!vonBis.success || !imJahr(vonBis.data.von) || !imJahr(vonBis.data.bis)))
        ) {
          return new Response("Nicht gefunden", { status: 404 });
        }
        const range = vonBis?.success ? ledgerRangeVonBis(einstellung, vonBis.data) : ledgerRange(einstellung, year.data, period.data);
        const pdf = url.searchParams.get("format") === "pdf";
        const leer = url.searchParams.get("leer") === "ja";
        const heutigeNummern = url.searchParams.get("nummern") === "heute";
        const art = PERSONEN_ARTEN.find((a) => a === url.searchParams.get("art"));
        if (art) {
          const datei = await personensaldenDatei(art, range, leer, pdf ? "pdf" : "csv", today());
          return datei.format === "csv" ? csvResponse(datei.csv, datei.filename) : pdfDatei(datei);
        }
        if (pdf) return pdfDatei(konto ? await kontenblattPdf(konto, range, today()) : await saldenlistePdf(range, { leer, heutigeNummern }, today()));
        if (!konto) {
          const gebucht = await saldenlisteMitVortrag(range);
          const rows = heutigeNummern ? await inHeutigenNummern(gebucht, company.kontenrahmen) : gebucht;
          const alle = leer ? await mitLeerenKonten(rows, company.kontenrahmen) : rows;
          return csvResponse(saldenlisteToCsv(alle), dateiname("Saldenliste", range, company.name));
        }
        const blatt = await kontenblattMitVortrag(konto, range);
        return csvResponse(kontenblattToCsv(blatt.eroeffnung, blatt.zeilen), dateiname(`Kontenblatt-${konto}`, range, company.name));
      }),
    },
  },
});
