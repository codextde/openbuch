import { type DlsFeld, dlsFeldliste } from "./dls-format.ts";

/* Tabellen und Felder der Digitalen LohnSchnittstelle, Teil Lohn, in der Reihenfolge der Datensatzbeschreibung 2027.1 */

const ZEITRAUM = "Abr_Jahr:0 Abr_Mon:0 Anm_Jahr:0 Anm_Ztr:0";
const FELDER = {
  Programminfo: `
    Softwarehersteller:t Softwarebezeichnung:t Version:t Branche:t Anschrift:t Ort:t Kontakt_Tel:t Kontakt_eMail:t Hersteller_ID:t
    DLS_Version:t`,
  Arbeitgeberstammdaten: `
    AG_ST_Nr:t AG_Name:t AG_Strasse_Nr:t AG_Plz:t AG_Ort:t Org_Einh_1:t Org_Einh_2:t Betr_FA_Name:t BUFA_Nr_BFA:t`,
  Arbeitnehmerstammdaten: `
    ${ZEITRAUM} Aend_Zahl:0 Pers_Nr:t ID_Nr:t AN_Vorname:t AN_Nachname:t AN_Geb_Name:t AN_Titel:t AN_Strasse_Nr_HW:t AN_PLZ_HW:t
    AN_Ort_HW:t AN_Land_HW:t Geb_Dat:d Geschl:t AN_Bank:t AN_BLZ:t AN_Kto_Nr:t Eintritt:d Austritt:d Eintritt2:d Austritt2:d
    Eintritt_L:d Austritt_L:d EKM_FWA:0 St_Kl:0 AN_Konf:t EG_Konf:t KFB:1 Stpfl:t DBA:t ATE:t Grenzg:t JFB:2 MFB:2 HZB:2 Tab:t
    eTIN_Nr:t Berufs_Bez:t IBAN:t BIC:t AN_Strasse_Nr_NW:t AN_Plz_NW:t AN_Ort_NW:t AN_Land_NW:t Gerf_Besch_2vH:t Heuer_KZ:t ATZ_Beg:d
    ATZ_Ende:d Woech_Arbz:2 AE_Betrag:2 V_Empf_KZ:t V_Empf_Beg:d V_Empf_Ende:d V_Empf_Jahr:t V_Empf_B_M:t V_Empf_E_M:t StKl_Faktor:3
    Werk_AN_Strasse_Nr:t Werk_AN_PLZ:t Werk_AN_Ort:t Zuschl_PV_Ort:t Zuschl_PV_Kind:t PV_Kind_Anzahl:0 Aufst_RV:t ZB_ges_vH:2
    ELSTAM_Abruf:t ELSTAM_Abruf_Dat:d Werk_AN_Org:t Werk_AN_U_Org:t`,
  Lohnartenstammdaten: `
    LA_Nr:t LA_Beginn:d LA_Ende:d LA_Bez:t NBA_Schl:t KZ_LSt_Anm:t Nr_e_LSt_Besch:t Ges_Brutto:t St_Brutto:t Vers_bez:t P_So_Bez:t
    Mahlz_Betr:t Mahlz_Dritter:t Betr_Veranst:t Erhol_Beih:t Verpfl_Kost:t PC_Zusch:t E_LadeVor:t Fahrtk_Zusch:t BAV_Kap:t BAV_Uml:t
    BAV:t ZV_Uml:t GUV:t kfb_Aush:t Aush_LuF:t gfb_Aush_2vH:t gfb_Aush_20vH:t Sachpr_Kubi:t P_Sachzu:t Abwaelz_PLSt:t Nettozu:t
    GL_3b:t GLZ_3b:t Entsch_Verl_AP:t betr_F_Rad:t pausch_OEPNV:t SB_Bef_Whg_eT:t Zusch_Whg_eT:t pausch_beschr_Stpfl:t
    pausch_stfr_Grund:t`,
  Lohnartenabrechnungsdaten: `
    ${ZEITRAUM} Zahl_Datum:d Aend_Zahl:0 Abr_Zahl:0 Pers_Nr:t ID_Nr:t LA_Nr:t LA_Bez:t St_Schl:t Z_Einheit:t Z_Menge:2 Z_Basis:2
    Z_Prozent:2 Betrag:2 PSt_Satz:2`,
  Lohnkontendaten: `
    ${ZEITRAUM} Zahl_Datum:d Aend_Zahl:0 Abr_Zahl:0 Pers_Nr:t ID_Nr:t Anz_U:t GB_S:t GB_B:t GB_F:t GB_FR:t GB_M:t GB:t St_Brutto:2
    LSt_nach_JA:2 SolZ:2 KiSt_AN:2 KiSt_EG:2 Vers_Bez:2 Vers_Bez_stbeg_mKj:2 Vers_Bez_mKj:2 eb_AL_Ent:2 AL_mKj_Ent:2 LSt_eb_Bez:2
    Solz_eb_Bez:2 KiSt_AN_eb_Bez:2 KiSt_EG_eb_Bez:2 LoEL:2 LoEL_KUG:2 stfr_AL_DBA:2 stfr_AL_ATE:2 stfr_AL_AR:2 stfr_AGL_FWA:2
    p_AGL_FWA:2 neb_AL_Ent:2 stfr_VerpflZ_AuswT:2 stfr_AGL_dHH:2 RV_AG_ges:2 RV_AG_bst:2 RV_AN_ges:2 RV_AN_bst:2 KV_PV_AG:2 gKV_AG:2
    pKV_AG:2 gPV_AG:2 KV_AN:2 PV_AN:2 AV_AN:2 priv_KV_PV:2 BMG_VERSFB:2 Sterb_Kap_Abf_NzVB:2 KiGe:2 FB_DBA_TR:2 BMG_p_St:2 P_LSt:2
    P_SolZ:2 P_KiSt:2 BMG_p_St37b:2 P_LSt_37b:2 BMG_Knapp:2 P_LSt_Knapp:2 BMG_Kammer_HB:2 BMG_Kammer_SL:2 Kammer_HB:2 Kammer_SL:2
    SV_AN:2 St_Tage:0 LSt_vor_JA:2 Ausz_Betr:2 BAV_Foerd:2 BAV_Ref_2016:2 VermBet_stfr:2 VermBet_stpfl:2 priv_KV_PV_Pflicht:2
    priv_KV_PV_Basis:2`,
  Sozialversicherungsdaten: `
    ${ZEITRAUM} Aend_Zahl:0 Pers_Nr:t ID_Nr:t SV_Nr:t PGRS:t BGRS:t TaetS:t Betr_Nr_UVT:t Kassenbez:t Betr_Nr_KK:t Betr_Nr_AG:t
    SV_Tage:0 StaatAngSchl:t`,
} as const;

export type DlsLohnDatei = keyof typeof FELDER;
export const DLS_LOHN_DATEIEN = Object.keys(FELDER) as DlsLohnDatei[];
export const dlsLohnFelder = (datei: DlsLohnDatei): DlsFeld[] => dlsFeldliste(FELDER[datei]);
