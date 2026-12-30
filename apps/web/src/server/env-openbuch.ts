/** Adressen der Schnittstellen, die OpenBuch dazu abruft, nur zum Testen gegen eine nachgebaute (env.ts) */
export const weitereTestadressen = <T>(adresse: T) => ({
  MOLLIE_API_URL: adresse,
  SUMUP_API_URL: adresse,
  GOCARDLESS_API_URL: adresse,
  QONTO_API_URL: adresse,
});
