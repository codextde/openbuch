/** Art der Anmeldung aus `user_logins.method` */
export const ANMELDEART: Readonly<Record<string, string>> = {
  passkey: "Passkey",
  passwort: "Passwort",
  authenticator: "Passwort und Authenticator",
  wiederherstellungscode: "Passwort und Wiederherstellungscode",
  "vertrauter-browser": "Passwort in vertrautem Browser",
  einrichtung: "Neues Konto",
  sso: "SSO",
};
