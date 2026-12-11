# Rundgang – Baustellenberichte

Web-App (PWA) für Begehungs- und Tagesberichte auf der Baustelle.

- Projekte mit Bauherr und Beteiligten (Firma, Funktion, Ansprechpartner, Mail, Telefon)
- Berichte mit automatisch übernommenem Datum, Uhrzeit und Wetter (Open-Meteo)
- Feststellungen mit Foto, Einstufung OK / Mangel / Hinweis, Text, Zuständigkeit, Frist
- Standort je Foto mit Adresse (Nominatim) und kleiner Karte (OpenStreetMap)
- PDF-Bericht mit Foto, Text, Karte und Adresse je Feststellung; Teilen per Mail
- Offene Mängel aus dem letzten Bericht übernehmen
- Alle Daten bleiben auf dem Gerät (IndexedDB); Sicherung als JSON-Datei

Keine Build-Schritte: die Dateien werden direkt (z. B. über GitHub Pages) ausgeliefert.
Kartendaten © OpenStreetMap-Mitwirkende, Wetterdaten Open-Meteo.
