import type { Locator, Page } from "@playwright/test";

/** „Zahlung erfassen“ an der Rechnung (openbuch/rechnungen/ZahlungErfassen.tsx) */
export async function zahlungErfassen(page: Page): Promise<Locator> {
  await page.getByRole("region", { name: "Zahlungen" }).getByRole("button", { name: "Zahlung erfassen" }).click();
  return page.getByRole("dialog", { name: "Zahlung erfassen" });
}

/** Von der Rechnung in das Formular des Kassenbuchs, mit der Rechnung schon gewählt */
export async function zurKasse(page: Page): Promise<void> {
  const dialog = await zahlungErfassen(page);
  await dialog.getByRole("radio", { name: "Bar in die Kasse" }).check();
  await dialog.getByRole("link", { name: "Mit Skonto oder Trinkgeld im Kassenbuch erfassen" }).click();
}
