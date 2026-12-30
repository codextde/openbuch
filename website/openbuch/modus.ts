/**
 * Hell und dunkel wie in der App: Beide liegen unter derselben Adresse und teilen sich localStorage (apps/web/src/lib/theme.ts,
 * MODE_KEY). Läuft im <head>, bevor Starlight sein eigenes Thema liest; eine Wahl in der Hilfe gilt danach auch in der App.
 */
export const MODUS_UEBERNEHMEN = `(()=>{const app="haben-modus",hier="starlight-theme",zu={hell:"light",dunkel:"dark",system:""},von={light:"hell",dark:"dunkel",auto:"system"};
try{const m=zu[localStorage.getItem(app)];if(m!==undefined)localStorage.setItem(hier,m)}catch{}
addEventListener("click",(e)=>{const wahl=e.target instanceof Element&&e.target.closest("[data-theme-choice]");if(wahl)try{localStorage.setItem(app,von[wahl.dataset.themeChoice]??"system")}catch{}})})()`;
