/** Das Suchfeld von Pagefind entsteht erst im Browser und trägt nur einen title; Hilfstechnik braucht einen Namen (WCAG 4.1.2) */
export const SUCHFELD_BENENNEN =
  'addEventListener("focusin",({target:feld})=>{if(feld instanceof HTMLInputElement&&feld.type==="text"&&feld.title&&!feld.ariaLabel)feld.ariaLabel=feld.title})';
