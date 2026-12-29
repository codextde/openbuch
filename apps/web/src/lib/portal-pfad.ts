/** Öffentliche Seiten des Kundenportals und ihre Schnittstelle. Wie der Router: Groß- und Kleinschreibung führt auf dieselbe Route */
export const istPortalPfad = (pathname: string) => /^\/(api\/)?k(\/|$)/i.test(pathname);
