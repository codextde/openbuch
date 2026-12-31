import { kategorienToCsv, kategorieZeilen } from "@haben/core";
import { buildKategorienPdf, companyFilename } from "@haben/dokumente";
import { createFileRoute } from "@tanstack/react-router";
import { gruppeVon, kategorieRang } from "../../../components/KategorieGruppen.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { euerZeilenDerKategorien } from "../../../server/modules/jahreserklaerung/index.ts";
import { loadCompany } from "../../../server/modules/stammdaten/index.ts";
import { today } from "../../../server/today.ts";

/** Liste aller Ausgabenkategorien mit Konto und Erklärung, als PDF oder CSV */
export const Route = createFileRoute("/api/kategorien/$format")({
  server: {
    handlers: {
      GET: lesend<"format">(async ({ params }) => {
        if (params.format !== "pdf" && params.format !== "csv") return new Response("Nicht gefunden", { status: 404 });
        const company = await loadCompany();
        const zeilen = kategorieZeilen(kategorieRang, gruppeVon, euerZeilenDerKategorien());
        const filename = companyFilename("Kategorien", company.name, params.format);
        if (params.format === "csv") return csvResponse(kategorienToCsv(zeilen), filename);
        const pdf = await buildKategorienPdf({ firma: company.name, kontenrahmen: company.kontenrahmen, stand: today(), zeilen });
        return fileResponse(pdf, { mimeType: "application/pdf", filename }, false);
      }),
    },
  },
});
