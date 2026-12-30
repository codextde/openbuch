/** „/f/muster“ aus dem Pfad einer Seite, sonst leer. Ohne TanStack Start, damit es überall geht */
export const pfadAus = (pathname: string): string => /^\/f\/[a-z0-9-]+(?=\/|$)/.exec(pathname)?.[0] ?? "";
