# Dienstplan – Betrieb auf dem Server

Diese Anleitung beschreibt, wie der Dienstplan auf einem eigenen Server läuft.
Du brauchst dafür einen Linux-Server mit installiertem **Docker** (inklusive „Docker Compose“).

## Inhalt

- [1. Dateien auf den Server bringen](#1-dateien-auf-den-server-bringen)
- [2. Einstellungen festlegen](#2-einstellungen-festlegen)
- [3. Starten](#3-starten)
- [4. Update auf eine neue Version](#4-update-auf-eine-neue-version)
- [5. Datensicherung](#5-datensicherung)
- [6. Wiederherstellen einer Sicherung](#6-wiederherstellen-einer-sicherung)
- [7. Passwort des einzigen Admins vergessen](#7-passwort-des-einzigen-admins-vergessen)
- [8. Datenschutz (Kinderakten)](#8-datenschutz-kinderakten)
- [9. Platzplanung (Vormerkungen, Belegung, Höchstzahl Kinder, Gruppenwechsel, Schulkinder)](#9-platzplanung-vormerkungen-belegung-höchstzahl-kinder-gruppenwechsel-schulkinder)
- [10. Bundesland und Feiertage](#10-bundesland-und-feiertage)
- [11. Anwesenheit der Kinder](#11-anwesenheit-der-kinder)
- [12. Wochenübersicht und Gruppenbücher](#12-wochenübersicht-und-gruppenbücher)
- [13. Öffnungszeiten und Pflichtdienste](#13-öffnungszeiten-und-pflichtdienste)
- [14. Übersicht der Kinder (wie die Excel-Liste)](#14-übersicht-der-kinder-wie-die-excel-liste)
- [15. Mitarbeitende](#15-mitarbeitende)
- [16. Erinnerungen](#16-erinnerungen)
- [17. Termine und automatische Ereignisse im Dienstplan und Jahreskalender](#17-termine-und-automatische-ereignisse-im-dienstplan-und-jahreskalender)
- [18. Zeiterfassung: Übersicht, zu spät und früher gegangen](#18-zeiterfassung-übersicht-zu-spät-und-früher-gegangen)
- [19. Dokumente: Vorlagen (Bögen und PDF-Formulare)](#19-dokumente-vorlagen-bögen-und-pdf-formulare)
- [20. Personalschlüssel](#20-personalschlüssel)
- [21. Codes (Urlaub, Krank …)](#21-codes-urlaub-krank-)
- [22. Warnungen im Dienstplan (am Datum)](#22-warnungen-im-dienstplan-am-datum)
- [23. Menü](#23-menü)
- [24. Zeiterfassung und Mein Dienstplan am Handy](#24-zeiterfassung-und-mein-dienstplan-am-handy)
- [25. Was noch fehlt](#25-was-noch-fehlt)
- [26. Kasse](#26-kasse)
- [27. Bögen, Mitarbeitergespräche, Beobachtungsbögen und Teamsitzungen](#27-bögen-mitarbeitergespräche-beobachtungsbögen-und-teamsitzungen)
- [28. Rechte und Rollen](#28-rechte-und-rollen)
- [29. Kontakte (Adressbuch der Einrichtung)](#29-kontakte-adressbuch-der-einrichtung)
- [30. Wissen (Dokumente → Wissen) mit „Gelesen und verstanden“](#30-wissen-dokumente--wissen-mit-gelesen-und-verstanden)
- [31. Schulbezirke (Straßenliste der Stadt)](#31-schulbezirke-straßenliste-der-stadt)
- [32. Infogespräche, Bewerbungen und Hospitationen](#32-infogespräche-bewerbungen-und-hospitationen)
- [33. Dienstplan bearbeiten: Aufbau der Seite und Ausdruck](#33-dienstplan-bearbeiten-aufbau-der-seite-und-ausdruck)
- [34. Zugriffsprotokoll](#34-zugriffsprotokoll)
- [35. Anmeldung und Sicherheit](#35-anmeldung-und-sicherheit)
- [36. Hygieneplan](#36-hygieneplan)
- [37. Kinder aus einer Excel-Liste übernehmen](#37-kinder-aus-einer-excel-liste-übernehmen)

## 1. Dateien auf den Server bringen

Kopiere den kompletten Projektordner auf den Server, z. B. nach `/opt/dienstplan`.

## 2. Einstellungen festlegen

1. Kopiere `deploy/.env.example` nach `/opt/dienstplan/.env`.
2. Trage ein:
   - `NUXT_APP_SECRET`: mindestens 32 zufällige Zeichen (z. B. mit `openssl rand -base64 32` oder aus einem Passwort-Manager).
     Mit diesem Wert verschlüsselt die App auch die Schlüssel des zweiten Anmeldeschritts. **Nicht mehr ändern**, solange
     die App läuft – sonst muss jede Person mit zweitem Anmeldeschritt ihn neu einrichten (Abschnitt 35). Fehlt der Wert,
     startet die App nicht (Fehlermeldung „NUXT_APP_SECRET is not set“ im Protokoll des Servers).
   - `ADMIN_USERNAME` und `ADMIN_PASSWORD`: Zugang für die erste Anmeldung (mindestens 12 Zeichen). Das Passwort muss beim
     ersten Login geändert werden, danach richtet der Zugang sofort den zweiten Anmeldeschritt ein (Abschnitt 35).
   - `DOMAIN`: die Internetadresse, unter der der Dienstplan erreichbar sein soll.
   - `NUXT_TRUSTED_PROXY_HOPS=1`: Die App steht hinter Caddy (Abschnitt 3). Nur so erkennt sie die Adresse der Geräte
     für die Grenze der Anmeldeversuche (Abschnitt 35).
   - `NUXT_TWO_FACTOR=on`: schaltet den zweiten Anmeldeschritt ein (Abschnitt 35). Ohne diese Zeile ist er aus.

## 3. Starten

```bash
cd /opt/dienstplan
docker compose --profile https up -d --build
```

Danach ist der Dienstplan unter `https://<DOMAIN>` erreichbar. Das HTTPS-Zertifikat holt Caddy automatisch.
Voraussetzung: Die Domain zeigt auf den Server, und die Ports 80 und 443 sind offen.

Ohne HTTPS nur im lokalen Netz: Trage in der Datei `.env` diese zwei Zeilen ein
(`docker-compose.yml` bleibt unverändert) und starte nur mit `docker compose up -d --build`
(die dritte Zeile ersetzt die Zeile `NUXT_TRUSTED_PROXY_HOPS=1`, denn ohne Caddy steht kein Proxy vor der App):

```
BIND_ADDRESS=0.0.0.0
NUXT_SESSION_COOKIE_SECURE=false
NUXT_TRUSTED_PROXY_HOPS=0
```

Danach ist der Dienstplan im lokalen Netz unter `http://<Server-Adresse>:3000` erreichbar.

Lege außerdem gleich nach der Einrichtung unter *Benutzer* einen zweiten Admin-Zugang an
(z. B. für eine Stellvertretung). So kommst du auch dann wieder hinein, wenn ein Passwort verloren geht.

Ausdrucke: Jeder Ausdruck der App hat unten rechts klein **„Seite x von y“** (auch im PDF). Datum, Seitentitel und
Web-Adresse des Browsers stehen nicht mehr darauf; das Häkchen „Kopf- und Fußzeilen“ muss niemand mehr wegnehmen
(Chrome und Edge bieten es dort gar nicht mehr an). Das gilt für Chrome und Edge ab Version 131; ein älterer Browser
druckt wie früher seine eigene Kopf- und Fußzeile – dann den Browser aktualisieren.

## 4. Update auf eine neue Version

```bash
cd /opt/dienstplan
# neue Projektdateien hierher kopieren, dann:
docker compose --profile https up -d --build
```

Die Daten bleiben erhalten; die Datenbank wird beim Start automatisch auf die neue Version gebracht.
Ausnahme: Mit dem Update auf die 6-stellige Stempel-PIN werden alle bisherigen PINs gelöscht und müssen neu gesetzt
werden (siehe Abschnitt 15, „Stempel-PIN“).

Löschfristen: Die App löscht nach einem Update **nichts von selbst** – auch nicht die Daten von Personen, die vor
Jahren ausgeschieden sind, oder alte Kinderakten. (Einzige Ausnahmen: Einträge des Zugriffsprotokolls, die älter als 12
Monate sind, Abschnitt 34, und die gemerkten Schritte für „Rückgängig“ im Dienstplan nach 12 Stunden, Abschnitt 33.)
Was nach Ablauf einer Frist gelöscht werden darf, steht für den
Träger unter **Mehr → Datenschutz & Löschen**; dort löscht er von Hand (siehe „Löschfristen“ in Abschnitt 15). Setz vorher bei
Stundenkonto-Buchungen über ausgezahlte Überstunden das Häkchen **„ausgezahlt“** (Seite der Person → Stunden &
Vertrag → Stundenkonto-Buchungen): Nur dann gilt für sie die längere Frist (voreingestellt 8 Jahre).

## 5. Datensicherung

- **Sicherungs-Passwort:** Der Träger legt in der App unter *Mehr → Datenschutz & Löschen → Datensicherung* einmal ein
  **Sicherungs-Passwort** fest (mindestens 12 Zeichen, zweimal eingeben, zur Bestätigung das eigene Anmelde-Passwort).
  Danach sind alle Sicherungen damit verschlüsselt. Der Server speichert das Passwort **nicht** (nur einen öffentlichen
  Schlüssel, mit dem er verschlüsseln, aber nicht entschlüsseln kann): Ohne das Passwort kann niemand eine Sicherung
  öffnen – auch der Betreiber nicht. Das Passwort gehört aufgeschrieben in den Tresor.
- **Automatisch:** Die App legt jede Nacht eine Kopie der Datenbank im Datenbereich im Ordner `backups` ab und behält die
  letzten 14 Tage. Mit Sicherungs-Passwort heißt sie `app-JJJJ-MM-TT.sicherung` (verschlüsselt). Solange noch keins
  festgelegt ist, bleibt sie unverschlüsselt (`app-JJJJ-MM-TT.db`), damit keine Sicherung fehlt; der Träger sieht dann
  den Hinweis „Bitte lege ein Sicherungs-Passwort fest“. Beim Festlegen verschlüsselt die App die vorhandenen
  `.db`-Sicherungen und löscht die unverschlüsselten Dateien. Gelöscht heißt hier: Die Datei ist weg, ihr Inhalt wird aber
  nicht überschrieben – Reste können auf der Festplatte bleiben, bis der Platz neu belegt wird (deshalb auch die
  Festplattenverschlüsselung, Abschnitt 8). Die 14 Tage zählen nach dem Datum, egal ob `.db` oder `.sicherung`.
- **Von Hand:** In der App unter *Mehr → Datenschutz & Löschen → Datensicherung → Datenbank herunterladen*
  (Dateiname `dienstplan-JJJJ-MM-TT.sicherung`, verschlüsselt). Ohne Sicherungs-Passwort ist der Knopf gesperrt.
- **Arbeit im Hintergrund:** Verschlüsseln, Umstellen und Prüfen laufen auf dem Server im Hintergrund (in der Datei
  `server/lib/backupWorker.mjs`, die das Image mitbringt; fehlt sie, steht das beim Start im Log und im Reiter), immer nur eine
  Arbeit zugleich. Hängt eine Datei zu lange (über 5 Minuten plus 2 Sekunden je MB), wird die Arbeit gestoppt und im
  Reiter gemeldet; die Nachtsicherungen laufen weiter; der Reiter zeigt den Fortschritt („Sicherungen auf das neue Passwort umstellen … 3 von 14“) und danach das
  Ergebnis. Die Seite darf man dabei verlassen. Die Nachtsicherung des Tages kommt immer zuerst: Lässt sich eine alte
  unverschlüsselte Sicherung nicht verschlüsseln, bleibt sie, wie sie ist, und der Reiter nennt sie.
- **Passwort prüfen:** Unter *Datensicherung → Passwort prüfen* öffnet der Server mit dem eingegebenen Passwort die
  neueste Nachtsicherung probeweise und prüft sie („Das Passwort stimmt, die Sicherung vom … ist lesbar.“). Dafür legt
  er kurz eine **unverschlüsselte Kopie** im Ordner `/data/tmp` an und löscht sie gleich danach (und bei jedem Start).
  Gelöscht heißt auch hier: nicht überschrieben (siehe oben). In diesem Ordner löscht die App nur ihre eigenen
  Dateien (`download-…`, `pruefung-…`); ein anderer Ordner lässt sich mit `BACKUP_TEMP_DIR` einstellen, aber nie der
  Ordner der Datenbank oder der Sicherungen – das lehnt die App ab und zeigt es im Reiter. Nach 5 falschen Versuchen sind Prüfen, Ändern und
  Fortsetzen gesperrt: 15 Minuten, beim nächsten Mal 1 Stunde, dann 24 Stunden; das richtige Passwort setzt das zurück.
- **Passwort ändern:** braucht das bisherige Sicherungs-Passwort. Die Nachtsicherungen auf dem Server werden auf das neue
  umgestellt. **Schon heruntergeladene Dateien bleiben mit dem alten Passwort verschlüsselt** – das alte Passwort also
  aufheben, solange es solche Dateien gibt.
- **Umstellung fortsetzen:** Wird eine Umstellung unterbrochen (z. B. Neustart des Servers) oder liegen nach dem
  Wiederherstellen (Abschnitt 6) Nachtsicherungen mit einem früheren Sicherungs-Passwort im Ordner, zeigt der Reiter
  das an. Mit dem früheren Passwort und *Umstellung fortsetzen* werden sie auf das aktuelle umgestellt.
- **Passwort vergessen:** *Datensicherung → Altes Sicherungs-Passwort vergessen?* legt ein neues fest. Zuerst legt der
  Server eine neue Nachtsicherung mit dem neuen Passwort an; klappt das nicht, wird nichts gelöscht. Danach bleiben die
  Nachtsicherungen, die das neue Passwort öffnet (es war schon einmal gültig); die übrigen werden gelöscht.
  Heruntergeladene Dateien mit dem alten Passwort sind unbrauchbar. Es gibt keinen anderen Weg an die alten Sicherungen.
  **Vorher die Sicherungen vom Server holen** (nächster Punkt) – fällt das alte Passwort später wieder ein, lassen sie
  sich damit noch öffnen.
- **Sicherungen vom Server holen** (z. B. auf einen anderen Rechner kopieren). Erst den Zielordner
  anlegen, dann den Inhalt des Server-Ordners hineinkopieren (der Punkt am Ende ist wichtig):

  ```bash
  mkdir -p backups
  docker compose cp dienstplan:/data/backups/. ./backups/
  ```

Bewahre Sicherungen immer auch außerhalb des Servers auf.

Seit es die Kinderakten gibt, liegen auch alle Kinderdaten und hochgeladenen Dokumente (PDF, Fotos) in der
Datenbank. Die Datenbank und damit jede Sicherung ist deshalb größer als früher und enthält sensible
Daten. Behandle jede Sicherung wie die Kinderakten selbst (siehe Abschnitt 8) – auch eine verschlüsselte. Auch das
Zugriffsprotokoll (Abschnitt 34) steckt in jeder Sicherung; das Herunterladen einer Sicherung steht selbst darin.

## 6. Wiederherstellen einer Sicherung

Gehe dafür in den Projektordner (`cd /opt/dienstplan`). Eine verschlüsselte Sicherung (`.sicherung`) wird zuerst
entschlüsselt (Schritt A), danach folgen die vier Schritte. Eine alte unverschlüsselte Sicherung (`.db`, von vor dem
Sicherungs-Passwort) braucht Schritt A nicht. Ersetze die Dateinamen durch die deiner Sicherung: eine von Hand
heruntergeladene Datei (`dienstplan-JJJJ-MM-TT.sicherung`) oder eine Nachtsicherung aus dem Ordner `backups`
(`app-JJJJ-MM-TT.sicherung`, siehe Abschnitt 5).

**Nur Sicherungen aus eigener, geschützter Ablage zurückspielen.** Die Verschlüsselung schützt vor fremdem Lesen, sie
beweist aber nicht, woher eine Datei stammt: Wer an die Datenbank kommt, könnte eine Datei unterschieben, die sich mit
dem Sicherungs-Passwort öffnen lässt. Im Datenbereich muss für die entschlüsselte Datei noch einmal etwa so viel Platz
frei sein, wie die Datenbank groß ist.

**A. Entschlüsseln** (nur bei `.sicherung`; du brauchst das Sicherungs-Passwort):

1. Nur bei einer heruntergeladenen Datei: sie in den Datenbereich kopieren (eine Nachtsicherung liegt schon dort):

   ```bash
   docker compose cp ./dienstplan-2026-10-05.sicherung dienstplan:/data/restore.sicherung
   ```

2. Entschlüsseln. Das Programm fragt nach dem Sicherungs-Passwort (beim Tippen ist nichts zu sehen) und legt
   `/data/restore.db` erst an, wenn die ganze Datei geprüft ist:

   ```bash
   docker compose run --rm --entrypoint node dienstplan scripts/backup-decrypt.mjs /data/restore.sicherung /data/restore.db
   ```

   Für eine Nachtsicherung statt `/data/restore.sicherung` ihren Pfad nehmen, z. B.
   `/data/backups/app-2026-10-05.sicherung`. Meldungen: „Das Passwort ist falsch.“ (noch einmal versuchen), „Die Datei
   ist beschädigt oder unvollständig.“ (eine andere Sicherung nehmen). Ohne Terminal (z. B. in einem Skript) liest das
   Programm das Passwort aus der Umgebungsvariable `BACKUP_PASSWORD` (`docker compose run --rm -e BACKUP_PASSWORD …`);
   dann steht es aber in der Befehlsgeschichte – im Normalfall lieber eintippen.

   **Abbrechen?** Dann die entschlüsselte Datei wieder löschen – sie ist **unverschlüsselt**:

   ```bash
   docker compose run --rm --entrypoint sh dienstplan -c "rm -f /data/restore.db /data/restore.sicherung"
   ```

Dann die vier Schritte:

1. Dienstplan anhalten:

   ```bash
   docker compose stop dienstplan
   ```

2. Sicherung an die Stelle der Datenbank bringen – die entschlüsselte aus Schritt A:

   ```bash
   docker compose run --rm --entrypoint sh dienstplan -c "mv /data/restore.db /data/app.db && rm -f /data/restore.sicherung"
   ```

   oder eine alte unverschlüsselte `.db`-Datei vom Rechner:

   ```bash
   docker compose cp ./dienstplan-2026-10-05.db dienstplan:/data/app.db
   ```

3. Alte Zwischendateien entfernen und die Zugriffsrechte richtig setzen:

   ```bash
   docker compose run --rm --user root --entrypoint sh dienstplan -c "rm -f /data/app.db-wal /data/app.db-shm && chown node:node /data/app.db"
   ```

4. Dienstplan wieder starten:

   ```bash
   docker compose start dienstplan
   ```

Warum Schritt 3 wichtig ist: Die Datenbank legt neben `app.db` kurzzeitig Zwischendateien an.
Bleiben die alten Zwischendateien liegen, vermischen sie sich mit der wiederhergestellten Sicherung und
die Daten werden falsch oder unbrauchbar. Außerdem gehört die kopierte Datei sonst dem falschen Benutzer,
und die App kann nicht mehr in die Datenbank schreiben.

**Danach das Sicherungs-Passwort prüfen:** Die wiederhergestellte Datenbank bringt das Sicherungs-Passwort mit, das zur
Zeit der Sicherung galt; die Nachtsicherungen im Ordner `backups` sind dagegen mit dem zuletzt gültigen verschlüsselt.
Melde dich als Träger an und prüfe unter *Datensicherung → Passwort prüfen* das Passwort, **das zur Zeit der Sicherung
galt**. Geprüft wird dabei die neueste Nachtsicherung, die mit diesem Passwort gemacht wurde. Gibt es keine mehr, heißt
es „Das Passwort stimmt. Es gibt noch keine Nachtsicherung mit diesem Passwort zum Prüfen.“ – das ist hier normal; die
neueren Nachtsicherungen zeigt der Reiter als „mit einem früheren Sicherungs-Passwort verschlüsselt“.

- Stimmt es und ist es nicht das aktuelle: *Passwort ändern* (das zur Zeit der Sicherung → das aktuelle). Die
  Nachtsicherungen mit dem aktuellen Passwort werden dabei mitgenommen.
- Kennt es niemand mehr: *Altes Sicherungs-Passwort vergessen?* und dabei das **aktuelle** Passwort als neues eingeben.
  Der Server legt zuerst eine neue Sicherung an; die Nachtsicherungen, die das aktuelle Passwort öffnet, bleiben.
  Vorher die Sicherungen vom Server holen (Abschnitt 5).
- Nennt der Reiter danach noch Sicherungen mit einem früheren Passwort: *Umstellung fortsetzen* (Abschnitt 5).

Stammt die Sicherung von vor dem Sicherungs-Passwort, erscheint wieder der Hinweis „Bitte lege ein Sicherungs-Passwort
fest“.

**Sicherungs-Passwort verloren:** Dann lässt sich keine verschlüsselte Sicherung mehr öffnen – auch nicht vom Betreiber
oder vom Hersteller. Der laufende Dienstplan ist davon nicht betroffen. Leg sofort ein neues fest (Abschnitt 5,
„Passwort vergessen“), damit wieder brauchbare Sicherungen entstehen.

## 7. Passwort des einzigen Admins vergessen

Ein anderer Admin kann unter *Benutzer* das Passwort zurücksetzen. Gibt es keinen weiteren Admin
(Tipp: Lege bei der Einrichtung immer einen zweiten Admin-Zugang an), gehe so vor. Derselbe Weg hilft, wenn der
**letzte Träger** sein Handy und seine Wiederherstellungs-Codes verloren hat (zweiter Anmeldeschritt, Abschnitt 35):
Er setzt Passwort **und** zweiten Anmeldeschritt dieses Zugangs zurück und meldet ihn überall ab.

1. Öffne die Datei `.env` im Projektordner. Achte darauf, dass `ADMIN_USERNAME` der Name des betroffenen
   Admins ist, und füge diese Zeile hinzu (mindestens 12 Zeichen):

   ```
   ADMIN_RESET_PASSWORD=<neues Passwort>
   ```

2. Starte den Dienstplan neu:

   ```bash
   docker compose up -d
   ```

3. Melde dich mit dem neuen Passwort an. Die App verlangt sofort ein eigenes neues Passwort und danach,
   den zweiten Anmeldeschritt neu einzurichten (neuer QR-Code, neue Wiederherstellungs-Codes).
4. Lösche die Zeile `ADMIN_RESET_PASSWORD=…` wieder aus der Datei `.env` und starte noch einmal
   mit `docker compose up -d`. Die App wendet denselben Wert nur **einmal** an: Sie merkt sich einen Prüfwert davon (nie
   das Passwort selbst), und ein weiterer Neustart mit derselben Zeile ändert nichts mehr (im Protokoll des Servers steht
   dann ein Hinweis). Für ein neues Notfall-Zurücksetzen braucht es einen **anderen** Wert. Trotzdem gehört die Zeile
   gelöscht: Wer die Datei `.env` lesen kann, kennt sonst das Passwort, bis der Träger es geändert hat.
5. Das Zurücksetzen steht im **Zugriffsprotokoll** (Abschnitt 34) als „Passwort zurückgesetzt“ bzw. „Zweiten
   Anmeldeschritt zurückgesetzt“ durch „Betreiber (ADMIN_RESET_PASSWORD)“.

## 8. Datenschutz (Kinderakten)

### Was gespeichert wird

Die Kinderakten (Stammdaten, Notizen, Kontakte usw.) und alle hochgeladenen Dokumente liegen in der
Datenbank des Dienstplans (im Docker-Betrieb die Datei `/data/app.db`). Erlaubt sind PDF-, JPG- und
PNG-Dateien bis 30 MB pro Dokument. Es gibt keinen separaten Ordner mit Dokumenten: Wer die
Datenbank hat, hat alles.

**Größe hochgeladener Dateien (30 MB, seit 23.11.2026; vorher 10 MB):** Das gilt für jede hochgeladene Datei – Kinder- und
Personalakte, Vorlagen, Wissen, Dokumente des Gesundheitsamts, Attest der Wiederzulassung, Anhänge der Unfallanzeigen,
Kassenbelege und ausgefüllte PDFs (nur die Straßenliste der Schulbezirke: 10 MB). Die App prüft die Größe schon beim
Auswählen („Die Datei ist zu groß (31,2 MB). Erlaubt sind höchstens 30 MB.“), der Server noch einmal, bevor er die
Datei annimmt. Er liest eine Hochladung genau einmal in den Speicher: eine 30-MB-Datei belegt etwa 30 MB, nicht ein
Vielfaches (wichtig für den Container mit 1024 MB). Große Dateien machen die Datenbank und damit **jede Sicherung**
größer: zehn Dokumente à 30 MB sind 300 MB mehr in `app.db`, in jeder Sicherung unter `/data/backups` und im Download
„Datensicherung“ – bitte den freien Speicherplatz des Servers im Blick behalten. Beim Speichern wächst kurz auch die
Datei `app.db-wal` um die Größe der Datei. Gelöschte Dokumente werden überschrieben (secure_delete); der Platz in der
Datenbank wird wiederverwendet, die Datei selbst wird aber nicht kleiner.

**Dokumentart „Nachweis ärztliche Impfberatung (§ 34 Abs. 10a IfSG)“:** Vor der ersten Aufnahme in eine Kita weisen die
Eltern schriftlich nach, dass sie zeitnah ärztlich zum Impfschutz des Kindes beraten wurden; fehlt der Nachweis,
benachrichtigt die Leitung das Gesundheitsamt. Dafür gibt es diese Dokumentart in jeder Einrichtung (beim Update dazu
gekommen, wo es noch keine Art mit diesem Namen gab). Sie ist „wichtig“ (erscheint unter Kinder → Kinderakte-Dokumente), aber
nicht „für jedes Kind nötig“ – Kinder, die schon vorher aufgenommen wurden, brauchen keinen. Wer sie für neue Kinder rot
markiert haben will, setzt in den Einstellungen „für jedes Kind nötig“. Die App blockiert nichts. Quelle: § 34 Abs. 10a
IfSG; Stand 19.11.2026.

### Einwilligungen

Die Einwilligungen in der Akte (ja / nein / offen) sind in Blöcke geteilt: **„Datenschutz“**, **„Messenger
(WhatsApp, Signal)“** mit „Kontaktaufnahme über WhatsApp“, „Fotos über WhatsApp versenden“, **„Fotos über Signal
versenden“** und „WhatsApp-Elterngruppe“, und **„Gesundheit“** mit „Fieber messen“, „Sonnenschutz auftragen“,
„Pflaster kleben“ und **„Darf mit Insektenschutz eingesprüht werden“**. Bei „nein“ zum Insektenschutz steht in der
Anwesenheitsliste (und im Ausdruck) „kein Insektenschutz“ – auch wenn die Einrichtung die Frage umbenennt oder
ausblendet. Früher gab es „Fotos über WhatsApp versenden“ zweimal (auch unter Datenschutz); die beiden Werte wurden
zusammengeführt: war einer offen, gilt der andere; widersprachen sich ja und nein, gilt **nein**.

**Eigene Fragen je Einrichtung.** Die Fragen sind seit diesem Update Sache der Einrichtung: Unter *Einstellungen →
Kinder → Einwilligungen & Erlaubnisse* ändert die Leitung (wer die Kinder-Einstellungen ändern darf) Text, Kurzname
(die Spaltenüberschrift in der Übersicht) und Bereich, legt neue Fragen und Bereiche an, ordnet sie und blendet sie
aus. Löschen lässt sich nur eine Frage, die noch kein Kind beantwortet hat (auch nicht früher – der Verlauf zählt mit);
sonst nur **ausblenden** – die Antworten bleiben als Nachweis und stehen in der Akte unter „ausgeblendete Fragen“.
**Der Text einer beantworteten Frage bleibt fest:** Sobald ein Kind „ja“ oder „nein“ geantwortet hat (oder einmal
hatte), lässt sich der Fragetext nicht mehr ändern – nicht einmal ein Tippfehler. Das Feld ist dann grau mit dem
Hinweis „Diese Frage wurde schon beantwortet. Leg für einen neuen Text eine neue Frage an und blende die alte aus.“;
die App lehnt eine Änderung auch selbst ab. Grund: Die Eltern haben genau diesem Wortlaut zugestimmt (Art. 7 Abs. 1
DSGVO); ein neuer Text braucht eine neue Antwort. Kurzname, Bereich, Ausblenden und Reihenfolge bleiben frei. Dort lässt sich eine Einwilligung noch
widerrufen („nein“) oder die Antwort löschen („offen“), z. B. wenn Eltern widerrufen (Art. 7 Abs. 3 DSGVO); ein neues
„ja“ gibt es erst, wenn die Leitung die Frage wieder einblendet. Die drei Erlaubnisse „Fieber
messen“, „Sonnenschutz auftragen“ und „Pflaster kleben“ standen früher im Abschnitt „Gesundheit“ der Akte; sie sind
jetzt Fragen im Bereich „Gesundheit“ der Einwilligungen (nach einem Gruppenwechsel also mit „Einwilligungen“ zu
bestätigen, nicht mehr mit „Gesundheit“). Beim Update bekam jede Einrichtung genau die bisherigen 14 Fragen, und jede
Antwort (ja / nein) wurde übernommen; neue Einrichtungen beginnen mit denselben Fragen. Zieht ein Kind in eine andere
Einrichtung um, gehen seine Antworten mit: zur Frage dort mit demselben Ursprung, solange sie dort noch dasselbe fragt
(gleicher Text), sonst zur Frage mit demselben Text; gibt es keine, wird die Frage dort ausgeblendet angelegt, damit
die Antwort erhalten bleibt. Nur die Frage zum Insektenschutz geht immer zur Insektenschutz-Frage der neuen
Einrichtung, auch wenn sie dort anders heißt.

**Nachweis: wann und von wem (Verlauf).** Zu jeder Antwort speichert die App, **wann** sie gegeben oder geändert
wurde und **von wem** (der Name des Zugangs, so wie er damals hieß – er bleibt, auch wenn der Zugang später gelöscht
wird). In der Akte steht unter jeder Antwort „seit TT.MM.JJJJ (Name)“. Antworten von vor diesem Update haben kein
Datum – die App erfindet keins; dort steht **„vor Einführung des Verlaufs erfasst“**, bis die Antwort das nächste Mal
geändert wird. Der Knopf **„Verlauf“** im Abschnitt Einwilligungen zeigt jede Änderung des Kindes, neueste zuerst:
die Frage, vorher → nachher („ja“, „nein“ oder „offen“), wer und wann – also auch jeden **Widerruf** (ja → nein) und
jedes Löschen einer Antwort (→ offen). Nur echte Änderungen zählen: Speichern ohne Änderung schreibt nichts. Der
Verlauf lässt sich nicht bearbeiten. Er geht beim Umzug in eine andere Einrichtung mit den Antworten mit (jede
Änderung dort mit „übernommen aus ‹Einrichtung›“, auch für Fragen, deren Antwort inzwischen gelöscht ist – sie werden
dort ausgeblendet angelegt; fragt die neue Einrichtung dieselbe Frage anders, z. B. beim Insektenschutz, zeigt der
Verlauf den Wortlaut, den die Eltern beantwortet haben; gibt es in der alten Einrichtung zwei Fragen mit gleichem
Text, gilt drüben die erste Antwort, der Verlauf beider geht mit), wird mit der Akte gelöscht (auch nach Löschfrist) und steht in der **Datenauskunft** unter
„Einwilligungen und Erlaubnisse: Verlauf“. Im Ausdruck der Akte steht bei jeder Antwort ebenfalls „seit …“. Die
unterschriebene Einwilligung auf Papier (Dokumentart „Datenschutz-Einwilligung“) bleibt der eigentliche Nachweis; der
Verlauf zeigt, was in der App wann eingetragen wurde.

**„Mama / Papa“ hinter „ja“.** Bei einer Frage kann die Einrichtung festhalten, **für wen** der Eltern die Einwilligung
gilt. Dafür hat jede Frage unter *Einstellungen → Kinder → Einwilligungen & Erlaubnisse* den Schalter **„Mama / Papa
auswählen“** (beim Bearbeiten der Frage; in der Liste steht dann „Mama / Papa“ hinter der Frage). Ändern darf ihn, wer
die Fragen ändern darf (die Leitung, der Träger). Eingeschaltet ist er von Anfang an bei **„Kontaktaufnahme über
WhatsApp“** und **„Fotos über WhatsApp versenden“** – bei bestehenden Einrichtungen durch das Update, bei neuen
Einrichtungen von selbst. Das Update schaltet ihn auch bei eigenen Fragen der Einrichtung ein, die genau so lauten
(ohne Rücksicht auf Groß-/Kleinschreibung und Leerzeichen, „per“ statt „über“ zählt gleich – z. B. eine neu angelegte
Frage, die eine ausgeblendete ersetzt); bei allen anderen Fragen ist er aus. **Hat die Einrichtung eine WhatsApp-Frage
anders formuliert** (z. B. „Kontaktaufnahme über WhatsApp / Signal“), sollte die Leitung nach dem Update dort den
Schalter prüfen: In der Liste steht „Mama / Papa“ hinter jeder Frage, bei der er an ist.
In der Akte erscheinen bei so einer Frage hinter **„ja“**
zwei Häkchen **„Mama“** und **„Papa“** (eins, beide oder keins). Bei „nein“ oder „offen“ gibt es keine Häkchen, und
gespeicherte werden gelöscht. Antworten von vor dem Update stehen auf „ja“ ohne Häkchen. Wer die Einwilligungen ändern
darf, darf auch die Häkchen setzen – am Tablet wie bisher. Angezeigt wird die Antwort überall, wo sie steht (Akte,
Übersicht und ihr Ausdruck, Ausdruck der Akte), als **„ja (Mama, Papa)“**, **„ja (Mama)“**, **„ja (Papa)“** oder nur
**„ja“**, wenn keins angekreuzt ist; in der Übersicht steht „Mama, Papa“ hinter dem ✓. Jede Änderung der Häkchen steht im
**„Verlauf“** wie eine geänderte Antwort (wer, wann, vorher → nachher, z. B. „ja (Mama) → ja (Mama, Papa)“). **Schaltet
die Einrichtung den Schalter aus,** verschwinden die Häkchen aus Akte, Übersicht und Ausdruck, bleiben aber gespeichert:
Wird er wieder eingeschaltet, sind sie wieder da (ein „nein“ in der Zwischenzeit löscht sie trotzdem). Der Verlauf
zeigt die Häkchen immer, wie sie damals waren. Bei einer ausgeblendeten Frage lassen sich Häkchen eines gespeicherten
„ja“ abwählen, aber nicht neu setzen. Beim **Gruppenwechsel** bleibt alles in derselben Akte; beim **Umzug in eine
andere Einrichtung** gehen die Häkchen mit der Antwort und dem Verlauf mit (angezeigt, wenn die Frage dort den Schalter
an hat; eine dort neu ausgeblendet angelegte Frage übernimmt den Schalter). Beim Übernehmen eines Infogesprächs als
Vormerkung werden keine Einwilligungen übernommen. In der **Datenauskunft** stehen die Häkchen als „ja gilt für Mama“ /
„ja gilt für Papa“ bei den Antworten und als vorher/nachher im Verlauf; die Datensicherung enthält sie wie alle Daten.

**Reiter der Übersicht.** Welche Reiter *Kinder → Übersicht* hat und welche Spalten jeder zeigt, legt die Leitung
unter *Einstellungen → Kinder → Reiter der Übersicht* fest: Reiter anlegen, umbenennen, ordnen, löschen; je Reiter
Spalten aus den Fragen (nach Bereich) und den festen Feldern der Akte wählen und ordnen (Geburtsdatum, Gruppe,
Adresse, künftige Schule, Masernnachweis, Belehrung, Allergien, Kinderarzt, Medikamente, Abholberechtigte,
Sorgeberechtigte, Kontaktverbote, Anruf-Reihenfolge, Telefonnummern, Elterngespräche, Beobachtungen). Nach dem Update hat jede
Einrichtung die bisherigen acht Reiter mit denselben Spalten – die Übersicht sieht aus wie vorher; mit Migration 0163 kommt der Reiter „Beobachtungen“ dazu (Abschnitt 14). Löscht eine Einrichtung alle Reiter, zeigt die Übersicht
nur einen Hinweis.

*Für den Betrieb:* Die alten Spalten der Einwilligungen in der Tabelle `children` (`consent_*`, `may_take_temperature`,
`may_apply_sunscreen`, `may_apply_plaster`) las und schrieb die App seit der Migration 0111 nicht mehr; die Migration
0173 (Verlauf der Einwilligungen) entfernt sie. Ein Zurück auf eine Version vor 0111 geht damit nicht mehr (nur über
eine Datensicherung von davor). Die Antworten selbst stehen seit 0111 in `child_consent_answers` (mit `changed_at`,
`changed_by_user_id`, `changed_by_name`; leer = vor 0173 erfasst), jede Änderung in `child_consent_changes`.
Migration `0184_consent_parents` ergänzt `child_consent_questions.parents_choice` (an für die Schlüssel
`whatsappContact` und `whatsappPhotos` und für Fragen ohne Schlüssel mit demselben Text – verglichen ohne
Groß-/Kleinschreibung und Leerzeichen, „per“ = „über“ –, sonst aus), `child_consent_answers.mother` / `father` und
`child_consent_changes.before_mother` / `before_father` / `after_mother` / `after_father` (alle bestehenden
Zeilen: nicht angekreuzt).

### Wer sieht was

| Rolle | Kinderakten |
|---|---|
| Träger und Leitung | sehen alles in ihrer (gewählten) Einrichtung: alle Kinder, auch vertrauliche Dokumente und Notizen („Vertrauliches öffnen“ haben sie immer). Nur sie dürfen ein Kind abmelden, das Archiv sehen und eine Vormerkung oder ein Kind, das noch nicht angefangen hat, löschen. Eine **archivierte** Akte löscht nur der Träger (siehe „Löschen nach der Aufbewahrungsfrist“). Das gilt im Büro und am Tablet. |
| Mitarbeiter | sehen die Kinder **nur am Tablet der eigenen Einrichtung**, und dort nur lesend: alle aktiven Kinder, Vormerkungen und künftige Vertragskinder nur, wenn die Schalter (siehe unten) an sind. Vertrauliche Dokumente öffnen sie nicht (Art und Datum sehen sie, den Titel nicht), vertrauliche Notizen anderer sehen sie gar nicht (außer mit „Vertrauliches öffnen“, siehe unten), und abgemeldete Kinder (Archiv) sehen sie nicht. Mit dem eigenen Konto (Handy, privater PC) sehen sie keine Kinder. Beobachtungsbögen und Entwicklungsgespräche der Kinder ihrer Gruppe legen sie am Tablet an und füllen sie aus (Abschnitt 27). |
| Mitarbeiter mit dem Recht „eintragen und Akten ändern“ (früher „darf Kinderakten pflegen“) | dürfen am Tablet zusätzlich Kinder anlegen und bearbeiten und Dokumente hochladen. Vertrauliche Dokumente öffnen sie nur mit dem eigenen Recht „Vertrauliches öffnen“ (siehe unten). Abmelden, Archiv und Löschen bleiben der Leitung und dem Träger vorbehalten. |
| Gruppenleitung | darf in der Grundeinstellung dasselbe wie ein Mitarbeiter mit „eintragen und Akten ändern“ (eigene Gruppe) – und das auch **mit dem eigenen Konto** im Büro, nicht nur am Tablet. Vormerkungen und künftige Vertragskinder sieht sie wie am Tablet nur, wenn die Tablet-Schalter an sind (außer der Träger gibt ihr „Kinder: verwalten“). Siehe Abschnitt 28. |
| Aushilfen aus einer anderen Einrichtung | sehen die Kinder am Tablet nur an den Tagen, an denen sie dort eingeplant sind, nur lesend und nur, wenn der Träger die gegenseitige Aushilfe der beiden Einrichtungen freigegeben hat (Abschnitt 23). Beobachtungsbögen lesen sie nur (außer als Bezugserzieher oder für einen Bogen freigeschaltet, Abschnitt 27). |
| Personen mit „Nur Kinderzahlen“ | sehen **keine Kinder**, weder am Tablet noch mit dem eigenen Konto – unabhängig von Rolle und Ausnahmen. Am Tablet bekommen sie nach der PIN nur die Seite „Kinder heute“ mit Zahlen ohne Namen (Abschnitt 11, „Nur Kinderzahlen“). |

Das Recht „eintragen und Akten ändern“ gibt die Leitung oder der Träger bei der Person (*Mitarbeitende → Name → Zugang*,
oder *Benutzer* → „Rechte“). Es gilt am Tablet der Einrichtung. Was die Rollen sonst dürfen, stellt der Träger unter
*Mehr → Rechte und Rollen* ein (Abschnitt 28); die Tabelle oben beschreibt die Grundeinstellung.

Mitarbeiter **mit einer Gruppe** sehen am Tablet nur die Akten ihrer eigenen Gruppe (und der Gruppen, die für sie
freigeschaltet sind, nur lesend) – siehe Abschnitt 12.

### Vertrauliches öffnen, vertrauliche Notizen

- **„Vertrauliches öffnen (vertrauliche Dokumente und Notizen)“** ist ein eigener Schalter im Bereich *Kinder* (Recht
  `children.confidential`). Nur wer ihn hat, öffnet und lädt **vertrauliche Dokumente** herunter und liest die
  **vertraulichen Notizen** anderer – unabhängig von „eintragen und Akten ändern“ (bis Dezember 2026 gehörte das
  Öffnen vertraulicher Dokumente zu „eintragen und Akten ändern“). Ohne ihn zeigt die Akte ein vertrauliches Dokument
  nur mit Art und Datum, eine vertrauliche Notiz gar nicht.
- **Leitung und Träger haben ihn immer** (auf der Seite „Rechte und Rollen“ grau angehakt, nicht änderbar). Der
  Gruppenleitung und den Mitarbeitern gibt ihn der Träger in der Spalte der Rolle oder als Ausnahme bei der Person; die
  **Leitung** setzt ihn bei **Mitarbeitern ihrer Einrichtung** selbst (*Mitarbeitende → Name → Zugang*, gleich unter
  „eintragen und Akten ändern“), bei einer Gruppenleitung nur der Träger. In der Grundeinstellung haben Gruppenleitung
  und Mitarbeiter ihn nicht. Am Tablet gilt er nach dem Aufschließen wie alle Rechte der Person.
- **Er hängt nicht an „eintragen und Akten ändern“:** Wer „eintragen“ verliert (Häkchen weg), behält „Vertrauliches
  öffnen“, bis es eigens weggenommen wird – anders als vor Dezember 2026.
- **Beim Update** hat jede Rolle und jede Person den Schalter bekommen, die vorher „eintragen und Akten ändern“ hatte
  (Migration 0174) – niemand verliert also still ein Dokument, das er vorher öffnen konnte. **Bitte prüfen** danach: der
  Träger unter *Mehr → Rechte und Rollen* (Spalten Gruppenleitung und Mitarbeiter) und bei den Ausnahmen der Personen,
  die Leitung bei den Mitarbeitern ihrer Einrichtung (*Mitarbeitende → Name → Zugang*), ob alle, die ihn jetzt haben, ihn
  auch brauchen. Eine Rolle, die „Grundeinstellung“ zurücksetzt, verliert ihn wieder (die Rückfrage sagt das).
- **Vertrauliche Dokumente ändern:** Ein vertrauliches Dokument ändern (Art, Titel, Datum, „vertraulich“), neu
  ausfüllen oder löschen kann nur, wer es auch öffnen darf; für alle anderen gibt es das Dokument dafür nicht. Wer
  „Vertrauliches öffnen“ nicht hat, kann ein Dokument trotzdem als vertraulich hochladen – das Formular sagt dann, dass
  er es danach nicht mehr öffnen, ändern oder löschen kann.
- **Vertrauliche Notiz:** Beim Anlegen oder Ändern einer Notiz in der Kinderakte gibt es das Kästchen **„vertraulich“**.
  Eine vertrauliche Notiz sehen nur, wer sie geschrieben hat, die Leitung, der Träger und wer „Vertrauliches öffnen“ hat.
  Alle anderen sehen sie gar nicht – keine Zeile, keine Anzahl, kein Platzhalter; auch nicht am Tablet. Ändern und
  löschen dürfen sie (wie jede Notiz) nur, wer sie geschrieben hat, die Leitung und der Träger. Die Notiz ist mit
  „vertraulich“ gekennzeichnet; wer sie ändern darf, kann das Kästchen wieder wegnehmen.
- **Zugriffsprotokoll:** Liest jemand mit der Akte eine vertrauliche Notiz, die jemand anderes geschrieben hat, steht das
  als „Vertrauliche Notiz gelesen“ im Zugriffsprotokoll (ohne den Text, wie beim Öffnen eines vertraulichen Dokuments).
- Beim **Verschieben** in eine andere Einrichtung gehen vertrauliche Notizen mit dem Block „Notizen“ mit und bleiben
  vertraulich. Im Verschiebe-Protokoll stehen sie in einer eigenen Zeile „Notizen (vertraulich)“, die nur sieht, wer
  „Vertrauliches öffnen“ hat. In der **Datenauskunft** sind sie mit „vertraulich – vor Herausgabe prüfen“ markiert.

### Kinder am Tablet

- Auf der Startseite des Tablets gibt es unter anderem die Kacheln **Stempeln**, **Kinder** und **Dokumente** (mit
  „Vorlagen“, siehe Abschnitt 19).
  Unter „Kinder“ tippt die Person ihren Namen an und gibt ihre PIN ein; danach ist das Tablet für sie **aufgeschlossen**. Oben steht
  „Aufgeschlossen: ‹Name›“ mit dem Knopf **Sperren**. Wer die Einstellung **„Nur Kinderzahlen“** hat, sieht danach nur
  die Seite „Kinder heute“ mit Zahlen ohne Namen (Abschnitt 11, „Nur Kinderzahlen“).
- **Zurück und Start:** Das Tablet läuft als App vom Startbildschirm, ohne Zurück-Taste des Browsers. Deshalb steht
  oben links auf jeder Seite außer der Startseite der große Knopf **„← Zurück“** und daneben **Start** (mit Haus).
  „Zurück“ geht zur vorigen Seite in der App, z. B. von der Kinderakte zurück zur Liste der Kinder; gibt es keine (z. B.
  nach dem Öffnen der App oder einem Link von außen), geht er zur Startseite. **Start** geht immer zur Startseite.
  Beide sperren nicht: Auf den Kinderseiten und auf der Startseite bleibt das Tablet aufgeschlossen, bis jemand
  **Sperren** antippt oder die Sperrzeit abläuft (siehe nächster Punkt). Ist etwas noch nicht gespeichert, fragt die
  App vorher nach, wie bei jedem anderen Seitenwechsel. Im Büro und auf dem Handy gibt es die beiden Knöpfe nicht.
- **Startseite, während jemand aufgeschlossen hat:** Oben steht der Knopf **„Sperren (‹Name›)“**, daneben
  **Notfallkontakte Team** (nur die Kolleginnen und Kollegen, die zugestimmt haben, und nur solange aufgeschlossen ist;
  ohne Aufschließen gibt es dafür die Kachel „Notfallkontakte Team“ mit Name und PIN, siehe *Notfallkontakte*).
  Ebenfalls mit Name und PIN, ohne Aufschließen: die Kachel **„Hygieneplan“** zum Abhaken (Abschnitt 36).
  Unter **Kinder** geht **„Weiter als ‹Name›“** ohne PIN zurück zu den Kindern.
  - Die Startseite hält das Aufschließen **nicht** offen: Antippen, Tippen und Blättern dort zählen nicht als Bedienung
    (dort stempeln und unterschreiben alle). Die Sperrzeit läuft ab der letzten Bedienung auf den Kinderseiten, und die
    Zeitfenster „Keine automatische Sperre“ gelten auf der Startseite nicht.
  - Stempelt oder unterschreibt **eine andere Person** mit ihrer PIN oder öffnet sie die Notfallkontakte, endet das
    Aufschließen sofort (auf dem Server).
    Ebenso, wenn eine andere Person selbst aufschließt (auch für „Kinder heute“).
- Für den Zugang braucht jeder Mitarbeiter eine **PIN**. Die vergibt die Leitung wie fürs Stempeln (unter
  *Mitarbeitende*). Auch wer kein eigenes Benutzerkonto hat, kann mit der PIN aufschließen (nur lesen). Die PIN hat
  6 Ziffern; nach falschen Eingaben wird sie gesperrt – beim Stempeln und beim Aufschließen gleich (siehe Abschnitt 15,
  „Stempel-PIN“).
- Das Tablet sperrt sich wieder, wenn die **Sperrzeit** ohne Bedienung abgelaufen ist, wenn jemand „Sperren“
  antippt, von den Kinderseiten oder der Startseite aus eine andere Seite öffnet (z. B. Dienstplan, Dokumente,
  Notizen), eine andere Person aufschließt oder mit ihrer PIN stempelt, unterschreibt oder die Notfallkontakte öffnet.
  Zurück zur Startseite sperrt es nicht. Das merkt das Tablet spätestens nach einer halben Minute auch von selbst, z. B.
  wenn die Sperrzeit verkürzt oder der Person die PIN gelöscht oder eine neue PIN gegeben wurde.
- Unter *Einstellungen → Einrichtung → Tablet* stellen Leitung und Träger pro Einrichtung ein:
  - die **Sperrzeit ohne Bedienung** (1 bis 30 Minuten, voreingestellt 2 Minuten),
  - **Vormerkungen am Tablet zeigen** (voreingestellt aus),
  - **Künftige Kinder mit Vertrag am Tablet zeigen** (voreingestellt aus; aus heißt: ein Kind mit Vertrag
    erscheint erst ab seinem Eintrittstag).

  Die beiden Schalter gelten für alle ohne Leitungsrechte; Leitung und Träger sehen immer alle Kinder.
- Dokumente öffnen sich am Tablet in einer Anzeige **innerhalb der App** (PDFs Seite für Seite, Fotos als Bild).
  Es gibt am Tablet kein Herunterladen, damit keine Datei auf dem Gerät liegen bleibt. Ein Bildschirmfoto kann
  die App allerdings nicht verhindern.
- **Fotos mit „Foto aufnehmen“:** Manche Kamera-Apps (vor allem auf Android) legen von jedem Foto, das du für
  ein Dokument aufnimmst, zusätzlich eine Kopie in der Galerie des Tablets ab. Prüfe deshalb einmal, ob die
  Kamera-App deines Tablets das tut: Foto für ein Dokument aufnehmen, hochladen, danach in der Galerie
  nachsehen. Liegt dort eine Kopie, lösch sie (und schau auch in den Papierkorb der Galerie, dort bleibt sie
  sonst noch einige Tage).
- Einstellungen und das Verschieben eines Kindes in eine andere Einrichtung gibt es am Tablet nicht – auch nicht
  für Leitung und Träger.

### Dienstplan am Tablet bearbeiten

- Ohne Aufschließen zeigt das Tablet nur den **freigegebenen** Dienstplan (Kachel „Dienstplan“), zum Ansehen.
- Wer mit dem **eigenen Benutzerkonto** den Dienstplan bearbeiten darf (Recht „Dienstplan: bearbeiten“, z. B. die
  Leitung), bekommt nach dem Aufschließen (Kachel „Kinder“, Name und PIN) oben neben „Sperren“ den Knopf
  **„Dienstplan bearbeiten“**. Alle anderen sehen ihn nicht.
- Der Knopf öffnet den Dienstplan dieses Monats **wie im Büro**, für die Einrichtung des Tablets – mit genau den
  Rechten des eigenen Kontos: Freigeben und „Änderungen verwerfen“ nur mit „Dienstplan: freigeben“, Krankheitsgründe
  und „Im Dienst erkrankt“ nur mit dem Recht für Krankheitstage, die Kinder bei „Kind krank“ nur mit den persönlichen
  Daten. Andere Monate erreicht man mit den Pfeilen. Den Knopf „Drucken“ gibt es dort nicht (das Tablet druckt über
  die Startseite den freigegebenen Plan), die Verknüpfungen zu Einstellungen und Zeiterfassung auch nicht.
- Jede Änderung wird mit dem **Namen der Person** gespeichert (Verlauf „wer, wann“, Freigabe „von …“) – nie als
  Tablet.
  Bei Aushilfen, beim Entfernen einer Aushilfe, beim Speichern einer Wochenvorlage, beim Zurücknehmen von „Zur
  Kenntnis genommen“ und beim Löschen einer Markierung „Im Dienst erkrankt“ merkt sich die App – wie im Büro – nicht,
  wer es war.
- **Personen ohne eigenes Konto** (nur PIN) und **Aushilfen aus einer anderen Einrichtung** können am Tablet nie den
  Dienstplan bearbeiten – auch dann nicht, wenn der Träger der Rolle Mitarbeiter das Recht gibt: Der Verlauf braucht
  ein Konto, unter dem die Änderung steht. Ebenso wenig ein Konto, das erst ein neues Passwort vergeben muss (wie bei
  der Anmeldung), oder ein Konto, das zu einer anderen Einrichtung gehört.
- Das Bearbeiten gehört zum Aufschließen: Es **endet sofort**, wenn jemand „Sperren“ antippt, die Sperrzeit ohne
  Bedienung abläuft, eine andere Person aufschließt, man den Dienstplan verlässt (Startseite; auch mit „Start“ oder mit
  „← Zurück“, wenn die vorige Seite kein Monat des Dienstplans ist), dem Konto das Recht
  genommen wird oder die Person eine **neue PIN** bekommt – dann sperrt sich das Tablet und zeigt wieder die
  Startseite. Der Server prüft das bei **jeder** Änderung neu (Aufschließen noch gültig, Person noch auf der
  Tablet-Liste, Recht noch da, richtige Einrichtung).
- **Ohne Netz gesperrt:** Erreicht „Sperren“ den Server nicht, steht auf der Startseite „Sperren…“, und das Tablet
  schickt die Sperre immer wieder, bis der Server sie bestätigt. Die Kachel „Dienstplan“ zeigt auch in dieser Zeit
  (und auch nach dem Neuladen) nur den freigegebenen Plan – den Entwurf und die Bearbeitung gibt es nur über den Knopf
  „Dienstplan bearbeiten“. Die Kachel schickt die Sperre bei jedem Aufruf erneut, die Startseite immer dann, wenn der
  Server noch ein Bearbeiten meldet.
  - Eine noch nicht bestätigte Sperre **gilt sofort**: Bis der Server sie bestätigt, zeigt jede Seite das Tablet als
    gesperrt, die Startseite zeigt weder „Sperren (‹Name›)“ noch „Weiter als ‹Name›“, und die Kinderseiten öffnen sich
    nicht. Das Tablet merkt sich die Sperre auch über ein Neuladen oder einen Neustart der App hinweg und schickt sie
    dann als Erstes erneut.
  - Lädt die Startseite ohne Netz neu, weiß das Tablet nicht, ob noch jemand aufgeschlossen hat. Es zeigt sich dann
    gesperrt und schickt eine Sperre, sobald der Server wieder erreichbar ist (ohne „Sperren…“-Hinweis).
  - Was dann noch bleibt: Werden die Daten der App im Browser gelöscht, bevor der Server die Sperre bestätigt hat,
    bleibt das Aufschließen (und ein Bearbeiten des Dienstplans) auf dem Server offen, bis die Sperrzeit abläuft. Wer in
    dieser Zeit die Adresse des Bearbeitens von Hand aufruft, kann weiter bearbeiten (Ändern geht dann auch ohne diese
    Adresse), und jede Bedienung verlängert die Sperrzeit – längstens aber bis 60 Minuten nach dem Start (siehe unten).
- Die Zeitfenster **„Keine automatische Sperre“** gelten beim Bearbeiten des Dienstplans **nicht**, und die Sperrzeit
  ist dabei **höchstens 5 Minuten** (auch wenn für das Tablet mehr eingestellt ist), damit ein liegen gelassenes Tablet
  nicht lange mit den Rechten der Leitung offen bleibt.
- **Spätestens 60 Minuten** nach „Dienstplan bearbeiten“ endet das Bearbeiten, auch wenn ständig weitergearbeitet wird:
  Das Tablet sperrt sich mit einem kurzen Hinweis. Zum Weiterarbeiten mit der PIN neu aufschließen und wieder
  „Dienstplan bearbeiten“ antippen. Was schon gespeichert ist, bleibt (jede Änderung wird sofort gespeichert).
- Jede Änderung im Dienstplan wird sofort gespeichert. Was beim Sperren nur in einem offenen Fenster eingetippt, aber
  noch nicht übernommen war, geht verloren.
- „Im Dienst erkrankt“ bietet der Dienstplan nur an, wer die Krankheitstage sehen darf (im Büro wie am Tablet).

### Aufbau der Seite *Kinder*

Oben stehen große Knöpfe, die **Bereiche** (auf dem Handy zwei nebeneinander); darunter die kleinen Reiter des gewählten
Bereichs – hat ein Bereich nur einen Reiter (Heute, Wochenübersicht), fehlt die Reiterzeile:

| Bereich | Reiter | Wer |
|---|---|---|
| **Heute** | Anwesenheit – oben im Bereich der Kasten „Erinnerungen“ | alle |
| **Wochenübersicht** | Wochenübersicht (eigener Bereich seit Dezember 2026; alte Links „?tab=week“ und ein gemerkter Reiter „Wochenübersicht“ öffnen ihn) | alle, wie bisher |
| **Kinder** | Liste, Übersicht, **Bezugserzieher** (nur mit eigenem Konto, nicht am Tablet), Geburtstage, Kinderakte-Dokumente, Offen, **Unfälle** (nur wer Unfälle verwalten darf, nicht am Tablet) – für Mitarbeiter am Tablet dahinter „Vormerkungen & Verträge“, wenn ein Schalter es erlaubt | alle |
| **Planung** | Vormerkungen & Verträge, Belegung, Personalschlüssel, Archiv | nur Leitung und Träger, im Büro und am Tablet |

- Die Reiter haben ihre bisherigen Regeln: „Personalschlüssel“ gibt es nicht am Tablet. Mitarbeiter sehen den
  Bereich „Planung“ nie. **„Vormerkungen & Verträge“** sehen sie am Tablet als letzten Reiter unter **„Kinder“** (nach
  „Offen“) – aber nur, wenn unter *Einstellungen → Einrichtung → Tablet* „Vormerkungen am Tablet zeigen“ oder „Künftige Kinder mit
  Vertrag am Tablet zeigen“ an ist; sind beide aus, gibt es den Reiter für sie nicht. Leitung und Träger finden ihn
  immer unter „Planung“.
- Die Seite öffnet mit **Heute → Anwesenheit**. Das Gerät merkt sich den zuletzt benutzten Reiter (auch je Bereich)
  und öffnet beim nächsten Mal wieder dort – wenn die Person ihn sehen darf, sonst wieder mit „Anwesenheit“.
- **„Kind anlegen“** steht oben rechts neben der Überschrift (für alle, die Kinder anlegen dürfen). Das Kind wird in
  der **gewählten Einrichtung** angelegt; die Anlegeseite zeigt sie oben an: **„Wird angelegt in: ‹Einrichtung›“**
  (im Büro für alle Konten – wichtig für den Träger, der zwischen Einrichtungen wechselt; am Tablet nicht, es gehört zu
  einer Einrichtung).
- Mit der Tastatur wechselst du mit den Pfeiltasten zwischen den Bereichen bzw. Reitern.
- Die **Liste** und die **Übersicht** stehen nach Gruppen und darin nach Alter: das älteste Kind zuerst, bei gleichem
  Geburtstag nach Nachname.
- Der Reiter **Geburtstage** zeigt den nächsten Geburtstag jedes Kindes, also das ganze Jahr: der nächste zuerst, nach
  Monaten.
- Daten in der Kinderakte tippst du als **TT.MM.JJJJ** (z. B. „03052021“ – die Punkte kommen von selbst); der
  Kalender-Knopf im Feld öffnet weiterhin den Kalender. Ein ungültiges Datum wird rot markiert und nicht gespeichert.

### Bezugserzieher (Übersicht)

Unter *Kinder → Kinder → Bezugserzieher* steht, wer welche Kinder als Bezugserzieher hat – nur zum Lesen; geändert wird
der Bezugserzieher wie bisher in der Kinderakte (Stammdaten). Ein Klick auf ein Kind öffnet seine Akte.

- **Ein Kasten je Bezugserzieher** – nur Mitarbeitende mit mindestens einem Kind, in der Reihenfolge der
  Mitarbeiterliste. Oben z. B. „Anna Muster (Mäuse) – 5 Kinder, 2 kommen dazu“ (in Klammern die Stammgruppe der Person).
  Darunter **„Aktuell“**: die Kinder, die schon da sind (eingetreten, nicht abgemeldet) mit Alter und Gruppe, das
  älteste zuerst; und **„Kommen dazu“**: Kinder mit Vertrag, die noch nicht da sind, und Vormerkungen (markiert mit
  „Vormerkung“) mit dem Beginn (Eintrittsdatum, sonst geplanter Eintritt), nach Datum – ohne Datum („noch offen“) am Ende.
- Unten zwei gelbe Hinweise (nur wenn es solche Kinder gibt): **„Ohne Bezugserzieher“** (aktuelle und künftige Kinder,
  bei denen niemand eingetragen ist) und **„Bezugserzieher nicht mehr da“** (die eingetragene Person ist ausgeschieden
  oder arbeitet in einer anderen Einrichtung – dieselbe Regel wie in der Akte, die dann keinen Bezugserzieher zeigt).
- **Filter** oben: „Alle Gruppen“ oder eine Gruppe – es zählt die Gruppe des Kindes, bei künftigen Kindern die
  zugesagte bzw. gewünschte Gruppe aus der Akte. Ein künftiges Kind ohne Gruppe steht nur unter „Alle Gruppen“.
- **„Drucken“** öffnet einen kompakten Ausdruck (A4 hochformat, mit dem gewählten Filter): je Bezugserzieher ein Block,
  der nicht über zwei Seiten geteilt wird; unten auf jeder Seite „Vertraulich – nicht aushängen“ mit Datum und die
  Seitenzahl. Dort „Jetzt drucken“ oder „PDF herunterladen“ wie bei den anderen Ausdrucken.
- **Wer sieht den Reiter?** Wer die Liste der Kinder mit dem eigenen Konto sieht (Träger, Leitung, Gruppenleitung) –
  mit denselben Einschränkungen wie die Liste: eine Gruppenleitung sieht nur die Kinder ihrer Gruppen (und der Gruppen,
  die sie lesen darf). Künftige Kinder und Vormerkungen nur, soweit die Person sie auch unter „Vormerkungen & Verträge“
  sieht (ohne das Recht „Vormerkungen und künftige Verträge immer sehen“ gelten die Tablet-Schalter). Nie am Tablet, nie für Mitarbeiter-Konten
  oder Personen mit „Nur Kinderzahlen“. Gefiltert wird auf dem Server.

### Sprungleiste in der Kinderakte

Unter dem Namen des Kindes (und dem Kasten „Wichtig“) steht eine **Leiste mit den Abschnitten der Akte**: Stammdaten,
Bezugspersonen, Gesundheit, Notizen, Einwilligungen, Dokumente, Entwicklung, Elterngespräche, Beobachtungen, Unfälle und
Abmeldung – jeweils nur die Abschnitte, die die Person sieht. Ein Tipp springt zum Abschnitt; der Abschnitt, in dem man
gerade ist, ist blau hervorgehoben. Die Leiste bleibt beim Scrollen oben stehen (direkt unter der Kopfzeile; auf dem Handy
rückt sie nach oben, wenn die Kopfzeile beim Herunterscrollen verschwindet). Passen nicht alle Abschnitte in eine Zeile
(Tablet, Handy), wischt man die Leiste zur Seite. Die Adresse der Seite ändert sich dabei nicht, ein angefangener
Beobachtungsbogen bleibt also offen.

### Bezugspersonen und Anruf-Reihenfolge

- In der Akte stehen die Bezugspersonen in der Reihenfolge, die du mit den Pfeilen **nach oben / nach unten**
  festlegst. Die Pfeile erscheinen erst nach **Reihenfolge ändern** (oben im Abschnitt, ab zwei Bezugspersonen);
  **Fertig** blendet sie wieder aus. Auf dem Handy steht bei jeder Bezugsperson nur „Bearbeiten“ und ein Knopf „⋯“ mit
  „Löschen“.
- **„Anrufen als Nr.“** (1 = zuerst anrufen, bis 99) steht neben **jeder Telefonnummer** – mobil, privat und Arbeit
  haben je ein eigenes Feld. So legst du fest, welche Nummer ihr im Notfall nacheinander anruft, zum Beispiel: 1. Mama –
  mobil, 2. Papa – mobil, 3. Mama – Arbeit, 4. Oma – privat. Es zählt nur die eingetragene Nummer; auch die Oma darf vor
  der Arbeitsnummer von Papa stehen.
- Unter den Feldern steht die nächste freie Nummer (die höchste vergebene + 1). Ist eine Nummer **doppelt** vergeben, erscheint ein gelber Hinweis
  („Nr. 2 ist schon vergeben: Papa – mobil.“); speichern geht trotzdem, dann zählt die Reihenfolge der Akte. Ohne
  Telefonnummer oder mit Kontaktverbot ist das Feld gesperrt.
- **Telefonnummern ohne Eintrag:** Die der Eltern (alle mit „sorgeberechtigt“) kommen am Ende der Liste, Eltern ganz ohne
  Telefonnummer zuletzt. Die der anderen stehen nur in der Übersicht „Telefonnummern“.
- **Hinweis, wenn jemand vor den Eltern drankommt:** Hat zum Beispiel nur die Oma eine Nummer, wird sie **vor** Mama und
  Papa angerufen. Darauf weist die App gelb hin („Oma wird vor Mama und Papa angerufen, weil dort „Anrufen als Nr.“
  fehlt.“) – beim Eintragen, im Kasten „Wichtig“ und im Abschnitt Bezugspersonen. Trag dann auch bei den Eltern Nummern ein.
  Hat ein Elternteil schon bei einer Telefonnummer einen Eintrag und bei einer anderen nicht, steht der Hinweis nur beim Eintragen.
- Verschiebst du eine Telefonnummer in ein anderes Feld derselben Person (z. B. von mobil nach privat), geht ihr „Anrufen
  als Nr.“ mit, wenn es dieselbe Nummer ist. Schreibst du sie anders oder überschreibst du ein Feld, bleibt der Eintrag beim
  Feld; ist das Feld danach leer, sagt das Fenster, welche Nr. entfällt. Stünde jemand nach dem Speichern nicht mehr in der Anruf-Reihenfolge, sagt das Fenster es vorher.
- Diese Liste zeigen der Kasten **„Wichtig“** oben in der Akte, die Übersicht **„Anruf-Reihenfolge“** (je Spalte eine
  Nummer; ab der 8. Stelle stehen alle weiteren zusammen in der letzten Spalte) und der **Ausdruck der Kinderakte**. Die
  Stellen sind dort fortlaufend gezählt, auch wenn bei den Einträgen eine Nummer fehlt. Dieselbe Stelle steht in der Akte
  neben der Telefonnummer („als 2. anrufen“); die eingetragene Nummer selbst siehst du beim Bearbeiten.
- Die Übersicht **„Telefonnummern“** hat eine Spalte je Bezugsperson, geordnet nach ihrer ersten Stelle in der Liste; vor
  jeder Nummer steht ihre Stelle. Danach folgen die übrigen und ganz am Ende die Bezugspersonen mit **Kontaktverbot** –
  rot und mit „– Kontaktverbot“ hinter dem Namen. In der Anruf-Reihenfolge stehen sie nie.
- Unter **„Vormerkungen & Verträge“** (und im Ausdruck) steht je Kind die Telefonnummer, die zuerst angerufen wird – ohne
  Anruf-Reihenfolge die der ersten Bezugsperson mit Telefonnummer. Die Nummer einer Person mit Kontaktverbot steht dort nie.
- **Nach dem Update** (Migration 0194) müsst ihr nichts neu eintragen: Wo ein Kind schon eine Reihenfolge hatte, hat die
  App sie auf die einzelnen Nummern verteilt, je Person zuerst mobil, dann privat, dann Arbeit – in derselben Reihenfolge
  wie vorher. Wer eine Nummer hatte, aber weder Telefonnummer noch „sorgeberechtigt“, steht jetzt nur noch in der Akte und
  in den „Telefonnummern“. **Ladet nach dem Update alle offenen
  Seiten neu (auch am Tablet):** Eine ältere Seite kann eine falsche Reihenfolge zeigen, und dort eingetragene Nummern
  werden nicht gespeichert – meist mit der Meldung „Bitte neu laden“, aber nicht in jedem Fall. Verschiebt man dort eine
  Telefonnummer in ein anderes Feld, kann ihr „Anrufen als Nr.“ verloren gehen.

### Stammdaten: Geschlecht

- In den **Stammdaten** der Akte (beim Anlegen und mit „Bearbeiten“) gibt es **„Geschlecht“** mit **„Mädchen“**,
  **„Junge“** und **„keine Angabe“**. Ändern darf es, wer die übrigen Stammdaten ändern darf; es zählt wie sie zur
  Zeile „zuletzt geändert von … am …“ des Abschnitts.
- Wozu: Die **Betreuungskosten-Bescheinigung** nennt das Kind danach „Ihre Tochter“, „Ihren Sohn“ oder „Ihr Kind“
  (siehe unten). In Listen und Übersichten steht das Geschlecht nicht.
- Nach dem Update steht bei allen Kindern „keine Angabe“; neue Kinder beginnen ebenso. Eine ältere, noch offene Seite,
  die das Feld nicht kennt, lässt das gespeicherte Geschlecht beim Speichern unverändert.
- Das Geschlecht geht beim **Verschieben** in eine andere Einrichtung mit den Stammdaten mit, steht in der
  **Datenauskunft** (Stammdaten der Kinderakte, „Mädchen“/„Junge“) und wird mit der Akte gelöscht; in der
  Datensicherung ist es wie alle Daten der Akte enthalten.

### Stammdaten: freiwillige Angaben

- Alle diese Angaben sind **freiwillig**: leer bzw. „keine Angabe“ ist in Ordnung, nichts erinnert daran, und nichts wird
  als fehlend gezeigt. Es sind freie Texte; bei Staatsangehörigkeit, Familiensprache und Konfession schlägt die App beim
  Tippen übliche vor.
- **Familiensprache**, **zweite Familiensprache** und **Stadtteil** sieht, wer die Stammdaten sieht, auch am Tablet.
- Im hellgelben Kasten **„Weitere freiwillige Angaben“** (mit dem Schloss „Nur Leitung und Träger“, siehe Abschnitt 28) stehen **Geburtsort, Herkunftsland, Staatsangehörigkeit** (dazu eine
  **zweite**), **Konfession, „Wohnhaft“** (z. B. bei wem das Kind wohnt), **„Angemeldet am“** und **„Kommentar zum
  Betreuungswunsch“**. Dieselbe Regel gilt für den Abschnitt **„Familie“** und die weiteren Angaben zu den
  Bezugspersonen (beides unten): Sehen und ändern kann sie nur, wer im Büro das Recht **„Kinder: verwalten“**
  (`children.manage`) hat – das sind **Leitung und Träger** –, **nie das Tablet**, auch nicht, wenn die Leitung es
  aufgeschlossen hat. Gibt der Träger dieses Recht einer anderen Rolle oder Person, sieht sie diese Angaben mit. Ohne das
  Recht schickt der Server sie gar nicht erst mit (Akte und Ausdruck); speichert so jemand, bleiben sie unverändert, und
  ein mitgeschickter Wert wird abgelehnt (403).
- **„Angemeldet am“** ist nur eine Angabe für die Akte. Mit „Vorgemerkt seit“ einer Vormerkung und deren Fristen hat es
  nichts zu tun.
- In Listen, Übersichten und Kennzahlen stehen die Angaben nicht. Sie gehen beim **Verschieben** mit den Stammdaten mit,
  stehen in **Datenauskunft und Datenexport** und werden mit der Akte gelöscht. Nach dem Update (Migrationen 0186 und 0188)
  sind sie bei allen Kindern leer.

### Familie

- Der Abschnitt **„Familie“** (nur Leitung und Träger im Büro, siehe oben) enthält **„Eltern sind“** (verheiratet,
  zusammenlebend, getrennt lebend, geschieden, alleinerziehend, verwitwet; stand bis zum Update in den Stammdaten),
  **„Anzahl Geschwister“** und **„davon in der Kita“** (0 bis 30), **„Mindestens ein Elternteil mit ausländischem
  Herkunftsland“** (ja, nein, keine Angabe) und einen **Kommentar**.
- Es sind **nur Angaben**: Sie ändern weder „sorgeberechtigt“ noch „darf abholen“ noch die Anrede in Briefen, und die
  Geschwisterzahl ändert keinen Beitrag.
- Beim **Verschieben** geht „Familie“ mit den Stammdaten mit. Im **Zugriffsprotokoll** steht jede Änderung als „Familie“,
  ohne Werte.

### Bankdaten

- Der Abschnitt **„Bankdaten“** enthält **Zahlweg** (freier Text, vorgeschlagen werden Lastschrift, Überweisung,
  Dauerauftrag, Bar), **Kontoinhaber, IBAN, BIC, Bank, Debitorennummer, Mandatsreferenz** und **„Mandat gültig ab“**, alles
  freiwillig. **Die App bucht nichts ab** und erzeugt keine Lastschrift-Datei; es ist eine Ablage.
- Er hat einen **eigenen Schalter** unter „Rechte und Rollen“: **„Kinder: Bankdaten ansehen und ändern (nie am Tablet)“**
  (`children.bank`). Der Träger hat ihn immer, die **Leitung** in der Grundeinstellung (auch nach dem Update); der Träger
  kann ihn wegnehmen oder anderen geben. Zum Ändern braucht es außerdem „eintragen und Akten ändern“. **Am Tablet** gibt es
  den Abschnitt nie, egal wer es aufgeschlossen hat.
- **Schutz wie bei „Lohn und Steuer“** der Mitarbeitenden: Die Angaben liegen in einer eigenen Tabelle und kommen mit der
  Akte nicht mit. Geladen werden sie erst mit „Bankdaten öffnen“, die **IBAN** dann nur verdeckt („DE•• … 3000“); erst
  „anzeigen“ oder „Bearbeiten“ holt sie ganz. Im **Zugriffsprotokoll** steht das Öffnen („Bankdaten eines Kindes
  geöffnet“), **jedes** Anzeigen der IBAN und **jede** Änderung – ohne Werte. Alte Werte verschwinden nach dem Speichern
  auch aus der Zwischendatei der Datenbank. Die Prüfziffer der IBAN wird geprüft.
- Die Bankdaten stehen **nicht** im Ausdruck der Kinderakte, in Listen oder Übersichten. Beim **Verschieben** sind sie ein
  eigenes Häkchen; in der **Datenauskunft** stehen sie als eigener Teil,
  markiert mit „enthält Daten anderer Personen – vor Herausgabe prüfen“ (das Konto gehört einem Elternteil); gelöscht werden sie mit der Akte.

### Gesundheit: Gesundheitshinweise, Kinderarzt, Krankenkasse und Medikamente

- **„Gesundheitshinweise“** ist ein freier Text (bis 2000 Zeichen) für alles, was keine Allergie und kein Medikament ist,
  z. B. Brille oder Fieberkrampf. Er steht überall dort, wo auch die Allergien stehen: im Kasten „Wichtig“, in der
  Anwesenheit (Hinweis in der Zeile, Text in der Infospalte und auf dem Ausdruck), als Herz-Zeichen in der Liste der
  Kinder und auf dem Ausdruck der Akte – auch am Tablet. In der Übersicht lässt er sich als Spalte wählen.

- Im Abschnitt **„Gesundheit“** der Akte stehen neben den Allergien **„Kinderarzt / Praxis“** (bis 200 Zeichen),
  **„Telefon Kinderarzt“** (bis 50 Zeichen), **„Krankenkasse“** (bis 200 Zeichen) und **„Medikamente“** (mehrzeilig, bis 2000 Zeichen, z. B. Name, Dosis,
  wann – nur mit schriftlicher Erlaubnis der Eltern). Eingetragen und geändert wird mit „Bearbeiten“ im Abschnitt,
  mit denselben Rechten wie die Allergien; die Telefonnummer lässt sich am Handy und Tablet antippen.
- Sind **Medikamente** eingetragen, stehen sie wie die Allergien im Kasten **„Wichtig“** oben in der Akte, in der
  **Anwesenheit** (kleiner Hinweis „Medikamente“ in der Zeile, der Text in der Infospalte, auch auf dem Ausdruck der
  Anwesenheit) und als Tabletten-Zeichen in der **Liste** der Kinder.
- Der **Kinderarzt** mit Telefon und die **Krankenkasse** stehen im Kasten „Wichtig“ unter der Anruf-Reihenfolge.
- Die Medikamente sieht, wer die Akte oder die Anwesenheit sieht, Kinderarzt und Krankenkasse, wer die Akte sieht (in der
  Anwesenheit stehen sie nicht) – genau wie die Allergien. Beim Löschen einer Akte gehen die Angaben mit der Akte; in der
  Datensicherung sind sie wie alle Daten der Akte enthalten.
- Nach dem Update sind die Felder bei allen Kindern leer (Krankenkasse: Migration 0187, Gesundheitshinweise: 0188).

### Bezugspersonen: E-Mail und weitere Angaben

- Jede Bezugsperson hat neben den drei Telefonnummern ein Feld **„E-Mail“** (freiwillig, bis 200 Zeichen, wird geprüft).
  Sehen und ändern darf es, wer die Telefonnummern sieht bzw. ändert; im Büro ist die Adresse ein Link zum Mailprogramm, am
  Tablet nur Text.
- Sie steht auch im Ausdruck der Kinderakte und im Reiter „Telefonnummern“ der Übersicht, nicht aber im Kasten „Wichtig“
  und in der Anruf-Reihenfolge. Beim Übernehmen eines Infogesprächs als Vormerkung kommt die E-Mail der Familie in das Feld.
- Adressen, die vor dem Update (Migration 0187) in die Notiz einer Bezugsperson übernommen wurden, bleiben dort stehen.
- **Anrede, Titel, Anschrift, Geburtsdatum, Konfession, Staatsangehörigkeit und Beruf** einer Bezugsperson sind
  freiwillig und stehen nur für **Leitung und Träger** im Büro da (Regel wie bei „Weitere freiwillige Angaben“ oben), auch
  im Ausdruck. Eine leere Anschrift heißt „nicht erfasst“; die App nimmt dann nicht die des Kindes an. Der Name bleibt ein
  Feld (Vor- und Nachname).

### Kinderakte drucken

- Oben in der Kinderakte, rechts neben dem Namen, steht **„Drucken“** – nur im Büro, nie am Tablet (die ganze
  Kinderakte druckt das Tablet nicht; einzelne Bögen schon, siehe Abschnitt 27 „Beobachtungsbögen“). Es öffnet ein Fenster mit Häkchen für die Abschnitte, anfangs alle angehakt:
  **Stammdaten** (Geburtsdatum mit Alter, Familiensprache, Gruppe, Eintritt, Betreuungsform mit Zeiten und Tagen,
  Bezugserzieher, Adresse, Stadtteil – bei Leitung und Träger auch die „Weiteren freiwilligen Angaben“), **Bezugspersonen und Abholberechtigte** (mit Telefonnummern, E-Mail, „sorgeberechtigt“, „darf abholen“, Hinweis, bei Leitung und Träger auch Anschrift, Beruf usw.;
  oben die Anruf-Reihenfolge als Liste wie im Kasten „Wichtig“, darunter alle Personen, mit ihrer Stelle („1.“, „2.“ …) an den Telefonnummern),
  **Gesundheit** (Allergien und Unverträglichkeiten, Masernnachweis mit Datum, Belehrung Infektionsschutz,
  Gesundheitshinweise, Medikamente, Kinderarzt / Praxis mit Telefon, Krankenkasse),
  **Familie** (dieses Häkchen gibt es nur für Leitung und Träger),
  **Einwilligungen** (jede Frage der Akte mit „ja“, „nein“ oder „keine Angabe“, nach Bereichen, jede Antwort mit „seit
  TT.MM.JJJJ (Name)“ oder „vor Einführung des Verlaufs erfasst“; darunter, wann die Antworten zuletzt geändert wurden;
  den ganzen Verlauf druckt die App nicht – er steht in der Akte und in der Datenauskunft), **Wichtige Hinweise
  (Bemerkung)** (die „Bemerkung“ der Stammdaten, wörtlich – auch interne Bemerkungen; ggf. abwählen) und **Schule**
  (Einschulung – von Hand eingetragen oder errechnet –, künftige Schule, Grundschule-Notiz und Schulbezirk – von Hand oder laut Straßenliste).
- **„Druckansicht öffnen“** öffnet den Ausdruck in einem neuen Fenster: A4 hochformat, kompakt, ein Abschnitt wird nicht
  über zwei Seiten geteilt. Dort **„Jetzt drucken“** oder **„PDF herunterladen“** wie bei den anderen Ausdrucken.
- Ein **Kontaktverbot** steht immer ganz oben in Rot – auch wenn „Bezugspersonen“ nicht angehakt ist –, mit Name und
  Hinweis, aber **ohne Telefonnummern**. Personen mit Kontaktverbot stehen nicht in der Liste der Bezugspersonen.
- Unten auf jeder Seite stehen **Name und Geburtsdatum des Kindes** und **„Vertraulich – nicht aushängen“** mit Datum,
  Uhrzeit und wer gedruckt hat – so lässt sich auch ein loses Blatt dem Kind zuordnen. Das heruntergeladene PDF heißt
  „Kinderakte-<Nummer>.pdf“ (ohne den Namen des Kindes).
- Nie auf dem Ausdruck: Dokumente (auch keine vertraulichen), Elterngespräche, Notizen, Entwicklung, Beobachtungsbögen
  und Unfälle – die werden wie bisher einzeln gedruckt.
- Drucken darf, wer die Akte mit dem eigenen Konto im Büro sieht (Träger, Leitung, Gruppenleitung in ihren Gruppen –
  so wie die Akte selbst, abgemeldete Kinder also nur Leitung und Träger). Mitarbeiter-Konten und Personen mit „Nur
  Kinderzahlen“ nie. Von der künftigen Schule stehen Adresse und Telefon nur dabei, wenn die Person diesen Kontakt unter
  *Kontakte* sieht (einen Kontakt ohne „Leitung“ also nur der Träger); sonst nur der Name wie in der Akte.

### Betreuungskosten-Bescheinigung

Ein Brief an die Eltern, was sie in einem Jahr an Elternbeitrag (und Verpflegung) bezahlt haben. Nur Text, für das
Briefpapier der Einrichtung. Freigegeben 2026-12-28.

- **Preise** (Einstellungen → Einrichtung → Karte der Einrichtung → **„Betreuungsformen und Kosten“**, siehe Abschnitt
  „Betreuungsformen und Kosten“ bei den Einstellungen): je Betreuungsform beliebig viele Preise mit **gilt ab**, **Elternbeitrag/Monat**, **Verpflegung/Monat** (in
  Cent gespeichert, 0 bis 99.999,99 €) und **Verpflegung im Beitrag enthalten** (ja/nein). Ein Preis pro Tag und
  Betreuungsform. Wird eine Betreuungsform gelöscht, gehen ihre Preise mit (löschen lässt sie sich ohnehin nur, wenn
  kein Kind sie hat). Die „Platzart“ ist die Betreuungsform des Kindes.
- **Eintritts- und Austrittsmonat** (derselbe Teil der Karte, je Einrichtung, Vorgabe „voller Monat“): **voller Monat** (jeder
  Monat mit einem Betreuungstag zählt voll), **ab dem 15. halber Monat** (Eintritt bis zum 15. voll, danach halb;
  Austritt bis zum 15. halb, danach voll; beides im selben Monat: der kleinere Anteil) oder **tagesgenau** (Kalendertage
  der Betreuung ÷ Kalendertage des Monats, im Schaltjahr hat der Februar 29). Ein Monat zählt mit dem Preis, der am 1.
  gilt (gibt es dann noch keinen, mit dem am ersten Betreuungstag des Monats); bei „tagesgenau“ jeder Tag mit seinem
  Preis (Tage vor dem ersten Preis zählen 0 €, der Monat wird als „kein Preis“ markiert). Gerundet wird je Monat auf ganze
  Cent. Die Verpflegung bekommt denselben Anteil.
- **Wechsel in eine andere Einrichtung** (Kinderakte → „In andere Einrichtung verschieben“: die alte Akte endet am Tag
  vor dem Wechsel, die neue beginnt am Wechseltag) ist für die Eltern kein Ein- oder Austritt: Der Monat des Wechsels
  zählt in beiden Einrichtungen **zusammen genau einmal**. „voller Monat“: Er gehört der Einrichtung, in der das Kind am
  1. war (die alte zählt ihn voll, die neue beginnt mit dem nächsten Monat; ein Wechsel am 1. gehört ganz der neuen).
  „ab dem 15.“: Die alte zählt ihren Austritt wie immer (letzter Tag bis zum 15. = halb, später = voll), die neue den
  Rest (Wechseltag bis zum 16. = halb, später = nichts). „tagesgenau“: jede ihre Tage. Erkannt wird der Wechsel an
  `child_moves`; die neue Akte rechnet so, wenn der Zeitraum am Wechseltag beginnt (ein von Hand anderer Beginn ist
  ein normaler Eintritt). Das Fenster zeigt in beiden Einrichtungen einen Hinweis mit Datum und der anderen Einrichtung.
  Geteilt wird nur, wenn der Wechsel einen laufenden Aufenthalt beendet hat (die alte Akte endet am Tag vor dem
  Wechsel); war das Kind dort schon vorher abgemeldet, zählt die neue Akte einen normalen Eintritt (der Hinweis im Fenster
  sagt das dann). Allgemein zählt die
  neue Akte, was ihre Austrittsregel für den ganzen Aufenthalt im Monat erlaubt, abzüglich des Anteils, den die alte
  Akte nach der Regel **ihrer** Einrichtung zählt (jede Einrichtung wählt ihre Regel; gelesen wird die aktuelle der
  alten Einrichtung aus `child_moves.from_facility_id`) – so ergeben beide für jede Kombination der drei Regeln zusammen
  einen Monat (Betrag: Preis für den erlaubten Anteil minus Preis für den alten, je gerundet); geht das Kind im selben
  Monat, zählen beide zusammen nie mehr, als die Austrittsregel erlaubt. Bei „tagesgenau“ ist der Teil der neuen
  Akte der Monatsbetrag der Tage bis zu ihrem Ende abzüglich des (gerundeten) Teils der alten, beide ergeben den Betrag
  auf den Cent.
- **Briefe** (Einstellungen → Einrichtung → **Briefe**, Leitung und Träger): Name der Einrichtung, Adresse (mehrzeilig),
  Telefon, E-Mail, Internetseite, Bank, IBAN, BIC, freie Zeile, Ort (für „Ort, den …“) und Unterzeichner. Für **Kopf**
  (oben rechts, im oberen Rand), **Absenderzeile** (klein über der Anschrift) und **Fußzeile** (unten im unteren Rand,
  zentriert, 8 pt, eine Zeile oder zwei, wenn sie lang ist, Teile mit „ · “ getrennt) wird jeweils angekreuzt, welche
  Angaben in welcher Reihenfolge (▲/▼) erscheinen; nichts angekreuzt = nichts gedruckt. **Ränder** in mm (5–120; Vorgabe
  oben 50, unten 40, links 25, rechts 20) legen den Textbereich fest. Solange nichts gespeichert ist, kommen die Angaben
  aus dem Kontakt der Einrichtung (Absenderzeile: Name und Adresse, Kopf und Fuß leer). Keine Bilder. Sie gelten
  für die Betreuungskosten-Bescheinigung und für „Führungszeugnis anfordern“ (siehe *Pflichtdokumente*).
- **Standardtext je Einrichtung** (dieselbe Seite, „Text der Betreuungskosten-Bescheinigung“ → **„Text ansehen und
  ändern“**; gleiche Rechte wie die übrigen Angaben unter „Briefe“: `settings.facility`, der Träger mit „Einstellungen
  für“; freigegeben 2026-12-29): alle Texte des Briefs als Liste – Anschrift, Betreff, Geburtsdatum, Anrede, jeder Satz, der
  Block mit Jahr, Zeitraum und Betrag, Ort und Datum, Gruß, Unterzeichner. Texte ändern, **Absatz hinzufügen**,
  **Absatz entfernen** (wieder einfügbar), mit ▲/▼ verschieben. **Platzhalter** in eckigen Klammern setzt man über Knöpfe
  ein: Vorname, Nachname, Name und Adresse des Kindes, Geburtsdatum, Tochter/Sohn, Ihre Tochter/Ihren Sohn, Ihrer
  Tochter/Ihres Sohnes, Jahr, Zeitraum von/bis, Elternbeitrag gesamt/pro Monat, Verpflegung pro Monat, Verpflegung
  zusätzlich gesamt und pro Monat in Klammern, für die Monate, Gesamtsumme, Ort, Briefdatum, Unterzeichner
  (`LETTER_PLACEHOLDERS` in `shared/domain/letterTexts.ts`). Ein leerer Wert lässt keine Lücke („[Ort], den …“ ohne Ort:
  „Den …“); Werte werden genau einmal eingesetzt (ein Name mit „[Jahr]“ bleibt, wie er ist). „Verpflegung enthalten“,
  „Verpflegung zusätzlich“ und „Gesamtsumme“ werden weiter nur gedruckt, wenn sie zutreffen (steht am Text). Ein
  unbekannter Platzhalter oder eine einzelne Klammer wird beim Speichern abgelehnt (400 `letter_placeholder_unknown` bzw.
  `letter_placeholder_bracket`, die Meldung nennt Text und Platzhalter). Daneben die Vorschau mit einem Beispielkind
  (Verpflegung enthalten / zusätzlich / keine). **„Ursprünglichen Text wiederherstellen“** (mit Rückfrage, dann
  speichern) holt den Text der App zurück. Gespeichert in `letter_settings.care_fee_texts`; leer = der ursprüngliche Text,
  Wort für Wort wie vor dieser Änderung.
- **Text für „Führungszeugnis anfordern“** (dieselbe Seite, darunter; gleiche Rechte und Bedienung): eigener Standardtext
  mit einem Satz je Anlass, Vorschau mit einer Beispielperson und eigenen Platzhaltern: Name, Geburtsdatum,
  Geburtsdatum in Klammern, Adresse, Adresse in einer Zeile, Tätigkeit, als Tätigkeit, Einrichtung, Anlass, Ort, Briefdatum,
  Unterzeichner (`CERTIFICATE_PLACEHOLDERS` in `shared/domain/certificateLetter.ts`). Gespeichert in
  `letter_settings.certificate_texts` (Migration `0195_certificate_letter_texts`); leer = der ursprüngliche Text.
- **Erstellen**: Kinderakte → **„Betreuungskosten-Bescheinigung“** (children.manage, d. h. Leitung und Träger; nur im
  Büro, das Tablet nie; abgemeldete Kinder ebenfalls). Jahr (vorgewählt: letztes Jahr). Der Server rechnet: Zeitraum ab
  dem Eintritt bzw. dem Tag, an dem die Akte in diese Einrichtung verschoben wurde (Monate in einer anderen Einrichtung
  zählen nicht), bis zum Austritt, im Jahr; Betreuungsform = die **aktuelle** des Kindes (die App kennt keinen Verlauf
  der Betreuungsform – bei einem Wechsel im Jahr die Beträge von Hand anpassen; das Fenster sagt das immer und
  deutlich, wenn `care_type_review_since` oder ein angewendeter Gruppenwechsel ohne „Betreuungsform übernehmen“ in
  das Jahr fällt). Anschrift „An Familie ‹Nachname›“ mit der Adresse aus den Stammdaten (die Bezugspersonen haben keine
  Adresse). Der monatliche Beitrag im Brief ist der volle Preis, mit dem der letzte Monat berechnet wurde (bei „voller
  Monat“/„ab dem 15.“ der am 1. gültige). Verpflegung **je Monat nach dessen Preis**: Monate mit „enthalten“ zählen
  nichts zusätzlich, Monate ohne zählen ihre Verpflegung als „zusätzlich bezahlt“. Der Brief: „Im Beitrag sind …
  €/mtl. Verpflegung enthalten.“ (wenn der letzte Preis sie enthält und einen Verpflegungsbetrag hat); bei zusätzlich
  bezahlter Verpflegung „Zusätzlich wurden für die Verpflegung ‹Summe› (‹Betrag› €/mtl.) bezahlt.“ und „Gesamt: … €“.
  Der Monatsbetrag steht nur, wenn er in allen diesen Monaten gleich war; wechselte „enthalten“ im Jahr, nennt der Satz
  die Monate („… für Januar bis August bezahlt.“) und das Fenster zeigt einen Hinweis. „Tochter“, „Sohn“ oder „Kind“
  ist nach dem **Geschlecht** in den Stammdaten vorgewählt (Mädchen → Tochter, Junge → Sohn, keine Angabe → Kind) und im
  Fenster änderbar; auch „Neu berechnen“ nimmt es wieder aus den Stammdaten. Eine schon gedruckte Bescheinigung behält
  ihr Wort, auch wenn das Geschlecht später geändert wird. Beträge stehen als „6.108,00 €“ (statt „€uro“ wie im Papierbrief).
- Alles ist vor dem Drucken änderbar: die Werte in den Feldern (Zeitraum, Briefdatum, Beträge, Verpflegung enthalten,
  zusätzliche Verpflegung mit Monatsbetrag und Monaten, Ort) und alle Texte im Teil „Der Brief“ (nächster Punkt). Die Monatstabelle (Monat, Anteil, Beitrag,
  Verpflegung „enthalten“/„zusätzlich“) zeigt die Rechnung. Hinweise: keine Betreuungsform, keine Betreuung im Jahr,
  Monate ohne Preis (zählen 0 €), Wechsel der Einrichtung, Verpflegung nicht das ganze Jahr enthalten, Betreuungsform
  geändert.
- **„Der Brief“** im Fenster zeigt den Brief genau so, wie er gedruckt wird (dieselbe Komponente `LetterSheet` wie die
  Druckseite und die PDF-Kopie), daneben jeden Text als Feld: Kopf, Absenderzeile, Anschrift, Betreff, … bis zur
  Fußzeile. Ein Klick auf einen Text im Brief springt in sein Feld. Absätze lassen sich hinzufügen, entfernen und
  verschieben. Das gilt nur für diesen Brief; nur Text, keine Formatierung (HTML wird als Text gedruckt).
  - Ein nicht angefasster Text **folgt den Feldern**. Ein von Hand geänderter bleibt stehen; ändert sich danach **irgendein Feld**
    (Betrag, Zeitraum, Briefdatum, Tochter/Sohn, Ort …), steht dort „Von Hand geändert – bitte Beträge und Daten prüfen“ mit **„Zurück zum Standardtext“** und **„Geprüft“**, und der Text ist im Brief gelb.
  - Ein anderes **Jahr** und **„Neu berechnen“** setzen alles auf die berechneten Werte und den Standardtext zurück,
    bei Änderungen von Hand erst nach einer Rückfrage; ebenso fragt das Schließen des Fensters. „Beträge für diesen
    Zeitraum berechnen“ lässt die Texte stehen.
  - **Eine Seite**: Passt der Text nicht über den unteren Rand oder Kopf/Fußzeile nicht in ihren Rand, steht das rot über dem
    Brief und „Drucken / PDF“ ist gesperrt. Der Server misst beim Erzeugen der PDF-Kopie noch einmal (`data-letter-fit`
    auf der Druckseite) und lehnt mit 400 `care_fee_letter_too_long` ab; dann ist nichts gespeichert und ein früherer
    Brief des Jahres unverändert, auch im Zugriffsprotokoll steht kein Druck. Ohne Chromium misst nur das Fenster. Grenzen: 40 Texte, 1.000
    Zeichen je Text, 6.000 im Brief (`letter_texts_too_long`).
- **„Drucken / PDF“** speichert den Brief so, wie er gedruckt wird (`care_fee_letters`: die Werte, die endgültigen
  Texte in `texts` sowie Kopf, Absender, Fußzeile und Ränder in `layout` – spätere Änderungen der Einstellungen oder des
  Standardtexts ändern ihn nicht; Briefe von vor Migration `0185_letter_texts` haben keine Texte und drucken weiter mit
  dem damaligen festen Wortlaut, `careFeeLetterParts`), öffnet die Druckseite
  `/print/children/care-fees/‹id›` (A4 hochkant, ohne Seitenzahl) und legt sofort eine **PDF-Kopie** in die Dokumente
  der Kinderakte: Titel „Betreuungskosten ‹Jahr›“, Dokumentart **„Betreuungskosten“** (wird angelegt, wenn es sie noch
  nicht gibt: vertraulich, nicht wichtig), Datum = Briefdatum, hochgeladen von der Person. Kann der Server das PDF nicht
  erzeugen, bleibt der erste Brief eines Jahres druckbar, nur die Kopie fehlt (Hinweis im Fenster); ein vorhandener wird
  dann nicht ersetzt (siehe unten). Im Zugriffsprotokoll als „Aus der
  Kinderakte gedruckt“ mit „Betreuungskosten-Bescheinigung ‹Jahr›“ und der Nummer des Briefs – auch jedes spätere
  Öffnen der Druckseite (zusammengefasst mit gleichen Einträgen derselben Person der letzten 10 Minuten, damit Druck und
  neues Fenster ein Eintrag sind; `merge` in `logAccess`). Dass der Server die Seite für die PDF-Kopie selbst öffnet, ist
  kein Druck und wird nicht protokolliert (`server/lib/letterRendering.ts`).
- **Ein Brief je Kind und Jahr**: Gibt es für das Jahr schon einen, fragt das Fenster („Ersetzen und drucken“); der
  alte Brief und seine PDF-Kopie werden dann gelöscht (ohne die Frage antwortet der Server 409
  `care_fee_letter_exists`). Gelöscht wird der alte erst, wenn die PDF-Kopie des neuen abgelegt ist. Scheitert sie, bleiben
  der alte Brief und seine Kopie, der neue wird verworfen (503 `care_fee_letter_pdf_failed`). Nur auf einem Server ganz ohne
  Chromium wird auch ohne PDF ersetzt, sonst ginge es dort nie. Stürzt Chromium ab (z. B. zu wenig Speicher), startet das
  nächste PDF sofort ein neues, und das angefangene wird einmal wiederholt (`server/utils/pdf.ts`, für alle PDFs). Bricht der Server genau dazwischen ab,
  stehen beide in der Liste, das nächste „Ersetzen“ räumt auf. Drucken zwei Personen gleichzeitig, kommt die zweite nach
  der ersten dran und wird gefragt; wird ein Brief gelöscht, während er entsteht, antwortet der Server 409
  `care_fee_letter_replaced`. Derselbe Brief bekommt nie eine zweite Kopie: wird sie neu erzeugt, ersetzt sie die Datei
  des vorhandenen Dokuments (`care_fee_letters.document_id`).
- **Sammeldruck** (freigegeben 2026-12-29): Kinder → Bereich „Kinder“ → **„Bescheinigungen drucken“** (`/children/care-fees`;
  children.manage, nur im Büro, das Tablet nie).
  - Die Liste zeigt für ein Jahr (vorgewählt: letztes Jahr) alle Kinder der Einrichtung, die bis heute in dem Jahr da waren –
    auch abgemeldete und verschobene, keine Vormerkungen – nach Nachname und Vorname, mit Gruppe, Zeitraum, Elternbeitrag
    und Verpflegung. Die Zahlen rechnet derselbe Code wie im Fenster des Kindes (`draftOf`), gelesen in wenigen Abfragen
    für alle zusammen. Gedruckt wird, was angehakt **und** in der Liste ist (Gruppenfilter).
  - **Gelb „Bitte prüfen“** (keine Betreuungsform, Monate ohne Preis, Wechsel der Einrichtung, Betreuungsform geändert,
    Verpflegung nicht das ganze Jahr enthalten, Text zu lang für eine Seite – das misst der Browser) ist anfangs nicht
    angehakt. **„Brief öffnen“** öffnet das Fenster des Kindes; danach ist die Liste neu, die Auswahl bleibt.
  - **„schon gedruckt am …“**: Der gespeicherte Brief wird unverändert noch einmal gedruckt (eine fehlende PDF-Kopie wird
    nachgeholt). Nur mit **„neu berechnen“** je Kind wird er ersetzt, nach einer Rückfrage mit Anzahl und Namen; „Alle
    auswählen“ schaltet das nie ein. Das Häkchen gilt für genau diesen Brief: Hat das Kind inzwischen einen anderen (z. B.
    im Fenster von Hand ersetzt) oder keinen mehr, ist es weg, und der Server lehnt ab (409 `care_fee_letter_changed`). Bei einem Sperrvermerk druckt die Leitung nur den gespeicherten Brief.
  - **Erstellen**: Die Seite schickt ein Kind nach dem anderen (`POST /api/care-fee-letters/batch`: Kind, Jahr, Briefdatum,
    der zu ersetzende Brief – keine Beträge; der Server rechnet selbst) und zeigt „12 von 80 fertig“. Der Server erstellt
    in der ganzen App immer nur einen Brief zur Zeit (`inTurn` in `server/lib/careFeeLetterPrint.ts`, auch aus dem
    Fenster des Kindes); das gilt je Server-Prozess, die App läuft mit einem. Jeder neue Brief bekommt seine PDF-Kopie und seine Einträge im Zugriffsprotokoll wie der einzelne.
    Wer nicht geht (zu lang, nicht im Jahr da: 400 `care_fee_not_in_year`, Sperrvermerk …), hält die anderen nicht auf und
    steht am Ende mit Grund da; **„Nur diese noch einmal versuchen“**. „Anhalten“ oder Verlassen der Seite hört nach dem
    laufenden Kind auf. Erneut gestartet entsteht nichts doppelt: Ein vorhandener Brief wird genommen, wie er ist.
  - **Drucken**: „Alle öffnen und drucken“ öffnet `/print/children/care-fees/batch?ids=…` – eine Seite je Kind in der
    Reihenfolge der Liste, höchstens 300 Briefe je Seite (sonst mehrere Knöpfe); „PDF herunterladen“ gibt alle in einer Datei.
    Jeder Brief zählt im Zugriffsprotokoll als Druck (zusammengefasst mit gleichen Einträgen der letzten 10 Minuten).
- **Gedruckte Bescheinigungen** stehen unten im Fenster (Jahr, Zeitraum, Betrag, Briefdatum, wer, „ohne PDF-Kopie“) mit
  **„Öffnen“** (Druckseite) und **„Löschen“** (Leitung und Träger; bei einem Sperrvermerk nur der Träger; im
  Zugriffsprotokoll als „Kinderakte geändert“). Löschen nimmt die PDF-Kopie mit; umgekehrt löscht das Löschen der
  PDF-Kopie unter „Dokumente“ auch den gespeicherten Brief (`ON DELETE CASCADE`). So bleibt keine versteckte Kopie
  mit Anschrift und Beträgen zurück. Bei einem Sperrvermerk zeigt die Akte der Leitung den Knopf nicht.
- Bewusste Ausnahme: Briefe (und ihre Kopie) entstehen auch in abgemeldeten (archivierten) Akten – für Kinder, die im
  Jahr gegangen sind –, und zwar durch Leitung und Träger, die jede Gruppe sehen (children.manage); anders als beim
  Hochladen eines Dokuments gilt hier kein Gruppen-Schreibrecht.
- **Daten**: `care_type_fees` und `letter_settings` sind Einstellungen (keine Personendaten außer dem Namen des
  Unterzeichners). Die Briefe gehören zur Kinderakte: Sie werden mit ihr gelöscht (Löschfrist der Kinderakten), stehen
  in der Datenauskunft des Kindes (mit dem Text des Briefs) und sind wie alles in der Datensicherung enthalten. Ein Brief lebt so lange wie seine
  PDF-Kopie (siehe oben); Briefe ohne Kopie (das PDF scheiterte) stehen in der Liste des Fensters und werden dort
  gelöscht. Bei einem Sperrvermerk erstellt und löscht nur der Träger einen Brief. Migrationen `0182_care_fees` und
  `0185_letter_texts` (Texte je Brief, Standardtext je Einrichtung); nach dem Update sind keine Preise eingetragen.

### Elterngespräche

- In der Kinderakte steht der Abschnitt **„Elterngespräche“**: alle Gespräche, das neueste oben, je Eintrag Datum,
  Uhrzeit (von – bis), Art und Teilnehmer, darunter klein „eingetragen von … am …“ (nach einer Änderung „geändert
  von … am …“). Gespräche in der Zukunft tragen den Zusatz **„geplant“** – auch eines heute, solange es noch nicht
  begonnen hat.
- **Wer einträgt:** wer die Akte bearbeiten darf – Leitung und Träger, am Tablet auch Mitarbeiter mit „darf
  Kinderakten pflegen“ (Mitarbeiter mit Gruppe für die eigene Gruppe, nicht für Gruppen, die für sie nur zum Lesen
  freigeschaltet sind). Mit **„Gespräch eintragen“** gibst du Datum (voreingestellt heute), Uhrzeit von, bis
  (freiwillig), Art (Entwicklungsgespräch, Eingewöhnung, Abschlussgespräch, Sonstiges) und Teilnehmer ein; mit
  **„Ändern“** und dem Papierkorb (mit Rückfrage) änderst bzw. löschst du ein Gespräch. Wer es eingetragen oder
  zuletzt geändert hat (am Tablet die aufschließende Person, auch ohne eigenes Konto), steht beim Eintrag. Bei
  einem ausgetretenen Kind lässt sich nichts mehr ändern.
- **Vertrauliche Notiz:** Zu jedem Gespräch können **nur Leitung und Träger** eine Notiz schreiben und lesen.
  Mitarbeiter sehen Datum, Uhrzeit, Art und Teilnehmer, aber nie die Notiz – sie wird gar nicht erst an ihr Gerät
  geschickt. Ändert ein Mitarbeiter ein Gespräch, bleibt die Notiz der Leitung unverändert.
- **Übersicht:** Unter *Kinder → Übersicht* zeigt der Unterreiter **„Elterngespräche“** je Kind das letzte Gespräch,
  das nächste geplante, alle Gespräche (neueste zuerst) und ihre Anzahl – ohne Notizen und ohne Teilnehmer (siehe
  Abschnitt 14).
- **Bogen oder PDF zum Gespräch:** **„Bogen ausfüllen“** fragt wie „Bogen anlegen“ unter „Beobachtungen“ **„Bogen“
  oder „PDF-Vorlage“** (gibt es nur eine Art von Vorlagen, geht es gleich dorthin; siehe Abschnitt 27
  „Beobachtungsbögen“) – ein Gespräch hat höchstens einen verknüpften Eintrag; danach steht dort
  **„Bogen öffnen“** bzw. **„PDF öffnen“**, das ihn unter „Beobachtungen“ öffnet.
- **Erinnerung:** Am Tag eines Gesprächs steht es den ganzen Tag im Kasten „Erinnerungen“, z. B. „Elterngespräch
  Lena Muster heute 14:00 (Entwicklungsgespräch)“. „Erledigt“ gibt es dafür nicht: am nächsten Tag ist die
  Erinnerung weg, das Gespräch bleibt in der Akte (siehe Abschnitt 16). Das gilt auch für Kinder, die noch nicht
  angefangen haben (Vertragskinder vor dem Eintritt und Vormerkungen).

### Kind in andere Einrichtung verschieben

- Nur der **Träger**, nur im Büro: unten in der Kinderakte unter „Abmeldung“ **„In andere Einrichtung verschieben“**.
  Nach der Wahl der Einrichtung zeigt das Fenster, was mitgehen kann – **anfangs ist nichts angehakt**
  (Datenschutz durch Voreinstellung, Art. 25 DSGVO: mit geht nur, was ihr bewusst auswählt; Stammdaten und
  Kontaktverbote gehen immer mit):
  - **pro Kategorie**: die **Dokumente** nach Dokumentart (z. B. „Betreuungsvertrag (2)“, Hinweis „wird unter
    ‚Sonstiges‘ einsortiert“, wenn es dort keine Dokumentart mit gleichem Namen gibt), die **Bögen** nach der
    Kategorie ihrer Vorlage („Ohne Kategorie“ für Bögen ohne; Hinweis „keine passende Vorlage“, wenn es dort keine
    Vorlage mit gleichem Namen gibt), die ausgefüllten **PDF-Vorlagen** aus „Beobachtungen“ und die **Elterngespräche**. Das Kästchen einer Kategorie hakt alle ihre
    Einträge an oder ab; „–“ heißt: nur einige (dann steht z. B. „1 von 3“ dabei). Der **Pfeil** klappt die
    Kategorie auf – dort lässt sich jedes Dokument, jeder Bogen und jedes Gespräch **einzeln** wählen. „Alle anhaken“
    und „Keine anhaken“ oben gelten für alles;
  - als Block: **Einwilligungen** (mit Datum, Namen und Verlauf jeder Antwort; Hinweis, wenn es Fragen dort nicht gibt
    – die Antworten werden dann ausgeblendet aufbewahrt), **Notizen** (vertrauliche bleiben vertraulich), **Unfallberichte** (mit Anhängen), **Gesundheit** (Allergien, Gesundheitshinweise, Medikamente, Kinderarzt, Krankenkasse,
    Masern …) und **Bezugspersonen und Abholberechtigte**;
  - **immer dabei** (nicht abwählbar): die Stammdaten, jedes **Kontaktverbot** (Kinderschutz) und jede **offene Meldung
    nach § 34 IfSG** (Wiederzulassung steht aus): Die neue Einrichtung sperrt „Kommt“ bis zur Wiederzulassung wie bei
    eigenen Meldungen. Die Meldung ans Gesundheitsamt bleibt Sache der alten Einrichtung – in der neuen erscheint dafür
    keine Erinnerung;
  - **wird geleert**: Gruppe (wenn ihr keine neue wählt), Betreuungsform, Bezugserzieher und ein geplanter Gruppenwechsel nach dem Verschiebetag (ein
    schon fälliger Wechsel, auch am Verschiebetag selbst, wird vorher noch in der alten Akte vollzogen);
  - **bleibt nur in der alten Akte**: Anwesenheit, Gruppenverlauf, Erledigt-Vermerke der Entwicklungsdokumentation,
    abgeschlossene Meldungen nach § 34 IfSG und ein übernommenes Infogespräch. **Schon eingetragene Abwesenheiten nach dem
    Verschiebetag** (z. B. Urlaub) gehen auch nicht mit: Das Fenster weist darauf hin, und das Protokoll nennt unter „Zum
    Nacharbeiten“ die Tage (ohne Grund) – bitte in der neuen Einrichtung neu eintragen.
- **„Neue Gruppe (freiwillig)“:** Die Gruppe in der neuen Einrichtung lässt sich gleich mitwählen; dann entfällt „Gruppe
  wählen“ im Protokoll. Gruppen „für Schulkinder“ stehen nicht zur Wahl, weil dafür ein weiterer Betreuungsvertrag nötig
  ist – sie wählt ihr nach dem Verschieben in der neuen Akte.
- **Das Kind ist hier schon abgemeldet oder hat ein Austrittsdatum:** Das Austrittsdatum gehört zur **alten** Einrichtung.
  - Liegt der Verschiebetag **nach** dem Austritt, bleibt der Austritt so stehen. Beispiel: Austritt aus der Krippe am
    31.07., Aufnahme im Kindergarten am 01.09. In der Zeit dazwischen zählt das Kind in **keiner** Einrichtung; das Fenster
    nennt die Tage.
  - Liegt der Verschiebetag **am Austrittstag oder davor**, wird der Austritt in der alten Akte der Tag vor dem Verschieben.
    Das Fenster weist gelb darauf hin.
  - Die **neue Akte bekommt nie ein Austrittsdatum**. Geht das Kind auch dort wieder, wird es dort abgemeldet.
  - Du musst ein Kind zum Verschieben nicht vorher abmelden.
- **Kurz vor dem Schulstart:** Liegt der Schulstart (nach dem Stichtag der **neuen** Einrichtung, ein eingetragener
  voraussichtlicher Schulstart geht vor) höchstens 3 Monate nach dem Verschiebetag, weist das Fenster gelb darauf hin: Das Kind
  zählt in der neuen Einrichtung dann nur bis zum Tag vor dem Schulstart. Soll es dort länger bleiben (z. B. im Hort), wähle
  den Tag des Schulstarts. Verschieben lässt es sich trotzdem.
- **Später verschieben („Verschieben am“):** Vorgegeben ist heute, bei einem Austritt heute oder später der Tag danach. Mit einem späteren Tag (höchstens 2 Jahre im Voraus)
  heißt der Knopf **„Verschieben planen“**:
  - Bis zu diesem Tag bleibt das Kind ganz normal in der alten Einrichtung (oder bis zu seinem Austritt dort). In der Akte steht unter „Abmeldung“
    **„wechselt am ‹Datum› in ‹Einrichtung›“**. Der Träger kann es dort jederzeit **ändern** oder **löschen**, die
    Leitung sieht nur die Zeile.
  - An dem Tag verschiebt die App das Kind nachts von selbst. War der Server an dem Tag aus, holt sie es nach; es gilt
    dann der Tag, an dem sie wieder läuft.
  - **Was mitgeht:** Aus einer **ganz** angehakten Kategorie geht auch mit, was bis dahin dazukommt. Aus einer nur
    teilweise angehakten gehen genau die gewählten Einträge mit. Was beim Planen da war und **nicht angehakt** wurde, bleibt
    hier – auch wenn es bis dahin in eine angehakte Kategorie umsortiert wird. Gab es beim Planen von einer Dokumentart oder
    Bogen-Kategorie noch gar nichts, geht später auch nichts davon mit – dann das geplante Verschieben noch einmal ändern.
  - Das gilt auch für die **„Weiteren Teile“** (Einwilligungen, Notizen, Unfallberichte, Gesundheit, Bezugspersonen,
    Bankdaten): Ist ein Teil angehakt, geht alles mit, was an dem Tag darin steht, auch später dazugekommene vertrauliche
    Notizen oder Bankdaten. Diese Teile lassen sich beim Planen auch anhaken, wenn noch nichts darin steht.
  - **Nicht planen** lässt es sich für eine Vormerkung (sie lässt sich aber heute schon verschieben), für ein Kind mit
    Sperrvermerk und für einen Tag, vor dem die automatische Abmeldung der Schulkinder das Kind abmeldet. Ein schon
    abgemeldetes Kind im Archiv lässt sich planen.
  - Wird das Kind **von Hand abgemeldet** (im Büro, am Tablet oder unter „Schulkinder“), **bleibt** das geplante
    Verschieben bestehen: Die App führt es an dem Tag aus, auch wenn das Kind dann schon im Archiv ist. Die Rückfrage beim
    Abmelden sagt das (am Tablet ohne Tag). Kommt das Kind doch nicht in die neue Einrichtung, löscht der Träger das geplante
    Verschieben in der Akte; im Archiv steht „wechselt am …“ bei dem Kind.
  - Wird eine Akte **gelöscht**, für die noch ein Verschieben geplant ist („Sofort löschen“, „Jetzt löschbar“, „Kind löschen“),
    geht das geplante Verschieben mit. Die Rückfrage und das Zugriffsprotokoll nennen es.
  - Nur die **automatische Abmeldung** der Schulkinder hebt ein Verschieben auf, das erst nach dem Schulstart geplant ist. Der
    Träger liest es im Kasten „Erinnerungen“, bis er auf **„Erledigt“** klickt oder neu plant. Wird die Abmeldung
    zurückgenommen, kommt das geplante Verschieben **nicht** von selbst zurück – bitte neu planen.
  - Macht die Leitung aus einem Kind, das noch nicht angefangen hat, wieder eine **Vormerkung**, wird das geplante
    Verschieben genauso aufgehoben: mit Hinweis im Formular, im Zugriffsprotokoll und beim Träger in „Erinnerungen“.
  - Meldet die alte Einrichtung Schulkinder automatisch ab, wartet die Abmeldung auf ein Verschieben, das spätestens für
    den Schulstart geplant ist: Klappt es an dem Tag nicht, bleibt das Kind da, bis es klappt. Löschen lässt sich ein
    solches Verschieben dann nur, wenn das Kind dadurch nicht sofort abgemeldet würde (zuerst den voraussichtlichen
    Schulstart ändern oder die automatische Abmeldung ausschalten). Geht das Kind wirklich und kommt
    nicht in die neue Einrichtung: zuerst von Hand abmelden, **danach das geplante Verschieben löschen** – sonst verschiebt
    die App das Kind trotzdem.
  - Ein geplanter Gruppenwechsel **bis zu dem Tag** (auch am Tag selbst) findet noch in der alten Einrichtung statt, ein
    späterer entfällt.
  - **Hat es nicht geklappt** (z. B. weil das Kind noch eingestempelt war), ist das Kind noch nicht verschoben. Der
    Träger sieht im Kasten „Erinnerungen“ (Seite „Kinder“, in jeder Einrichtung) und in der Akte den Grund, im Archiv steht „sollte am … wechseln“. Die App
    versucht es jede Stunde wieder, bis es klappt oder ihr das Verschieben ändert oder löscht.
  - **Die neue Einrichtung** sieht vorher nur Name, Geburtstag, Tag, Gruppe und die bisherige Einrichtung: Leitung und
    Träger im Büro unter *Kinder → Planung → Vormerkungen & Verträge*, **„Kommen aus einer anderen Einrichtung“**. Die Akte
    kann sie erst öffnen, wenn das Kind verschoben ist. Hat es an dem Tag nicht geklappt, steht dort „sollte am ‹Datum›
    kommen …“, ohne den Grund. Ein Kind mit **Sperrvermerk** steht nicht in dieser Liste und zählt in der Belegung dort
    ohne Namen.
  - Planen, Ändern, Löschen, Aufheben und das Verschieben selbst stehen im Zugriffsprotokoll, das Verschieben als „App (geplant von
    ‹Name›)“.
- Ist das Kind heute eingestempelt und noch nicht ausgestempelt, geht das Verschieben erst nach **„Geht“**.
- **Der Verschiebetag in der Anwesenheit:** War das Kind an dem Tag schon da (Kommt und Geht) oder ist für den Tag eine
  Abwesenheit eingetragen, zeigt die **alte** Einrichtung es an diesem Tag weiter – in der Tagesliste, der
  Monatsübersicht, ihren Ausdrucken und bei „Kinder heute“ – mit seinen Zeiten und dem Hinweis **„gewechselt in
  ‹Einrichtung›“**. Die Zeile lässt sich nicht mehr ändern (kein Kommt/Geht, kein Abholer, keine Korrektur). In der
  **neuen** Einrichtung erscheint das Kind dann erst **ab dem nächsten Tag** (am Verschiebetag weder in der Tagesliste
  noch in der Monatsübersicht oder bei „Kinder heute“, also auch nicht „noch nicht da“ oder „unentschuldigt“); der Tag
  zählt nur einmal, in der alten Einrichtung. Ohne Eintrag am Verschiebetag steht das Kind in der alten Einrichtung nur
  bis zum Vortag und in der neuen schon ab dem Verschiebetag. War das Kind hier schon vorher abgemeldet, zählt eine noch für
  den Verschiebetag eingetragene Abwesenheit nicht (Kommt und Geht dagegen schon). Entschieden wird das beim Verschieben und gespeichert –
  wird die alte Akte später gelöscht, bleibt der Verschiebetag in der neuen Einrichtung trotzdem leer. Wird am selben
  Tag weiter- oder zurückverschoben (siehe unten), gilt das für die ganze Kette: Nur die Akte mit dem Eintrag zeigt den
  Tag, alle späteren Akten erscheinen erst ab dem nächsten Tag (auch bei einem Zurückverschieben in dieselbe
  Einrichtung steht das Kind dort an dem Tag nur einmal), und der Hinweis nennt die Einrichtung, in der das Kind am Ende
  des Tages ist (ist das wieder dieselbe: **„verschoben und am selben Tag zurück“**). **Meldung nach § 34 IfSG an diesem Tag:** Sie lässt sich am Verschiebetag in keiner der Einrichtungen
  anlegen (die alte Zeile ist schreibgeschützt, in der neuen steht das Kind noch nicht in der Liste). Sie wird am
  nächsten Tag in der neuen Einrichtung wie sonst aus der Tagesliste angelegt (von allen, die dort die Anwesenheit
  führen dürfen, solange das Kind noch keine Gruppe hat); als Erkrankungsbeginn kann dabei der Verschiebetag oder ein
  früherer Tag eingetragen werden, als Tag der Meldung zählt der nächste Tag.
- Übernommene **Unfallberichte** tragen in der neuen Akte „aus ‹Einrichtung› übernommen“ und zählen nicht in der
  Unfall-Übersicht und den Erinnerungen der neuen Einrichtung – sie bleiben ein Unfall der alten Einrichtung.
- **„Verschieben“** legt in der neuen Einrichtung eine **neue Akte** an: Stammdaten, Kontaktverbote und **Kopien** des
  Angehakten (Dateien als eigene Kopie, nichts wird geteilt). Ohne Betreuungsform und Bezugserzieher, ohne Gruppe nur, wenn keine neue gewählt ist; sie zählt
  ab dem Verschiebetag (in der Anwesenheit erst ab dem nächsten Tag, wenn die alte Akte am Verschiebetag einen Eintrag
  hat – siehe oben). Ein **Austrittsdatum** der alten Akte geht nie mit: Die neue Akte ist aktiv (bzw. geplant) und
  lässt sich bearbeiten. Das gilt auch, wenn
  der Schulstart schon erreicht ist (siehe Abschnitt 9, automatische Abmeldung).
  Notizen, Elterngespräche und Unfallberichte verlieren die Verknüpfung zu Mitarbeitenden der alten
  Einrichtung (die Namen bleiben). Eine künftige Schule geht nur mit, wenn sie ein Kontakt des Trägers für die neue
  Einrichtung ist.
- **Die alte Akte bleibt vollständig** in der alten Einrichtung, mit allem, auch dem Nicht-Angehakten. Sie gilt als
  **abgemeldet am Tag vor dem Verschieben** (ein früherer Austritt bleibt stehen) und bekommt in der „Bemerkung“ den Satz „In
  ‹neue Einrichtung› gewechselt am …“. Das gilt auch für ein Kind, das noch gar nicht angefangen hatte (Eintritt am
  Verschiebetag oder später, oder noch ohne Eintrittsdatum, z. B. eine Vormerkung): Die alte Akte ist dann sofort im
  Archiv – so steht das Kind nie in beiden Einrichtungen in der Planung (in der Belegung der alten Einrichtung steht sie
  dann weder als gezählt noch als „bitte prüfen“). Archiv und Akte zeigen bei ihr **kein Austrittsdatum**, sondern
  **„vor Beginn verschoben in: ‹Einrichtung› am ‹Datum›“** – war das Kind am Verschiebetag schon da oder als abwesend
  eingetragen (Eintritt am Verschiebetag), neutral **„am ‹Datum› verschoben in: ‹Einrichtung›“**. Ab dann ist sie wie
  bei jedem abgemeldeten Kind: im Archiv, nur für Leitung und
  Träger, gelöscht nach der Löschfrist (Unfallanzeigen 5 Jahre). Im **Archiv** und in der Akte unter „Abmeldung“ steht
  **„verschoben in: ‹Einrichtung› am ‹Datum›“** (der Name der Ziel-Einrichtung wie beim Verschieben gespeichert; er
  steht auch in der „Bemerkung“ und im Verschiebe-Protokoll) – solange der Austritt der vom Verschieben ist (wurde das
  Verschieben rückgängig gemacht und das Kind später regulär abgemeldet, entfällt der Hinweis). Eine Vormerkung wird
  dabei zur abgemeldeten Akte; die neue Akte bleibt Vormerkung. „Abmeldung zurücknehmen“ geht nicht, solange die neue
  Akte besteht (Archiv und Akte zeigen den Knopf dann nicht), und die alte Akte lässt sich nicht noch einmal
  verschieben (verschoben wird dann die neue).
- **Am selben Tag noch einmal verschieben** (z. B. aus Versehen in die falsche Einrichtung verschoben) geht: Die neue
  Akte wird gleich weiter verschoben. Die Akte dazwischen hat dann nie gegolten – sie zählt nirgends (Belegung, Listen,
  Statistik; nur ein dort schon gestempelter Aufenthalt des Tages steht in deren Anwesenheit, siehe oben) und steht im
  Archiv und in der Akte ohne Austrittsdatum als **„am ‹Datum› hierher verschoben und am selben Tag weiter verschoben
  in: ‹Einrichtung›“** (hat die Akte dort für den Tag schon einen Aufenthalt oder eine Abwesenheit: „am ‹Datum› verschoben in:
  ‹Einrichtung›“).
  Gelöscht wird sie nach der normalen Löschfrist.
- **Verschiebe-Protokoll:** Beide Akten zeigen oben den Abschnitt „Verschiebe-Protokoll“ – in der alten „Gewechselt nach
  …“, in der neuen „Gekommen aus …“ – mit **Übernommen**, **Nicht übernommen**, **Geleert** und **Zum Nacharbeiten**
  (z. B. „Gruppe wählen“, „Bezugserzieher zuordnen“, „Dokumentart prüfen“). **„Drucken“** öffnet es auf A4 hochformat
  mit „Vertraulich – nicht aushängen“ und Seitenzahlen (auch als PDF). Sehen darf es, wer die jeweilige Akte im Büro
  sieht, nie das Tablet. Titel vertraulicher Dokumente und Bögen aus Infogesprächen stehen nur für die, die sie auch in
  der Akte sehen; die anderen lesen „Dokument (vertraulich)“ bzw. „Bogen (Infogespräch)“. Die Zeile mit den
  vertraulichen Notizen sieht nur, wer „Vertrauliches öffnen“ hat (die anderen lesen nur die übrigen Notizen mit ihrer
  Anzahl). Eine offene IfSG-Meldung steht dort ohne die Krankheit. Ist auch die zweite der beiden Akten gelöscht, wird das Protokoll mit ihr gelöscht.
- Wird das Verschieben abgelehnt (z. B. weil das Kind noch eingestempelt ist), wird nichts angelegt und nichts
  geändert.
- **Vor diesem Update verschobene Kinder** haben nur ihre eine Akte in der neuen Einrichtung und kein Protokoll.
- **Ein verschobenes Kind verschwindet in der neuen Einrichtung nach kurzer Zeit wieder?** Bis Januar 2027 nahm die App ein
  Austrittsdatum der alten Akte manchmal in die neue mit. Öffne die Akte der **neuen** Einrichtung (ist der Tag schon vorbei:
  im Archiv) und klicke unter „Abmeldung“ auf **„Abmeldung zurücknehmen“**. Danach zählt das Kind dort weiter. Von selbst
  ändert die App diese Akten nicht, weil das Kind auch dort wirklich abgemeldet sein kann.

### Löschen nach der Aufbewahrungsfrist

- **Abmelden** (Leitung und Träger, in der Akte unter „Abmeldung“ bzw. bei den Schulkindern): Das Austrittsdatum darf
  höchstens ein Jahr zurückliegen und **nicht vor dem Eintritt** liegen – sonst „Das Austrittsdatum darf nicht vor dem
  Eintritt (‹Datum›) liegen.“ Bei einer hierher verschobenen Akte zählt der Verschiebetag: „… nicht vor dem Beginn in
  dieser Einrichtung (‹Datum›) liegen.“ Das Datumsfeld lässt frühere Tage gar nicht erst zu. Ein Vertragskind ohne
  Eintrittsdatum hat noch nicht angefangen und wird gelöscht statt abgemeldet (nächster Punkt).
- **Ein Kind, das noch nicht angefangen hat** (Vertrag ohne oder mit künftigem Eintrittsdatum), wird nicht abgemeldet,
  sondern **gelöscht**: In der Akte steht unter „Abmeldung“ statt „Kind abmelden“ der Knopf **„Kind löschen“** (mit
  Rückfrage). Die Akte wird mit allem gelöscht wie bei „Sofort löschen“ im Archiv – das Kind war ja nie da. Das dürfen
  Leitung und Träger. Ab dem Eintrittstag steht wieder „Kind abmelden“ da. Zwei Ausnahmen:
  - Gibt es zum Kind eine **Unfallanzeige** (z. B. ein Unfall beim Schnuppertag), steht statt „Kind löschen“ das
    Abmeldeformular mit einem Hinweis: Die Unfallanzeige ist 5 Jahre aufzubewahren, also wird das Kind abgemeldet,
    frühestens zum Eintrittstag, und die Akte geht den Weg über das Archiv.
  - Gibt es zum Kind schon **Anwesenheiten** (Einträge in der Anwesenheitsliste), war es offensichtlich schon da –
    meist ist dann das Eintrittsdatum versehentlich in die Zukunft geändert worden. Das Löschen wird abgelehnt: „Für
    dieses Kind gibt es schon Anwesenheiten – prüfe das Eintrittsdatum.“ Der Gruppenverlauf allein gilt nicht als
    Beweis (ein geplanter Gruppenwechsel wird an seinem Tag auch bei einem Kind übernommen, das noch nicht da ist).
- Wird ein Kind abgemeldet, kommt die Akte ins Archiv. Dort steht bei jedem Kind, ab wann seine Akte gelöscht
  werden darf („löschbar ab …“).
- Die App löscht **nichts von selbst**. Ist die Frist abgelaufen, löscht der **Träger** die Akte samt Dokumenten
  unter **Mehr → Datenschutz & Löschen** (siehe Abschnitt 15, „Löschfristen“). Er bekommt dazu eine Erinnerung.
- Im Archiv hat nur der **Träger** den Knopf **„Sofort löschen“**. Er beachtet die Frist **nicht** – nur für
  Fehleinträge. Die Leitung löscht keine archivierte Akte; sie kann die Abmeldung aber zurücknehmen.
- Die Frist stellt der Träger unter *Mehr → Datenschutz & Löschen → Fristen* ein: „Löschfrist für abgemeldete Kinder“,
  1 bis 10 Jahre, voreingestellt sind **3 Jahre**.
- Besprich die Frist mit dem/der Datenschutzbeauftragten, bevor du sie festlegst.
- **Unfallanzeigen bleiben 5 Jahre ab dem Unfall.** Erste-Hilfe-Leistungen sind 5 Jahre lang aufzubewahren (DGUV
  Vorschrift 1 § 24 Abs. 6; die DGUV Information 202-089 „Erste Hilfe in Kindertageseinrichtungen“ rät: „fünf Jahre
  (besser 10 Jahre)“). Die Unfallanzeigen eines Kindes hängen an seiner Akte. Ist die jüngste Unfallanzeige zum Ende
  der Löschfrist noch keine 5 Jahre alt, darf die Akte erst 5 Jahre nach diesem Unfall gelöscht werden. Archiv,
  Kinderakte und „Schulkinder“ nennen dann diesen späteren Tag; unter Mehr → Datenschutz & Löschen steht an der Zeile
  „(Unfallanzeigen bleiben 5 Jahre ab dem Unfall)“. Als Unfalltag zählt das „Datum“ der Unfallanzeige, sonst der Tag,
  an dem sie angelegt wurde. „Sofort löschen“ im Archiv (nur Träger, für Fehleinträge) beachtet auch diese Frist nicht;
  gehören zur Akte noch Unfallanzeigen innerhalb der 5 Jahre, fragt die App ein zweites Mal („Achtung: Zur Akte von …
  gehören … Unfallanzeigen …“, Knopf **„Trotzdem löschen“**). Die Akte eines Kindes, das schon betreut wird, lässt sich
  nicht direkt löschen (nur über Abmelden und das Archiv); eine Vormerkung oder ein Kind, dessen Vertrag noch nicht
  begonnen hat, nur, solange es zu ihm keine Unfallanzeige gibt.
  Quelle: DGUV Vorschrift 1 § 24 Abs. 6, DGUV Information 202-089; Stand 19.11.2026.
- **Vormerkungen und Anwesenheiten von Kindern, die noch da sind,** haben eigene Fristen je Einrichtung (voreingestellt:
  Vormerkung 12 Monate nach dem gewünschten Eintritt, Anwesenheiten 3 Jahre nach dem Monat). Sie stehen ebenfalls unter
  *Mehr → Datenschutz & Löschen → Jetzt löschbar*; siehe Abschnitt 15, „Löschfristen für Daten, die nie durch einen
  Austritt fällig werden“. Die Anwesenheiten eines abgemeldeten Kindes bleiben bei seiner archivierten Akte und gehen
  mit ihr.

### Gelöschte Daten und Sicherungen

Gelöschte Akten stecken noch in älteren Sicherungen. Die automatischen Nachtsicherungen im Ordner
`/data/backups` werden 14 Tage aufbewahrt, danach sind die Daten dort ebenfalls weg. Von Hand
heruntergeladene oder auf andere Rechner kopierte Sicherungen löscht die App nicht. Räume diese selbst auf,
sonst bleiben Kinderdaten über die Löschfrist hinaus erhalten.

### Sicherungen sicher aufbewahren

Die Datei, die du unter *Mehr → Datenschutz & Löschen → Datensicherung → Datenbank herunterladen* bekommst, enthält
**alle Kinderdaten inklusive aller Dokumente**. Das Gleiche gilt für die Nachtsicherungen. Mit Sicherungs-Passwort
(Abschnitt 5) sind sie verschlüsselt; wer das Passwort kennt, kann sie trotzdem öffnen.

- Bewahre das Sicherungs-Passwort getrennt von den Sicherungen auf (aufgeschrieben im Tresor, nicht in derselben Datei
  oder demselben Ordner).
- Speichere die Sicherungen nur an geschützten Orten (verschlüsseltes Laufwerk, zugriffsgeschützter Ordner).
- Gib sie nicht per E-Mail oder über unverschlüsselte USB-Sticks weiter.
- Lösche sie, wenn du sie nicht mehr brauchst.

### Verschlüsselung der Server-Festplatte

Die App verschlüsselt ihre Sicherungen (Abschnitt 5), die laufende Datenbank aber nicht. Verschlüssele deshalb die
Festplatte des Servers
(Verantwortung des Betreibers, z. B. mit LUKS unter Linux oder der Verschlüsselung deines Hosters).
Sonst sind die Kinderdaten lesbar, wenn jemand Zugriff auf die Festplatte oder eine Server-Kopie hat.

### Datenschutzhinweise und Vorlagen (Art. 13 DSGVO)

Eltern, Mitarbeitende, Bewerberinnen und Familien aus einem Infogespräch müssen erfahren, was mit ihren Daten geschieht
(Informationspflicht, Art. 12–14 DSGVO). Das ist Sache des Trägers; die App hilft dabei unter *Mehr → Datenschutz &
Löschen → **Datenschutzhinweise*** (nur der Träger, gilt für alle Einrichtungen):

- **Link zu euren Datenschutzhinweisen:** Hier trägt der Träger die Adresse seiner Datenschutzhinweise ein (z. B. die
  Datenschutzseite der Website oder ein PDF dort; nur Adressen mit **https://**) und auf Wunsch einen eigenen Linktext.
  Dann steht ein kleiner Link **„Datenschutzhinweise“** auf der **Anmeldeseite** (auch für alle, die sich mit dem
  eigenen Handy anmelden), auf der **Startseite des Tablets** und im **Menü** (Abschnitt 23). Er öffnet die Seite in
  einem neuen Tab und gibt dabei nicht weiter, von wo er kam. Feld leeren und speichern: Der Link verschwindet überall.
  Die App zeigt den Text nicht selbst an. Am **Tablet** öffnet der Link einen neuen Browser-Tab. Manche
  **Kiosk-Browser** lassen das nicht zu; dann tut der Link dort nichts – hängt die Hinweise dann z. B. ausgedruckt aus.
- **Vorlagen zum Ausdrucken:** Je eine Vorlage der **Datenschutzinformation nach Art. 13 DSGVO** **für Eltern**, **für
  Mitarbeitende**, **für Bewerbungen** (auch Hospitation und Praktikum) und **für Infogespräche** (die Familien eines
  Infogesprächs sind eigene Personen in der App, bis ihr Kind vorgemerkt wird). Jede öffnet sich als Druckansicht in
  einem neuen Tab, mit „Jetzt drucken“ und „PDF herunterladen“. Oben steht – auch auf dem Ausdruck – **„Vorlage – bitte
  anpassen und von eurer/eurem Datenschutzbeauftragten prüfen lassen. Keine Rechtsberatung.“**
  - **Schon eingetragen** ist, was die App weiß: der Name der Einrichtung, welche Daten die App für diese Personen
    speichert, und die **Löschfristen dieser Installation** – die Löschfrist der Kinderakten und die Fristen der
    Einrichtung, in der der Träger gerade arbeitet (oben gewählte Einrichtung), aus *Fristen*. Ändert ihr eine Frist,
    steht beim nächsten Öffnen die neue (die Vorlagen werden nicht gespeichert). Ist ein Link zu den
    Datenschutzhinweisen eingetragen, nennt die Vorlage ihn.
  - **In [eckigen Klammern]** steht, was nur der Träger weiß: Name und Anschrift des Trägers, Kontakt der bzw. des
    Datenschutzbeauftragten, Rechtsgrundlagen, Empfänger außerhalb der Einrichtung (z. B. Jugendamt, Lohnbüro, Hoster),
    die zuständige Aufsichtsbehörde und das Datum. Am einfachsten: als PDF herunterladen oder den Text in ein eigenes
    Dokument kopieren, ergänzen und prüfen lassen.
- **Erhalt festhalten (freiwillig):** Für Kinder gibt es die Dokumentart **„Datenschutzinformation erhalten“** (nicht
  „wichtig“, nicht „für jedes Kind nötig“). Neue Einrichtungen haben sie von Anfang an, bestehende bekamen sie mit dem
  Update (außer sie hatten schon eine Art mit diesem Namen). Wer den Erhalt nicht festhalten will, löscht sie unter
  *Einstellungen → Kinder → Dokumentarten*. Für **Mitarbeitende** gibt es keine Dokumentarten zum Anlegen: Die
  unterschriebene Empfangsbestätigung kommt als Dokument in die Personalakte (z. B. Ordner „Korrespondenz“, Titel
  „Datenschutzinformation erhalten“). Soll die App bei jeder Person danach fragen, legt der Träger dafür ein
  Pflichtdokument an (Abschnitt 15, „Pflichtdokumente“) – dann fehlt es aber bei allen, bis es da ist.
- **Verzeichnis der Verarbeitungstätigkeiten (Entwurf):** Darunter öffnet **„Entwurf öffnen“** einen Entwurf des
  Verzeichnisses nach **Art. 30 DSGVO** als Druckansicht, mit demselben Hinweis oben („Vorlage – bitte anpassen …
  Keine Rechtsberatung.“). Er listet, was die App verarbeitet – Kinderakten, Vormerkungen und Infogespräche,
  Anwesenheit und Gruppenbuch, Unfälle und Infektionsschutz, Dienstplan und Zeiterfassung, Personalakten, Bewerbungen,
  Kasse, Zugänge und Zugriffsprotokoll, Datensicherungen – jeweils mit Zweck, betroffenen Personen, Datenarten,
  Empfängern (Rollen) und den **Löschfristen dieser Installation**, dazu die technischen und organisatorischen
  Maßnahmen der App (Rechte, zweiter Anmeldeschritt, Zugriffsprotokoll, verschlüsselte Sicherungen …).
  Rechtsgrundlagen, Datenschutzbeauftragte/r, Empfänger außerhalb und eure eigenen Maßnahmen stehen in [eckigen
  Klammern] zum Ergänzen.

### Sperrvermerk „Verarbeitung eingeschränkt“ (Art. 18 DSGVO)

Verlangt jemand, dass seine Daten nicht mehr bearbeitet, aber aufbewahrt werden (z. B. solange geprüft wird, ob sie
stimmen, oder weil sie für einen Rechtsstreit gebraucht werden), setzt der **Träger** einen Sperrvermerk:

- **Wo:** oben in der **Kinderakte** bzw. oben auf der Seite einer **Mitarbeiterin / eines Mitarbeiters**: „Verarbeitung
  einschränken“, einen **Grund** eintragen, speichern. Nur der Träger sieht den Knopf (nicht am Tablet). „Grund ändern“
  und **„Sperrvermerk aufheben“** stehen dann im roten Kasten.
- **Was er bewirkt:** Ein roter Kasten mit Datum, Grund und Namen steht oben – für alle außer dem Träger mit der
  Überschrift **„Verarbeitung eingeschränkt – nur lesen“**. Die Akte ist für **alle außer dem Träger nur noch
  lesbar** – auch die Leitung kann nichts mehr ändern, abmelden, verschieben oder löschen (Meldung „… hat einen
  Sperrvermerk“).
  - **Kind, das noch kommt:** Mitarbeitende und das Tablet sehen das Kind und seine Akte **weiter, aber nur zum
    Lesen** – in der Kinderliste, der Übersicht, bei den Geburtstagen und bei den Bezugserziehern. So bleiben
    Kontakte, Notfallnummern, Abholberechtigte, Allergien und Gesundheitsangaben für die Aufsicht greifbar. Kommen
    und Gehen trägt man in der Anwesenheit weiter ein. **Unfallberichte** (Pflicht gegenüber der Unfallkasse,
    DGUV) schreiben und bearbeiten alle, die es sonst auch dürfen, weiter; das steht wie immer im Zugriffsprotokoll.
    Löschen kann einen Unfallbericht dieses Kindes nur der Träger.
  - **Personalakte:** Die Seite der Person ist für die Leitung nur noch zu lesen – Felder und Knöpfe sind
    ausgegraut. Ausnahmen: **PIN setzen, PIN entfernen und „PIN freischalten“** gehen weiter, denn die
    **Zeiterfassung läuft weiter** (Pflicht nach dem Arbeitszeitgesetz) und die Person muss am Tablet stempeln
    können; ebenso der Reiter **„Zugang“** (Anmeldung, kein Teil der Personalakte).
  - **Löschen nach Fristen:** In der Löschübersicht (Mehr → Datenschutz & Löschen) steht die Akte mit **„gesperrt
    (Sperrvermerk) – nicht löschbar“** unter „Später löschbar“, auch wenn ihre Frist abgelaufen ist; „Alle fälligen
    löschen“ lässt sie aus. Erst wenn der Träger den Vermerk aufhebt, ist sie wieder löschbar. Die **alten
    Einträge** einer Einrichtung (Anwesenheiten, Zeiterfassung) dieser Person werden ebenfalls nicht mitgelöscht
    und nicht mitgezählt, solange der Vermerk gesetzt ist.
    **Achtung Führungszeugnis:** Der Vermerk hält auch den Vermerk zum erweiterten Führungszeugnis fest, den das Gesetz
    sonst zu einer festen Frist löschen lässt (§ 72a Abs. 5 SGB VIII). Den Sperrvermerk daher nur so lange setzen wie
    nötig, und die Frist des Führungszeugnisses mit der bzw. dem Datenschutzbeauftragten abstimmen.
- **Protokoll und Auskunft:** Setzen, Ändern des Grunds und Aufheben stehen im **Zugriffsprotokoll** („Sperrvermerk
  (Verarbeitung eingeschränkt)“ mit „gesetzt“, „geändert“, „aufgehoben“). Die Datenauskunft (Export) enthält Datum,
  Grund und Namen des Vermerks.
- **Grenzen:** Der Vermerk sperrt die Akte selbst (alle Änderungen über die Kinderakte bzw. die Seite der Person).
  Nicht gesperrt sind: die **Anwesenheit** (ein Kind, das noch kommt, bleibt in der Tagesliste – wegen der Aufsicht),
  das Gruppenbuch und die Fälle nach § 34 IfSG (Wiederzulassung); bei Mitarbeitenden der **Dienstplan**, die
  **Zeiterfassung** mit PIN, alles, was die Person selbst unter „Mein Bereich“ einträgt, und das Bearbeiten oder Löschen
  einzelner Dokumente der Personalakte von anderen Seiten aus (auf ihrer eigenen Seite ist alles ausgegraut). Die Person
  bleibt im Dienstplan sichtbar. Wer dort nichts mehr eintragen soll, regelt das mit den Rechten oder organisatorisch.
  Eine **Notiz** zu einem Kind mit Sperrvermerk legt nur der Träger an (Unfallberichte gehen weiter, siehe oben). Ein
  Unfallbericht über eine **Mitarbeiterin mit Sperrvermerk** wird über ihre Seite nicht angelegt – das macht der Träger
  oder sie selbst unter „Mein Bereich“. Die alten Einträge der
  ganzen Einrichtung, die nicht einer einzelnen Person gehören (Teamsitzungen, Gruppenbuch), löscht der Träger weiter nach
  Frist – auch wenn eine Person mit Sperrvermerk darin vorkommt.

## 9. Platzplanung (Vormerkungen, Belegung, Höchstzahl Kinder, Gruppenwechsel, Schulkinder)

### Vormerkungen

- Ein Kind, das sich nur gemeldet hat, legst du mit dem Stand „Vormerkung“ an. Es hat noch keinen Vertrag,
  steht in einer eigenen Liste und wird in der Belegung **nicht gezählt**.
- Vormerkungen werden **nicht automatisch gelöscht**. Sieh die Liste deshalb regelmäßig durch und lösche
  Vormerkungen, die nicht mehr gebraucht werden (Leitung und Träger: „Vormerkung löschen“).
- Ein Kind, das schon aufgenommen ist, kann nicht wieder zur Vormerkung werden.

### Belegung

Die Belegung (Leitung und Träger) zeigt pro Kita-Jahr (1. September bis 31. August) eine Zahl je Gruppe und
Monat. Ein Beispiel: **„17 (+2)“** heißt, 17 Kinder waren schon vor diesem Monat in der Gruppe, 2 kommen in
diesem Monat neu dazu (Eingewöhnung oder Wechsel aus einer anderen Gruppe). Ein Kind zählt in jedem Monat, in
dem es mindestens an einem Tag in der Gruppe ist, also auch im Monat seines letzten Tages. Eine Zelle wird
rot, sobald die **Plätze** der Gruppe erreicht sind. Unter der Tabelle stehen Hinweise auf Kinder, die nicht
gezählt werden: Verträge ohne Eintrittsdatum und Kinder, deren Schulstart am oder vor dem Eintritt liegt. Eine
Akte mit einem Austritt vor dem Eintritt (oder mit Austritt, aber ohne Eintrittsdatum) – etwa die alte Akte eines
Kindes, das vor seinem Start in eine andere Einrichtung verschoben wurde – steht in keinem dieser Hinweise: Das Kind
war nie da, gezählt wird es nicht.

Die Zeile **„Summe“** zählt jedes Kind der Einrichtung einmal. Hat der Träger eine **Höchstzahl Kinder in der
Einrichtung** eingetragen, wird die Summe damit verglichen (rot ab Erreichen, „+n über Plätze“ darüber), auch wenn
die Gruppen zusammen mehr Plätze haben. Ohne diese Zahl gilt wie bisher die Summe der Plätze aller Gruppen, aber
nur, wenn jede Gruppe Plätze hat. Der Ausdruck der Belegung zeigt dasselbe.

- **Kinder in einer Gruppe „für Schulkinder“ (z. B. Hort)** zählen ohne Enddatum weiter, auch nach ihrem
  Schulstart. Sie werden nie automatisch abgemeldet. Melde sie von Hand ab, wenn sie gehen, sonst bleiben sie
  in der Belegung stehen.
- **Nach dem Verschieben in eine andere Einrichtung** zählt ein Kind in der neuen Einrichtung erst **ab dem Tag
  des Verschiebens** (die neue Akte), nicht ab seinem ursprünglichen Eintritt. In der alten Einrichtung zählt die
  alte Akte bis zum Tag davor (sie gilt ab dem Verschiebetag als abgemeldet) – so wird das Kind nie doppelt gezählt.
  Hat das Kind dort einen früheren Austritt, zählt es nur bis zu diesem Tag und bis zum Verschieben in keiner Einrichtung.
  Bei einem **geplanten** Verschieben rechnet die Belegung schon vorher genauso: in der neuen Einrichtung ab dem
  geplanten Tag, in der gewählten Gruppe oder „ohne Gruppe“ (hat es an dem Tag nicht geklappt: ab dem Tag nach dem letzten
  Versuch). Bei den Namen steht dann „kommt aus ‹Einrichtung›“ (am
  Tablet ohne den Namen). Das gilt auch für Höchstzahl, Altersgrenzen und Personalschlüssel; dort zählt das Kind „ohne
  Betreuungsform“, bis sie in der neuen Akte steht.
  Wartet ein Kind auf sein geplantes Verschieben, zählt die alte Einrichtung es bis zum Tag davor – auch wenn sein
  Schulstart inzwischen vorbei ist. Ausnahme: Ist dort die automatische Abmeldung eingeschaltet und das Verschieben erst
  **nach** dem Schulstart geplant, zählt es nur bis zum Tag vor dem Schulstart, weil es dann abgemeldet und das
  Verschieben aufgehoben wird.
  Wird ein Kind erst **am oder nach seinem Schulstart** verschoben (z. B. ein Hortkind), zählt es in der neuen Einrichtung ohne
  Enddatum, „ohne Gruppe“, bis dort eine Gruppe gewählt ist, und bis es abgemeldet wird. Ein **Eintritt** am oder nach
  dem Schulstart steht dagegen wie sonst unter „bitte prüfen“ (meist ein Tippfehler).
  Kinder, die vor diesem Update verschoben wurden, haben nur ihre eine Akte: Sie zählen wie bisher nur in der neuen
  Einrichtung ab dem Verschiebetag.

### Höchstzahl Kinder (Gruppen und Einrichtung)

- **Pro Gruppe:** Leitung und Träger tragen unter *Einstellungen → Gruppen → ‹Gruppe› →* **„Höchstzahl Kinder“** für
  jede Gruppe der aktuellen Einrichtung eine Zahl von 1 bis 200 ein (leer = keine). Das ist dieselbe Zahl wie
  **„Plätze“** in der Belegung; du kannst sie an beiden Stellen ändern. In der Belegung führt der Name der Gruppe
  direkt zur Seite der Gruppe in den Einstellungen.
- **Für die ganze Einrichtung:** Nur der Träger trägt unter *Einstellungen → Einrichtung → Einrichtungen* bei jeder Einrichtung
  die **„Höchstzahl Kinder in der Einrichtung“** ein, z. B. aus der Betriebserlaubnis: 1 bis 999 (leer = keine;
  200 wie bei einer Gruppe reicht für eine große Einrichtung nicht). Sie darf kleiner sein als die Plätze aller
  Gruppen zusammen. Die Leitung sieht sie auf der Seite jeder Gruppe (*Einstellungen → Gruppen*) und in der
  Belegung, ändern kann sie sie nicht.
- **Hinweis, keine Sperre:** Wird ein Kind angelegt, bekommt eine Vormerkung einen Vertrag, wechselt ein Kind die
  Gruppe (sofort oder geplant, auch beim Ändern oder Löschen eines geplanten Wechsels) oder wird eine Abmeldung
  zurückgenommen, und ist die Gruppe oder die Einrichtung dadurch in einem Monat über ihrer Höchstzahl, zeigt die
  App nach dem Speichern einen gelben Hinweis, z. B. **„Bären hat dann 21 von 20 Plätzen (ab November 2026).“**
  oder **„Die Einrichtung hat dann 61 von 60 Plätzen (ab September 2027).“** Gespeichert wird trotzdem. Die App
  zählt dabei wie die Belegung (Monate ab dem laufenden Monat); genannt wird der erste Monat über der Höchstzahl und
  die höchste Zahl der Kinder in diesen Monaten. Den Hinweis sehen nur Leitung und Träger, weil nur sie die Plätze
  sehen; ein Mitarbeiter am Tablet bekommt ihn nicht.

### Gruppenwechsel

Einen Wechsel planst du mit Datum. Am Wechseltag stellt die App das Kind automatisch in die neue Gruppe.
Bereiche, die du nicht übernommen hast (z. B. Gesundheit), bleiben sichtbar und sind als „nicht bestätigt“
markiert, bis jemand sie durchsieht und bestätigt. Alle offenen Fälle stehen im Reiter „Offen“ (*Kinder → Kinder*).

- **Dokumente pro Dokumentart:** Hat das Kind Dokumente, stehen sie im Fenster „Gruppenwechsel planen“ wie beim
  Verschieben in eine andere Einrichtung nach Dokumentart (z. B. „Betreuungsvertrag (2)“) – mit einem Kästchen je
  Dokumentart (alle / einige „–“ mit „1 von 3“ / keine), dem Pfeil zum Einzeln-Wählen und „Alle anhaken“ /
  „Keine anhaken“. Angehakte Dokumente werden übernommen. Jedes **nicht angehakte** Dokument ist nach dem Wechsel
  **„neu einzureichen“**, gleich welcher Art: Die Kinderakte nennt es im Hinweis bei „Dokumente“ („Neu einzureichen:
  Vertrag, Ärztliches Attest (2)“) und markiert es in der Liste, die Übersicht „Kinderakte-Dokumente“ zeigt seine
  Dokumentart (wenn sie dort als „wichtig“ steht) als „neu einzureichen“, und das Kind steht im Reiter „Offen“.
  Erledigt ist ein Dokument, sobald seit dem Wechseltag ein **neueres** Dokument **derselben Art** hochgeladen ist
  (auch „Bearbeiten“ im PDF zählt als neues Hochladen) oder es gelöscht wird – das gilt auch für ein Dokument, das
  erst am oder nach dem Wechseltag hochgeladen wurde; „Angaben bestätigen“ erledigt alle auf einmal. Sind alle
  erledigt, verschwindet der Hinweis von selbst.
- Ein Kind **ohne Dokumente** hat weiter das eine Kästchen „Dokumente“: Nicht angehakt sind dann alle Pflicht-
  Dokumentarten („für jedes Kind nötig“) neu einzureichen. So bleiben auch Wechsel, die vor dieser Auswahl geplant
  wurden („ganzer Bereich“): Beim Ändern zeigt das Fenster die Dokumente der Pflicht-Dokumentarten nicht angehakt,
  mit dem Hinweis „Bisher geplant: der ganze Bereich …“, und der Wechsel bleibt so, solange du kein Häkchen
  änderst. Wurden für einen Wechsel einzelne Dokumente gewählt, die inzwischen alle gelöscht sind, steht das
  Kästchen „Dokumente“ beim Ändern angehakt (es ist nichts mehr neu einzureichen).

### Schulkinder

- **Stichtag prüfen:** Der Träger stellt pro Einrichtung den Stichtag ein (beim Anlegen einer Einrichtung aus dem Bundesland vorausgefüllt, z. B. 30. Juni bei Baden-Württemberg, 6 Jahre).
  Die Regeln unterscheiden sich je Bundesland und ändern sich manchmal. Bitte prüfe den Wert für deine
  Einrichtung.
- **Wie gerechnet wird:** Der Stichtag ist der **letzte Geburtstag**, der noch dazugehört („Geburtstag bis
  einschließlich ‹Stichtag›“). Kinder, die sechs Jahre vor dem Schulstart bis einschließlich zu diesem Tag geboren
  sind, kommen zum 1. September in die Schule. In **Baden-Württemberg** ist das der **30. Juni**: ein am 30. Juni
  geborenes Kind kommt in diesem Jahr, ein am 1. Juli geborenes ein Jahr später. Die Einstellungen zeigen genau das
  Datum, das gespeichert ist.
- **Entscheidung vom 20.11.2026 (Nutzer):** „Letzter Stichtag ist 30. Juni.“ Damit gilt wieder die Rechnung von vor
  dem 19.11.2026. Am 19.11.2026 hatte die App den Stichtag kurz als „bis zum Ende des Stichtags vollendet“ gelesen
  (ein am 1. Juli geborenes Kind wäre in Baden-Württemberg schon dieses Jahr gekommen) und dazu die Vorschläge für
  Hamburg, Bayern, Nordrhein-Westfalen und Thüringen um einen Tag verschoben. Das ist zurückgenommen.
- **Vorschläge der Bundesländer** (Geburtstag bis einschließlich): Baden-Württemberg 30.06.; **Bayern** (Art. 37
  BayEUG: „bis zum 30. September sechs Jahre alt werden“) und **Nordrhein-Westfalen** (§ 35 SchulG: „bis zum Beginn
  des 30. September … vollendet“) 30.09.; **Thüringen** (§ 18 Abs. 1 ThürSchulG: „am 1. August eines Jahres sechs
  Jahre alt“) 01.08.; **Hamburg** (§ 38 Abs. 1 HmbSG: „vor dem 1. Juli das 6. Lebensjahr vollendet“) 01.07. Bei
  Bayern, Nordrhein-Westfalen, Thüringen und Hamburg steht der Wortlaut des Gesetzes als Hinweis dabei.
- **Update der Datenbank:** Ein Update hatte am 19./20.11.2026 die gespeicherten Vorschläge umgestellt (Hamburg
  01.07. → 30.06., Bayern und Nordrhein-Westfalen 30.09. → 29.09., Thüringen 01.08. → 31.07.). Das nächste Update stellt
  sie zurück – aber nur, wo in einer Einrichtung dieses Bundeslands noch genau der umgestellte Wert (bei 6 Jahren)
  steht. Ein von Hand anders eingestellter Stichtag bleibt unverändert; weicht er vom Vorschlag ab, zeigt
  *Einstellungen → Kinder → Schulkinder* den Vorschlag mit **„übernehmen“** (das schaltet wie jede Stichtagsänderung
  die automatische Abmeldung aus). **Wer den Stichtag in den letzten Tagen von Hand geändert hat, prüft ihn bitte.**
- Quelle: Schulgesetze der Länder (Rechtsprüfung vom 19.11.2026; Wortlaut HmbSG § 38 Abs. 1 und ThürSchulG § 18 Abs. 1
  am 20.11.2026 über die konsolidierte Fassung bei lexaris.de geprüft) und die Entscheidung vom 20.11.2026 für
  Baden-Württemberg. Keine Rechtsberatung.
- Schulstart ist immer der 1. September. Ein von Hand eingetragener „voraussichtlicher Schulstart“
  (z. B. bei Zurückstellung) hat Vorrang.
- In der Kinderakte steht der „voraussichtliche Schulstart“ schon beim Anlegen da, sobald das Geburtsdatum
  eingetragen ist („automatisch nach Stichtag“). Ändern („Ändern“, zurück mit „Wieder automatisch“) können ihn nur
  Leitung und Träger; für alle anderen ist er nur zu lesen. Ein automatischer Schulstart folgt späteren Änderungen
  von Stichtag oder Geburtsdatum.
- Ab 1. März zeigt die Belegung die Liste **„Schulkinder zum 1.9.“**, damit du Zurückstellungen rechtzeitig
  einträgst.

### Automatische Abmeldung der Schulkinder

- Der Schalter „Schulkinder automatisch abmelden“ ist **voreingestellt aus**. Nur der Träger schaltet ihn pro
  Einrichtung ein.
- Beim Einschalten zeigt die App, welche Kinder **sofort** abgemeldet werden (Schulstart schon erreicht), und
  bei jedem Kind, **ab welchem Tag seine Akte gelöscht werden darf**. Erst nach deiner Bestätigung wird eingeschaltet
  und abgemeldet.
- Danach bekommen alle Schulkinder am 1. September den Austritt 31. August und kommen ins Archiv.
  Ab dann läuft die Löschfrist (siehe Abschnitt 8).
- **Nicht abgemeldet** werden Kinder mit späterem, von Hand eingetragenem Schulstart, Kinder, die erst am oder
  nach ihrem Schulstart aufgenommen **oder hierher verschoben** wurden (sonst läge der Austritt vor ihrem ersten Tag
  hier – das gilt auch, wenn der Schalter erst später eingeschaltet wird), und Kinder, die in einer Gruppe „für
  Schulkinder“ sind oder dorthin
  wechseln. Diese meldest du bei Bedarf von Hand ab. Der Knopf in der Liste „Schulkinder zum 1.9.“ meldet zum Tag
  vor dem Schulstart ab („zum 31.08. abmelden“). Beginnt die Akte erst danach (Kind später aufgenommen oder hierher
  verschoben), steht dort statt des Knopfs „Abmeldetag in der Akte eintragen“.
- **Schulkinder-Gruppen (z. B. Hort):** Der Träger kennzeichnet sie in der Gruppenverwaltung. Beim Wechsel in
  eine solche Gruppe musst du bestätigen, dass ein weiterer Betreuungsvertrag abgeschlossen wurde. Der
  Betreuungsvertrag ist danach „nicht bestätigt“, bis der neue Vertrag hochgeladen ist.
- **Der Schalter schaltet sich von selbst aus**, wenn der Stichtag geändert wird, wenn einer Gruppe das
  Kennzeichen „für Schulkinder“ genommen oder eine solche Gruppe gelöscht wird. Die App weist darauf hin. Prüfe
  dann die Liste und schalte wieder ein.

Solange der Schalter eingeschaltet ist, schützt die App davor, dass ein einzelnes Kind unbemerkt abgemeldet
wird:

- **Einzelne Änderungen werden abgelehnt**, wenn das Kind dadurch beim nächsten täglichen Lauf sofort
  abgemeldet würde. Beispiele: Du löschst einen späteren voraussichtlichen Schulstart, änderst das
  Geburtsdatum oder den Eintritt, legst ein Kind an, dessen Schulstart schon erreicht ist, machst aus einer
  Vormerkung einen Vertrag oder löschst den geplanten Wechsel in eine Gruppe „für Schulkinder“. Die App sagt
  dann, was zu tun ist: einen späteren voraussichtlichen Schulstart eintragen oder die automatische Abmeldung
  ausschalten. Soll das Kind wirklich gehen, melde es von Hand ab.
- **Verschieben in eine Einrichtung, die automatisch abmeldet,** geht auch, wenn der Schulstart schon erreicht ist. Die
  automatische Abmeldung dort nimmt das Kind dann nicht mit: Die Leitung trägt seinen Austritt von Hand ein, wenn es geht.
- **Abmeldung zurücknehmen:** Ist der Schulstart des Kindes schon erreicht, fragt die App nach einem neuen
  voraussichtlichen Schulstart in der Zukunft. Sonst würde das Kind gleich wieder abgemeldet. Ist der Schalter
  ausgeschaltet, nimmst du die Abmeldung ohne diese Angabe zurück.

Bundesland und Stichtag: siehe Abschnitt 10.

## 10. Bundesland und Feiertage

- **Wer stellt es ein:** Nur der Träger, unter *Einstellungen → Einrichtung → Einrichtungen*. Beim Anlegen einer Einrichtung wählt er
  das Bundesland (voreingestellt: Baden-Württemberg); alle bestehenden Einrichtungen sind Baden-Württemberg. Die
  Leitung sieht die Feiertage ihres Bundeslands, kann es aber nicht ändern. Für Bayern gibt es das Häkchen
  „Mariä Himmelfahrt ist hier Feiertag“ (nicht in allen bayerischen Gemeinden ein Feiertag).
- **Was sich danach richtet:** Die gesetzlichen Feiertage in Dienstplan, Kalendern, Sollstunden, Stundenkonten und
  Urlaubstagen. Für einen Mitarbeiter gelten die Feiertage der **Stammeinrichtung**, im Plan einer Einrichtung die
  Feiertage dieser Einrichtung.
- **Rückwirkend:** Ein anderes Bundesland (oder das Bayern-Häkchen) gilt sofort für **alle Tage, auch für
  vergangene Monate**. Sollstunden, Stundenkonten und Urlaubstage können sich dadurch ändern. Die App warnt und
  speichert erst nach deiner Bestätigung. Dasselbe gilt, wenn ein Mitarbeiter in eine Einrichtung in einem anderen
  Bundesland verschoben wird.
- **Schließzeiten werden für neue Arbeitstage automatisch ergänzt:** Wird durch die Änderung ein Tag in einer schon
  eingetragenen Schließzeit zum Arbeitstag (z. B. Mariä Himmelfahrt nach dem Abhaken des Bayern-Häkchens), trägt die
  App dort für die Mitarbeiter der Einrichtung die Schließzeit nach (bei „Urlaub“ zählt der Tag als Urlaubstag).
  Schon vorhandene Einträge an diesem Tag bleiben unverändert. Wird ein Tag zum Feiertag, kostet er keinen
  Urlaubstag mehr; dafür musst du nichts tun.
- **Örtliche und einmalige Feiertage** (z. B. Fronleichnam in einzelnen Gemeinden in Sachsen und Thüringen, das
  Augsburger Friedensfest, einmalige Sonderfeiertage) berechnet die App nicht. Trage sie als Schließzeit ein.
  Ostersonntag und Pfingstsonntag werden nicht geführt, weil sie immer auf einen Sonntag fallen.
- **Stichtag für Schulkinder:** Eine neu angelegte Einrichtung bekommt den Stichtag ihres Bundeslands. Ändert der
  Träger das Bundesland, bleibt der eingestellte Stichtag unverändert. Weicht er vom Stichtag des Bundeslands ab,
  zeigt *Einstellungen → Kinder → Schulkinder* diesen mit dem Knopf **„übernehmen“**. Das ist eine normale
  Stichtagsänderung und schaltet die automatische Abmeldung der Schulkinder aus (siehe Abschnitt 9). Die
  Stichtage stehen im Stand 20.11.2026 (Stichtag = letzter Geburtstag, der noch dazugehört, siehe Abschnitt 9); prüfe
  sie bei Änderungen des Schulgesetzes.

## 11. Anwesenheit der Kinder

Der Bereich *Kinder → Heute* zeigt die **Anwesenheit** (die Wochenübersicht ist ein eigener Bereich daneben). Er
öffnet die Tagesliste von heute. Oben steht nur
eine schmale Leiste: mit **„Tag“**/**„Monat“** wechselst du zur Monatsübersicht, mit den Pfeilen, dem Datum und
**„Heute“** den Tag. Darunter steht eine Zeile mit den Zahlen als kleine Kästchen (große Zahl, kleines Wort) in zwei
Gruppen: **Anwesenheit** mit „Da“ (grün), „Noch nicht da“ (grau), „Abwesend“ (orange) und „Abgeholt“ (blau, sobald ein
Kind abgeholt ist), daneben – hinter dem Besteck-Zeichen – **Essen** mit jedem Essen des Tages nach Uhrzeit, z. B.
„Snack 8“ und „Mittagessen 10“. Eine 0 ist blass grau. Am Handy und am hochkant gehaltenen Tablet stehen die zwei
Gruppen untereinander. Ein Tipp auf die Zeile klappt die genauen Zahlen und den Kasten „Essen heute“ auf; das Gerät
merkt sich, ob er auf- oder zugeklappt ist (anfangs zu). Direkt darunter beginnt die Liste der Kinder.

### Ein- und Ausstempeln am Tablet

- Am Tablet stempelt jede aufgeschlossene Person die Kinder ein und aus – auch wer kein eigenes Konto hat und
  Aushilfen an ihren Einsatztagen. Leitung und Träger können das auf jedem Gerät. Mit dem eigenen
  Mitarbeiterkonto (Handy, privater PC) gibt es die Anwesenheit nicht.
- Die Liste zeigt immer **alle** Kinder der Einrichtung. Bei Kindern einer **fremden Gruppe** geht für
  Mitarbeiter mit Gruppe nur Kommen, Gehen und Abholer ankündigen (siehe Abschnitt 12).
- Aufgeklappt (Tipp auf die Zahlenzeile) steht, wie viele Kinder da, abgeholt, abwesend und noch nicht da sind,
  darunter der Kasten **„Essen heute“** (siehe „Essen“ unten). Die Liste ist nach Gruppen geordnet (Kinder ohne Gruppe am Ende); wie sie
  aussieht, steht unter „Die Liste am Bildschirm“.
- **„Kommt“**: Uhrzeit (vorgeschlagen ist jetzt) und **geplante Abholzeit** (Pflicht). Vorgeschlagen wird das
  Ende der Betreuungszeit aus der Betreuungsform des Kindes. Ist unter *Einstellungen → Kinder → Anwesenheit & Essen* „Bringperson
  erfassen“ an, fragt der Dialog zusätzlich, wer das Kind gebracht hat. Ein Kind, das schon abgeholt wurde, kann
  am selben Tag noch einmal kommen (z. B. nach einem Arzttermin).
- **„Geht“**: Uhrzeit (nicht vor der Ankunft) und **wer abholt**. Zur Auswahl stehen die Bezugspersonen mit
  „darf abholen“ und die Personen, die für diesen Tag angekündigt sind. Ist eine angekündigte Person zugleich
  Bezugsperson mit „darf abholen“, steht sie nur einmal da, als Bezugsperson mit dem Zusatz „(angekündigt)“ (siehe
  „Angekündigte Abholer“). Personen mit Umgangsverbot stehen nie in der Auswahl; hat das Kind ein Umgangsverbot,
  zeigt der Dialog den Hinweis aus der Akte in Rot.
- Holt jemand ab, der weder in der Akte steht noch angekündigt ist, tippst du auf **„Andere Person“**, gibst
  den Namen ein und – wenn es eine gab – mit wem das abgesprochen ist (**„Rücksprache mit“**, z. B. „Mama,
  telefonisch“). Der Name einer Person mit Umgangsverbot wird abgewiesen. Steht die Person in der Akte, aber ohne
  „darf abholen“, zeigt der Dialog vor dem Speichern einen gelben Hinweis: dann bitte nur nach Rücksprache mit den
  Sorgeberechtigten. In der Tagesliste, im Druck und im Verlauf steht danach „Name (nicht hinterlegt)“, so sieht man
  auch später, dass die Person nicht eingetragen war. Die „Rücksprache mit“ steht in der Tagesliste klein unter dem
  Aufenthalt, beim „Zeiten korrigieren“, im Verlauf und im Druck unter Info. Auch beim „Zeiten korrigieren“ kannst
  du „Andere Person“ wählen.
- **Abholzeit überschritten**: Ist ein Kind 15 Minuten nach seiner geplanten Abholzeit noch da, wird seine Zeile
  rot – auch wenn die Liste die ganze Zeit offen ist (die Markierung folgt der Uhr des Geräts, jede Minute).
  Einträge anderer Geräte erscheinen erst nach dem nächsten eigenen Eintrag oder beim Öffnen der Liste; die Liste
  fragt nicht selbst beim Server nach, damit sich das Tablet nach der Sperrzeit sperrt.
- **Nicht ausgestempelt**: Wurde ein Kind an einem der letzten 14 Tage nicht ausgestempelt, steht oben über der Liste
  (immer sichtbar, auch bei zugeklappten Zahlen) eine schmale gelbe Zeile je Tag mit dem Knopf **„Zum Tag“**. Dort trägst du die Abholung über **„Zeiten korrigieren“** (Stift am Aufenthalt) nach.

### Angekündigte Abholer

Holt heute jemand anderes ab (z. B. die Oma), trägst du ihn mit **„Abholer ankündigen“** ein und freiwillig
„angekündigt von“ (z. B. „Mama, telefonisch“). Die Person gilt nur für diesen Tag, steht beim Kind
(„Abholer heute: …“) und kann beim Gehen gewählt werden. Im selben Dialog kannst du sie wieder entfernen.

- Oben stehen die **„Abholberechtigten Personen“**: alle Bezugspersonen des Kindes mit „darf abholen“ – dieselben,
  die auch „Geht“ anbietet. Wer die Akte des Kindes sehen darf, sieht dazu die Beziehung, z. B. „Oma Erika
  (Großmutter)“; am Tablet bei einem Kind einer Gruppe ohne Leserecht steht nur der Name. Eine Person antippen,
  freiwillig „angekündigt von“ ausfüllen, speichern. Wer heute schon angekündigt ist, ist ausgegraut; dieselbe
  Person (gleicher Name, auch eingetippt) lässt sich für denselben Tag nicht ein zweites Mal ankündigen.
- Darunter kannst du wie bisher **eine andere Person mit Namen** eintragen. Steht der Name in der Akte, aber ohne
  „darf abholen“, zeigt der Dialog vor dem Speichern denselben gelben Hinweis wie bei „Geht“.
- Personen mit Umgangsverbot stehen nie in der Liste; ihr Name wird auch eingetippt abgewiesen.
- Gespeichert wird bei der Ankündigung nur der **Name** (wie bisher, ohne Verweis auf die Akte). Ist die
  angekündigte Person eine Bezugsperson mit „darf abholen“, bietet „Geht“ sie nur einmal an, als Bezugsperson mit
  dem Zusatz „angekündigt“; wird sie dort gewählt, merkt sich der Aufenthalt die Bezugsperson aus der Akte.
- Wer ankündigen darf, ist unverändert: jede Person mit Anwesenheit, am Tablet auch bei Kindern fremder Gruppen;
  „Nur Kinderzahlen“ sieht weder Liste noch Dialog.

### Abwesenheiten

**„Abwesend“** gibt es für ein Kind, das an dem Tag noch nicht da war: krank, Urlaub oder entschuldigt, mit **„Von“**
und **„Bis einschließlich“**. Beide stehen anfangs auf dem Tag, der in der Liste offen ist (ein Tag); „Bis“ geht mit,
solange es derselbe Tag ist. „Von“ darf nicht vor dem offenen Tag liegen, aber beliebig später – so lässt sich ein
angekündigter Urlaub (z. B. 20.07.–31.07.) schon heute eintragen; „Bis“ nicht vor „Von“, höchstens 366 Tage auf einmal.
Für einen vergangenen Tag öffnest du diesen Tag in der Liste, wie bisher. Im Büro und am Tablet geht das gleich.
Eingetragen wird an Betreuungstagen, an denen das Kind nicht da war; Wochenenden, Feiertage und Schließtage werden
übersprungen, ebenso Tage, an denen schon dasselbe eingetragen ist. Danach steht, für wie viele Tage es eingetragen
wurde (oder dass nichts einzutragen war). Kommt ein abwesend eingetragenes Kind doch, ersetzt „Kommt“ die
Abwesenheit für diesen Tag. Ist an einem vergangenen Betreuungstag nichts eingetragen, gilt das Kind als
unentschuldigt (–) – aber erst ab dem Tag, der unter *Einstellungen → Kinder → Anwesenheit & Essen* bei **„Anwesenheit erfasst ab“**
steht (der erste Eintrag setzt ihn von selbst; Tage davor bleiben leer und zählen nicht).

### Essen

- **Welche Essen es gibt**, legen Leitung und Träger unter *Einstellungen → Kinder → Anwesenheit & Essen* im Block **„Essen“** fest,
  je Einrichtung: Name (z. B. „Frühstück“, „Vesper“; höchstens 40 Zeichen, nicht doppelt) und Uhrzeit, höchstens
  8 Essen. Voreingestellt sind Snack 9:30 und Mittagessen 12:00. Es darf auch kein Essen geben; dann zeigen Liste
  und Druck keine Essensspalten und keinen Essenskasten.
- **„Ändern“** (Name, Uhrzeit), **„Entfernen“** und **„Essen hinzufügen“** fragen nach **„gilt ab“** (voreingestellt
  heute, frühestens heute). **Vergangene Tage ändern sich nie**: Tage davor behalten die Essen mit Name und Uhrzeit
  von damals, dort wird weiter nach der alten Uhrzeit gezählt, und alle Häkchen bleiben. Ein entferntes Essen
  ist an früheren Tagen weiter mit seinen Häkchen zu sehen.
- Änderungen ab heute oder einem späteren Tag stehen unter **„Geplante und heutige Änderungen“** („ab 01.11.:
  Mittagessen 12:15“, „ab 01.11.: Vesper entfällt“, eine Änderung von heute als „ab heute: …“). Mit
  **„Zurücknehmen“** nimmst du eine davon wieder zurück, auch eine von heute: Nimmst du z. B. „ab heute: Vesper
  entfällt“ zurück, ist Vesper heute wieder da, mit den Häkchen von heute. Ein Essen, das erst heute oder später
  beginnen sollte, ist dann ganz weg; bei einem Essen ab heute gehen dabei die Häkchen von heute verloren (das
  Fenster sagt das vorher). Auch beim Zurücknehmen gilt: kein Name doppelt, höchstens 8 Essen.
- **Zählen**: Ein Kind zählt für ein Essen, wenn es zu dessen Uhrzeit da ist oder laut geplanter Abholzeit da sein
  wird. Je Essen gibt es beim Kind ein Häkchen (nach Uhrzeit geordnet); ein Tipp ändert das für den Tag von Hand
  (z. B. „isst heute nicht mit“, dann steht „(von Hand)“ daneben), der Pfeil daneben stellt **„Wieder automatisch
  zählen“** ein.
- **Kasten „Essen heute“** über der Liste, aufgeklappt über die Zahlenzeile (an einem anderen Tag „Essen am 14.10.2026“): je Essen die Zahl der
  Kinder („Snack 9:30: 12 · Mittagessen 12:00: 15“), darunter eine kleine Tabelle je Gruppe: **Kinder da** (da
  oder heute schon abgeholt) und je Essen, wie viele mitessen und wie viele Kinder der Gruppe nicht (z. B. „10 · 2
  nicht“; mitgezählt sind alle Kinder der Liste, auch abwesende und noch nicht gekommene). Kinder ohne Gruppe
  stehen als „ohne Gruppe“, die letzte Zeile ist **„Gesamt“**. Es stehen nur Zahlen da, keine Namen.
- Jeder Tag zeigt die Essen, die **an diesem Tag** galten. So ist auch später nachvollziehbar, welches Kind zu
  welchem Essen da war und ob automatisch oder von Hand gezählt. Im Verlauf steht bei einem Häkchen der Name des
  Essens von damals.

### Die Liste am Bildschirm

- **Eine Zeile je Kind**, farbig nach dem Stand: **grün** da, **grau** abgeholt, **blau** abwesend, **gelb**
  unentschuldigt, **weiß** noch nicht da, **rot** Abholzeit überschritten. In der Zeile stehen Name, Stand, geplante
  Abholzeit, die gezählten Essen und kleine Hinweise (Allergie, Medikamente, „kein Insektenschutz“, Notiz vorhanden,
  geändert).
  Hat ein Kind ein **Kontaktverbot**, steht das in seiner Zeile immer in Rot, in jeder Farbe der Zeile.
- **„Kommt“** und **„Geht“** stehen rechts in der Zeile; du brauchst die Zeile dafür nicht zu öffnen.
- **Antippen** der Zeile öffnet alles zum Kind: Aufenthalte mit den Zeiten, **Abholzeit**, die **Essen**, die
  **Infospalte** (die **Allergien und Unverträglichkeiten**, die **Gesundheitshinweise** und die **Medikamente** aus der Akte, bei „nein“ zum
  Insektenschutz **„kein Insektenschutz“**, und das Feld **„Was ist heute passiert“** für kurze Notizen über den Tag,
  z. B. „hingefallen, Knie gekühlt“, damit sie beim Abholen weitergegeben werden), den **Verlauf** sowie
  **„Abwesend“** und **„Abholer ankündigen“**. Du kannst mehrere Zeilen gleichzeitig öffnen; beim Neuladen der Seite sind sie wieder zu. Andere
  Inhalte der Akte und vertrauliche Dokumente erscheinen hier nie.
- **Gruppen einklappen**: Ein Tipp auf die Gruppenüberschrift klappt die Gruppe ein oder aus. Das merkt sich das
  Gerät. Eine eingeklappte Gruppe zeigt ihre **überfälligen Kinder** (Abholzeit überschritten) weiter an, und die
  Überschrift warnt in Rot, z. B. **„2 überfällig“** und **„Kontaktverbot“**, wenn ein Kind der Gruppe ein
  Kontaktverbot hat.

### Monatsübersicht

Pro Gruppe eine Tabelle mit einer Zeile je Kind: ✓ da, K krank, U Urlaub, E entschuldigt, – unentschuldigt.
Grau sind Wochenenden, Feiertage und Schließtage; schraffiert sind Tage, an denen das Kind nicht in dieser Gruppe
(oder noch nicht bzw. nicht mehr in der Kita) war. Rechts stehen die Summen und eine **Bemerkung** pro Kind und
Monat. Ein Tipp auf eine Tageszahl öffnet diesen Tag.

### Drucken im Büro

Tagesliste und Monatsübersicht drucken Leitung und Träger im Büro mit **„Drucken“** (A4 quer, als Ausdruck oder
PDF). Der Ausdruck der Tagesliste hat je Essen eine Spalte mit ✓, darüber stehen unter „Essen am ‹Datum›“
dieselbe Gesamtzahl je Essen und dieselbe Tabelle je Gruppe wie im Kasten „Essen heute“, in der Infospalte auch
„kein Insektenschutz“. Am Tablet gibt es keine Druck-Knöpfe; dort ist die Liste jederzeit am Bildschirm zu sehen
(z. B. bei einer Räumung).

### Ändern und Verlauf

Alle Angaben lassen sich ändern, auch an älteren Tagen: Zeiten und Abholperson über den Stift am Aufenthalt
(ein versehentlich gestempelter Aufenthalt lässt sich dort auch löschen), die geplante Abholzeit und die Notiz
in der geöffneten Zeile. Jede Änderung wird mit Person und Uhrzeit festgehalten. Ein kleines Verlaufs-Symbol in der
Zeile zeigt, dass ein Eintrag geändert wurde; in der geöffneten Zeile zeigt ein Tipp darauf den Verlauf.

### Nur Kinderzahlen („Kinder heute“)

Für Personen, die nur wissen müssen, **wie viele** Kinder da sind und mitessen – z. B. die Hauswirtschaftskraft –, gibt
es bei der Person die Einstellung **„Nur Kinderzahlen (keine Namen, keine Akten)“** (*Mitarbeitende → Name → Reiter
„Zugang“*). Sie geht mit und ohne eigenes Konto.

- **Wer sie setzt:** wie beim Recht „Kinder: eintragen und Akten ändern“ – die Leitung für Mitarbeiter ihrer Einrichtung
  (mit Mitarbeiter-Konto oder ohne Konto), der Träger für alle. Bei einer Gruppenleitung sieht die Leitung den Stand,
  ändern kann ihn nur der Träger. Für Personen mit (aktivem) Leitungs- oder Träger-Konto gibt es die Einstellung nicht,
  und war sie schon gesetzt, bevor die Person ein solches Konto bekam, wirkt sie nicht – auch nicht, wenn die Person in
  einer anderen Einrichtung aushilft. Ist das Konto der Person **deaktiviert**, gilt sie wie eine Person ohne Konto (so
  behandelt sie auch das Tablet): Dann gibt es das Häkchen, und es wirkt.
- **Was sie bewirkt:** Die Person sieht **keine Kinder** – am Tablet nicht und mit dem eigenen Konto (Handy, Büro) auch
  nicht: keine Liste, keine Akten, keine Bögen, keine Dokumente der Kinder, keine Anwesenheit, keine Wochenübersicht und
  keine Gruppenbücher, keine Geburtstage mit Namen, keine Erinnerungen, keine Vormerkungen, keine Infogespräche, keine
  Unfallberichte, unter *Einstellungen → Was noch fehlt* keine Kinder. Die Einstellung geht vor der Rolle und vor den
  Ausnahmen der Person (Abschnitt 28). Stempeln, der Dienstplan, „Zu unterschreiben“, ihre eigenen Sachen, Wissen,
  Notizen und Kontakte bleiben wie bisher.
- **Was bleibt:** die namenlosen automatischen Einträge in Dienstplan und Kalender wie „Kindergeburtstag (Bären)“ oder
  „Eingewöhnung (Bären)“ – sie nennen nur Gruppe und Anzahl, nie ein Kind, und stehen für alle da (auch am gesperrten
  Tablet).
- **Was außerdem wegfällt:** Zur Sicherheit nimmt die Einstellung auch Rechte, die nicht nur Kinder betreffen: mit
  „Infogespräche & Hospitationen: führen“ auch das Führen von Hospitationen und Bewerbungen (ansehen bleibt), mit
  „Unfälle verwalten“ auch die Unfallanzeigen der Mitarbeiter und mit „Bögen: verwalten“ alle Bogen-Vorlagen (auch die
  für Mitarbeitergespräche und Hospitationen). Braucht die Person eines davon, geht das nur ohne „Nur Kinderzahlen“.
- **Am Tablet:** Unter **„Kinder“** tippt die Person wie alle ihren Namen an und gibt die PIN ein. Statt der Kinder öffnet
  sich dann die Seite **„Kinder heute“** mit Zahlen ohne Namen:
  - **Da**, **Noch nicht da**, **Abwesend** und **Abgeholt** – dieselben Zahlen und dieselben Kästchen wie in der
    Zahlenzeile der Anwesenheit, nur größer („Abgeholt“ steht hier immer da, auch mit 0);
  - **Essen heute:** je Essen mit Uhrzeit, wie viele Kinder mitessen – gezählt wie in der Anwesenheit (zur Uhrzeit da
    oder von Hand angehakt, siehe „Essen“);
  - hat die Einrichtung mehr als eine Gruppe, darunter dieselben Zahlen **je Gruppe** (Kinder ohne Gruppe als „ohne
    Gruppe“) und **Gesamt**.

  Die Seite zeigt nur heute und aktualisiert sich jede Minute von selbst (oder mit **„Aktualisieren“**). Das
  Aktualisieren zählt nicht als Bedienung: Ohne Antippen sperrt sich das Tablet nach der Sperrzeit wie sonst auch.
- Andere Kinderseiten öffnen sich für die Person nicht (das Tablet führt zurück zu „Kinder heute“), und der Server gibt
  ihr bei jeder Anfrage zu Kindern keine Daten. Wer die Einstellung nicht hat, sieht „Kinder heute“ nicht, sondern wie
  bisher die Anwesenheit.
- Ausschalten wirkt sofort: Beim nächsten Aufschließen bzw. der nächsten Anfrage hat die Person wieder die Kinder-Rechte
  ihrer Rolle.

## 12. Wochenübersicht und Gruppenbücher

Jede Gruppe hat ihr eigenes **Gruppenbuch**: die Wochenübersicht und die Kinderakten ihrer Kinder (Liste, Akte,
Geburtstage, Dokumente, „Offen“).

### Die Wochenübersicht

- **„Wochenübersicht“** ist ein eigener Bereich auf der Seite *Kinder*, gleich nach „Heute“: am Tablet nach dem
  Aufschließen, für Leitung und Träger auf jedem Gerät. Alte Links auf den früheren Reiter unter „Heute“ öffnen ihn.
- Oben stehen Kalenderwoche und Tage („KW 43 · 19.–23.10.2026“). Mit den Pfeilen und **„Diese Woche“** wechselst
  du die Woche, mit der Auswahl daneben die Gruppe (nur, wenn du mehr als eine Gruppe sehen darfst). Geöffnet wird
  die eigene Gruppe.
- Es gibt ein Feld **„Wochenthema / geplant“** für die Woche und für Montag bis Freitag je ein Feld **„Was haben
  wir gemacht“**. Feiertage und Schließtage sind grau und beschriftet; eintragen kannst du dort trotzdem.
- Gespeichert wird, sobald du ein Feld verlässt (oder mit **„Speichern“** darunter). Eintragen geht auch für
  vergangene Wochen.
- Unter jedem Feld steht, wer es zuletzt geändert hat und wann. Ein Tipp darauf zeigt den ganzen **Verlauf**
  (vorher → nachher, wer, wann) – auch mit dem Namen der Person, die das Tablet aufgeschlossen hat, wenn sie kein
  eigenes Konto hat.
- Wird eine Gruppe gelöscht, werden ihre Wochenübersichten mit gelöscht.

### Wer was sieht

| Person | Gruppenbücher |
|---|---|
| Leitung und Träger (jedes Gerät), Mitarbeiter ohne Gruppe, Aushilfen | alle Gruppen, sehen und eintragen (im Rahmen ihrer bisherigen Rechte) |
| Mitarbeiter mit Gruppe (am Tablet) | die **eigene Gruppe** sehen und eintragen; **freigeschaltete Gruppen** nur lesen; alle anderen Gruppen sehen sie nicht |

- Die eigene Gruppe ist die Gruppe aus dem Mitarbeiter-Eintrag in der Stammeinrichtung.
- **Nur lesen** heißt: Wochenübersicht und Kinderakten ansehen, aber nichts eintragen oder ändern – auch nicht mit
  dem Recht „eintragen und Akten ändern“. Vertrauliche Dokumente öffnet die Person dort nur, wenn sie das in der eigenen Gruppe
  auch dürfte. Die Wochenübersicht zeigt dann oben „Nur lesen“.
- Kinder ohne Gruppe sieht jeder.

### Freischalten (Einstellungen)

- Welche anderen Gruppen eine Gruppe zusätzlich **lesen** darf, legt die Leitung unter *Einstellungen → Gruppen →
  ‹Gruppe› → Darf zusätzlich lesen* fest. Der Träger hat denselben Block auf der Seite jeder Gruppe (für die gerade
  gewählte Einrichtung) und außerdem *Einstellungen → Einrichtung → Einrichtungen* bei den Gruppen jeder Einrichtung.
  Überall gilt: „Darf zusätzlich lesen:“ mit einem Häkchen je andere Gruppe. Voreingestellt ist keine.
- Das gilt nur in eine Richtung: Darf die Gruppe A die Gruppe B lesen, darf B deshalb noch nicht A lesen.
- Änderungen wirken sofort, auch an einem gerade aufgeschlossenen Tablet.

### Gruppenfarben (Kalender & Urlaub)

Leitung und Träger geben jeder Gruppe unter *Einstellungen → Gruppen → ‹Gruppe› → Gruppenfarben* eine helle Farbe (für die gerade
gewählte Einrichtung; voreingestellt ist „keine Farbe“). Im Jahreskalender (**Kalender & Urlaub**), in „Mein
Kalender“ und im Ausdruck des Jahreskalenders stehen die Mitarbeiter dann nach Gruppen sortiert (in der Reihenfolge
der Gruppen, Mitarbeiter ohne Gruppe am Ende), ihr Name hat die Farbe ihrer Stammgruppe, und über dem Kalender
steht eine kleine Legende der Gruppenfarben. Mitarbeiter ohne Gruppe und Gruppen ohne Farbe bleiben weiß. Die
Gruppenfarben sind heller als die Farben, mit denen der Kalender Abwesenheiten zeigt (z. B. das kräftige Blau der
Fortbildung), damit man Name und Abwesenheit nicht verwechselt. Zur Wahl stehen Gelb, Orange, Rosa, Pink, Lila,
Hellbraun, Türkis und Grau – Blau, Grün und Rot gibt es bewusst nicht. Gruppen, die früher „Blau“ hatten, sind nach
dem Update hellbraun.

### Reihenfolge der Gruppen

Die Gruppen stehen zuerst in der Reihenfolge, in der sie angelegt wurden. **Nur der Träger** ändert sie unter
*Einstellungen → Gruppen* nach **Reihenfolge ändern** mit den Pfeilen **nach oben / nach unten** neben jeder Gruppe (für die gerade gewählte
Einrichtung). Dienstplan, Belegung, Anwesenheit und der Jahreskalender (Kalender & Urlaub) zeigen die Gruppen danach in
dieser Reihenfolge. Die Leitung sieht die Reihenfolge, aber keine Pfeile.

### Kinder fremder Gruppen in der Anwesenheit

- Die Anwesenheitsliste zeigt weiter **alle** Kinder. Maßgeblich ist die Gruppe des Kindes **an dem Tag**.
- Bei einem Kind einer fremden Gruppe (auch einer nur freigeschalteten) gibt es nur **„Kommt“**, **„Geht“** und
  **„Abholer ankündigen“**. Allergien, Medikamente, die Notiz des Tages, die Zeiten, die geplante Abholzeit und die Häkchen
  der Essen sind zu sehen, aber nicht zu ändern; „Abwesend“ und „Zeiten korrigieren“ gibt es dort nicht.
- War das Kind in einem Abwesenheits-Zeitraum an einzelnen Tagen in einer anderen Gruppe, wird nichts eingetragen
  und ein Hinweis erscheint: Trag die Abwesenheit dann nur für die Tage in deiner Gruppe ein.
- Der Name eines fremden Kindes führt nur dann zur Akte, wenn dessen Gruppe freigeschaltet ist (dann nur lesen).
- In der Monatsübersicht stehen alle Kinder; die **Bemerkung** kann nur die eigene Gruppe ändern.

### Drucken

Leitung und Träger drucken die Woche einer Gruppe im Büro mit **„Drucken“** (A4 quer: Einrichtung, Gruppe,
Kalenderwoche, Wochenthema und Montag bis Freitag nebeneinander, als Ausdruck oder PDF). Am Tablet gibt es keine
Druck-Knöpfe.

## 13. Öffnungszeiten und Pflichtdienste

Leitung und Träger stellen beides unter Einstellungen ein, jeweils für die Einrichtung, in der sie gerade arbeiten.

- **Öffnungszeiten:** Unter *Einstellungen → Einrichtung → Öffnungszeiten der Einrichtung* trägst du für Montag bis Freitag
  Öffnung und Schließung ein oder hakst „geschlossen“ an. Die Schließung muss nach der Öffnung liegen. Ein Tag ohne
  Eintrag gilt als „nicht eingetragen“: Dafür gibt es keine neue Warnung. Samstag und Sonntag lassen sich nicht eintragen; am Wochenende wird nie gewarnt.
- **Mindestzahlen:** „Mindestens zur Öffnung“ und „Mindestens bis zur Schließung“ (1 bis 20, voreingestellt 1).
- **Eigene Zeiten einer Gruppe:** Unter *Einstellungen → Gruppen → ‹Gruppe›* steht „Eigene Öffnungszeiten“ mit
  derselben Tabelle. Leer heißt: Es gelten die Zeiten der Einrichtung, die Gruppe hat dann keine
  eigene Warnung. Mit **„Eigene Zeiten entfernen“** fällt die Gruppe wieder auf die Einrichtung zurück. Hat eine
  Gruppe eigene Zeiten, prüft die Warnung der Gruppe nur die Dienste dieser Gruppe (eigene Gruppe des Dienstes,
  sonst die Stammgruppe des Mitarbeiters).
- **Anzeige im Dienstplan:** Im Kopf jedes Tages steht klein die Öffnungszeit („7:00–16:30“ oder „geschlossen“).
  Eigene Zeiten einer Gruppe stehen klein in deren Spalte „anwesend“. An Feiertagen und Schließtagen steht keine Öffnungszeit.
- **Rand-Warnung:** Zur Öffnung zählen Dienste, die als Betreuungskraft zählen (Dienste wie „HK Haushaltskraft“ zählen nicht), und die spätestens zur Öffnung beginnen und nach der Öffnung enden. Bis
  zur Schließung zählen Dienste, die vor der Schließung beginnen und frühestens zur Schließung enden. Sind es
  weniger als die Mindestzahl, steht im Dienstplan zum Beispiel „7:00 Öffnung: niemand eingeplant“ oder
  „16:30 Schließung: 1 von 2 eingeplant“ (bei einer Gruppe mit dem Gruppennamen davor). Für die Einrichtung zählen alle
  Dienste des Plans, auch von Aushilfen. Nicht geprüft werden Wochenenden, Feiertage, Schließtage, nicht eingetragene
  Tage und „geschlossen“.
- **„Betreuung nur bis“ (Betreuung endet vor der Schließung):** In derselben Tabelle hat jeder Wochentag die Spalte
  **„Betreuung nur bis“** (leer = Betreuung bis zur Schließung), z. B. offen 7:00–17:00, Betreuung bis 16:30. Die Zeit
  muss nach der Öffnung und vor der Schließung liegen („„Betreuung nur bis“ muss nach der Öffnung und vor der Schließung
  liegen.“); genau die Schließung gilt als leer und wird leer gespeichert. An einem „geschlossen“-Tag ist das Feld
  gesperrt (und wird nicht gespeichert); ohne Öffnung und Schließung geht es nicht. Sobald eine Zeit eingetragen ist,
  erscheint darunter **„gilt von … bis …“** (beide Daten freiwillig: ohne „von“ gilt es schon immer, ohne „bis“ bis zum
  Entfernen; „bis“ darf nicht vor „von“ liegen). Außerhalb dieses Zeitraums gilt wieder die Schließung. Mit
  **„Betreuung bis entfernen“** und **„Speichern“** sind alle Zeiten und der Zeitraum weg (ebenso, wenn man alle Felder
  leert). Wie die Öffnungszeiten gilt die Einstellung rückwirkend für alle Tage; der Zeitraum wird je Tag geprüft.
  - **Was sich ändert:** Die Rand-Warnung am Ende zählt an solchen Tagen bis zum Betreuungsende statt bis zur
    Schließung (Dienste, die vor 16:30 beginnen und frühestens um 16:30 enden) und heißt dann z. B. **„16:30
    Betreuungsende: 1 von 2 eingeplant“**. Die Mindestbesetzung nach Uhrzeit (Personalschlüssel-Länder wie BW) prüft
    die Viertelstunden nur bis zum Betreuungsende. Der Vorlagen-Editor rechnet mit den Zeiten, die **heute** gelten
    (eine Vorlage hat kein Datum).
  - **Was gleich bleibt:** die Warnung zur Öffnung, die Pflichtdienste (eigene Uhrzeiten), der Personalschlüssel („an
    die Öffnungszeit angepasst“ rechnet mit Öffnung bis Schließung), die Tablet-Sperre außerhalb der Öffnungszeit, die
    Zeiterfassung („zu spät“ / „früher gegangen“ vergleichen mit den Diensten) und die Anwesenheit der Kinder.
  - **Anzeige:** Im Kopf des Tages steht an Tagen, an denen es gilt, unter „7:00–17:00“ eine zweite Zeile „Betreuung
    bis 16:30“ (im Ausdruck kurz „Betr. bis 16:30“, damit die Datumsspalte schmal bleibt); in der Tagesliste auf dem
    Handy „7:00–17:00, Betreuung bis 16:30“. In der schmalen Spalte „anwesend“ einer Gruppe mit eigenen Zeiten steht kurz
    „7:00–17:00, Betr. bis 16:30“ (ganz im Tooltip), am Bildschirm und im Ausdruck.
  - **Gruppen:** Eine Gruppe mit eigenen Zeiten hat ihre eigene Spalte „Betreuung nur bis“ und ihren eigenen Zeitraum;
    an ihren eigenen Tagen gilt nur das. **Sie übernimmt die „Betreuung nur bis“ der Einrichtung nicht** – endet die
    Betreuung dort auch früher, muss die Zeit bei der Gruppe (*Einstellungen → Gruppen → ‹Gruppe› → Eigene
    Öffnungszeiten*) eingetragen werden, sonst warnt die Gruppe weiter zu ihrer Schließung. Darauf weisen die Hinweise
    unter den Öffnungszeiten der Einrichtung (sobald es Gruppen gibt) und bei „Eigene Öffnungszeiten“ hin. Ohne eigene
    Zeiten gilt die der Einrichtung.
  - **Abgelaufen / noch nicht gültig:** Liegt „bis“ vor heute, bleiben die Zeiten in der Tabelle stehen, daneben steht
    „abgelaufen – gilt nicht mehr“; liegt „von“ nach heute, „gilt noch nicht“. Das Feld „bis“ nimmt kein Datum vor
    „von“ an.
  - **Ausblenden / „Zur Kenntnis genommen“:** Die Betreuungsende-Warnung ist dieselbe Warnung wie „bis zur Schließung“:
    Eine Regel blendet beide aus; sie heißt deshalb „Besetzung bis zur Schließung / zum Betreuungsende (…)“. Ein „Zur
    Kenntnis genommen“ erscheint wieder, weil sich die Uhrzeit ändert.
  - Technisch: Update 0161 (Spalte `care_until` der Öffnungszeiten, `care_from`/`care_to` bei Einrichtung und Gruppe;
    nichts ist vorbelegt).
- **Pflichtdienste je Wochentag:** Unter *Einstellungen → Dienstplan → Pflichtdienste* hat jeder Pflichtdienst die Knöpfe **Mo Di Mi Do Fr** (mindestens einer muss
  gewählt sein). Er wird nur an diesen Tagen geprüft; ist nicht jeder Tag gewählt, steht darunter z. B. „Mo–Do“.
  Bisherige Pflichtdienste gelten weiter an allen Werktagen. An einem als „geschlossen“ eingetragenen Tag wird kein
  Pflichtdienst geprüft (bei einer Gruppe: gilt „geschlossen“ der Gruppe, falls sie eigene Zeiten hat, sonst der
  Einrichtung).
- **Art eines Pflichtdienstes:** In der Spalte **„Art“** wählst du, wie gezählt wird:
  - **„Genau dieser Dienst“** (voreingestellt, alle bisherigen Pflichtdienste bleiben so): Es zählen die Dienste, die
    genau zum Beginn anfangen (und, wenn eingetragen, genau zum Ende aufhören). Die Warnung lautet z. B.
    „Frühdienst ab 7:00: 1× eingetragen (2 benötigt)“.
  - **„Zeitraum besetzt“**: Beginn **und Ende** sind Pflicht. Es zählen alle Betreuungskräfte, die im Haus sind, egal
    mit welchem Dienst – zu **jedem** Zeitpunkt von Beginn bis Ende müssen mindestens so viele da sein, wie die
    Mindestanzahl sagt. Wer 7:45–16:00 arbeitet, zählt also für einen Mittagsdienst 12:30–13:15. Eine Übergabe zählt
    durchgehend (A bis 13:00, B ab 13:00 = 1 Person). Nicht gezählt werden: Pausen (die Pause des Dienstes und
    zusätzliche Pausen), Codes mit Uhrzeit im Dienst (VZ, Büro, Arzt, Überstundenfrei, Fortbildung mit Uhrzeit), Homeoffice, Dienste, die nicht
    als Betreuungskraft zählen (z. B. „HK Haushaltskraft“), und Dienste während einer eingetragenen längeren
    Abwesenheit. Aushilfen aus anderen Einrichtungen zählen mit. Wer zwei Einträge gleichzeitig hat, zählt einmal. Bei
    einem Pflichtdienst einer Gruppe zählen nur die Dienste dieser Gruppe. Die Warnung nennt die geringste Zahl und die
    erste Zeit, in der es so wenige sind, z. B. „Mittagsdienst: 1 von 2 (12:50–13:15)“. Ausblenden, „Zur Kenntnis
    genommen“, Wochentage, „geschlossen“ und der Vorlagen-Editor funktionieren wie bei „Genau dieser Dienst“.
  - Neue Einrichtungen übernehmen die Art mit den Pflichtdiensten der ersten Einrichtung.
- **Rückwirkend:** Änderungen an Öffnungszeiten und Pflichtdiensten gelten für alle Tage, auch für vergangene Monate.
  Wer nichts einträgt, bekommt keine neuen Warnungen.

### Dienstplanvorlagen

- **Arbeitszeit je Person im Vorlagen-Editor:** Unter jedem Namen steht z. B. „Arbeitszeit 38:30 h von 39:00 h
  (−0:30)“: die Summe aller Tage der Vorlage gegen das Wochensoll laut Vertrag (der heute gültige Stundeneintrag),
  zusammengezählt wie im Stundenkonto aus den gerundeten Tagessolls (19:30 Std. an 4 Tagen = 4 × 4:53 = 19:32).
  Gezählt wird wie im Stundenkonto: beide Pausen (die des Dienstes und die zusätzliche „2. Pause“) gehen ab, VZ oder
  Büro im Dienst zählt nur einmal, Büro/VZ als ganzer Tag zählt das Tagessoll. Ein Wochentag (Mo–Fr), der laut Vertrag
  frei ist, zeigt in einem leeren Feld „frei“ (Soll 0); was dort eingetragen ist, zählt nicht, weil es beim Einsetzen
  übersprungen wird. Samstag und Sonntag zeigen kein „frei“ und zählen mit ihren Uhrzeiten. Plus ist grün, minus rot, mehr als 1 Std. Abweichung zusätzlich fett. Der
  Tooltip eines Feldes zeigt die Arbeitszeit dieses Tages, die Zeile „Gesamt“ unter dem Raster die Summe aller
  gezeigten Personen. Alles rechnet sofort mit, auch vor dem Speichern. Sichtbar ist das für alle, die Vorlagen
  bearbeiten dürfen („Dienstplan: bearbeiten“) – sie sehen die Stunden auch im Dienstplan. Am Kita-Tablet gibt es den
  Editor nicht.
- **Warnungen im Vorlagen-Editor:** Der Editor prüft jeden Wochentag der Vorlage mit denselben Regeln wie der
  Dienstplan (Öffnung, Schließung, Pflichtdienste; ohne Feiertage und Schließzeiten). Eine Vorlage für eine Gruppe
  bekommt nur die Warnungen ihrer Gruppe. Speichern geht immer. „Betreuung nur bis“ zählt so, wie es **heute** gilt
  (siehe Öffnungszeiten oben): Ein Zeitraum, der erst später beginnt, wird im Editor noch nicht berücksichtigt.
- **Einsetzen** (Wochenzeile „KW …“ → **„Vorlage einsetzen“** → Vorlage und Art wählen; Benutzerwunsch 2026-12-14):
  - **„Nur leere Felder füllen“** (Voreinstellung, wie bisher): ein Tag einer Person bekommt die Einträge der Vorlage
    nur, wenn an dem Tag noch nichts eingetragen ist.
  - **„Dienste ersetzen“** – für einen vollen Dienstplan, ohne vorher alles zu löschen: bei den Personen der Vorlage
    werden an jedem Tag, an dem die Vorlage für sie etwas hat, die Dienste des Tages (wie bei „Nur Dienste löschen“:
    Dienste, Sonderdienste, Pausen, VZ, Büro) durch die der Vorlage ersetzt. Genau wie bei einer Tagesvorlage (siehe
    unten, dieselbe Regel je Tag): bei einer Vorlage für eine Gruppe nur die Dienste, die für diese Gruppe zählen (ein
    Dienst für eine andere Gruppe bleibt; überschneidet er sich, bleibt die Person an dem Tag unverändert); Arzt,
    Termine und andere Abwesenheiten mit Uhrzeit bleiben (VZ und Büro mit Uhrzeit werden dagegen ersetzt), liegt so ein
    Eintrag in der Zeit der Vorlage, bleibt die Person an dem Tag unverändert. Sind die Dienste eines Tages schon genau
    die der Vorlage (Dienst, Zeiten, Pause, „zählt zur Besetzung“), bleibt der Tag, wie er ist – mit Notiz, Homeoffice
    und „→ Gruppe“, ohne Eintrag im Änderungsprotokoll; die Meldung zählt solche Tage („… waren schon wie in der
    Vorlage“). Auch dann gilt die Woche als aus der Vorlage gefüllt.
  - **In beiden Arten:** Tage, an denen die Vorlage für eine Person nichts hat, und Personen, die nicht in der Vorlage
    sind, bleiben unverändert – es wird nichts gelöscht. Übersprungen werden Tage mit ganztägiger Abwesenheit (Urlaub,
    Krank, Fortbildung, Schule, Sonderurlaub, ÜF …, eine längere Abwesenheit, Mutterschutz/Beschäftigungsverbot),
    Feiertage, freie Wochentage laut Vertrag, Schließtage und Tage, an denen die Person in einer anderen Einrichtung
    aushilft; das alles bleibt immer stehen. Samstag/Sonntag werden nur gefüllt, wo die Vorlage etwas hat (dann für alle
    Beschäftigten, Büro/VZ als ganzer Tag nur an einem Vertragstag). Urlaub aus einer alten Vorlage wird bei „Urlaub nur
    an Schließtagen“ wie bisher als Ganzes abgelehnt (auch bei „Dienste ersetzen“: dann bleibt die ganze Woche, wie
    sie war). Eine zusätzliche Pause, die in keinem Dienst der Vorlage an diesem Tag liegt (z. B. aus einem Dienst für
    eine andere Gruppe, den eine Gruppenvorlage nicht übernimmt), wird beim Speichern und beim Einsetzen weggelassen.
  - **Die Meldung danach** nennt die eingetragenen Tage (bei „Dienste ersetzen“ auch, bei wie vielen Dienste ersetzt
    wurden) und die übersprungenen Tage je Person mit Grund, z. B. „Anna: Mo 12.10., Di 13.10. (abwesend); Mi 14.10.
    (Arzttermin in der Zeit)“ (höchstens 8 Personen, dann „… und 2 weitere Personen“), bei schon belegten Tagen den
    Hinweis auf „Dienste ersetzen“. Sie bleibt länger stehen, je länger sie ist (höchstens 30 Sekunden).
  - **Freigegebener Monat:** jede geänderte Zelle steht im Änderungsprotokoll, ist im Plan als geändert markiert und
    gehört zu den Änderungen, über die beim nächsten Freigeben benachrichtigt wird – in beiden Arten.
  - **Rechte:** wer den Dienstplan bearbeiten darf, auch am Tablet beim „Dienstplan bearbeiten“.
- **Info 1 / Info 2:** Nur eine Vorlage für die ganze Einrichtung hat Info-Texte (es sind die Tagesnotizen der
  Einrichtung). Beim Einsetzen kommen sie nur in leere Info-Felder (auch bei „Dienste ersetzen“), auch an Feiertagen
  und Schließtagen.
- **„Vorlage: … (eingesetzt am …)“ in der Wochenzeile** (nur Leitung/Bearbeiter, nicht gedruckt): Jedes Einsetzen
  einer Vorlage, das etwas einträgt, wird mit dem Namen der Vorlage, Zeitpunkt und dem **Benutzernamen** dessen, der
  sie eingesetzt hat, gespeichert (wie „Freigegeben von“). Diese Zeilen bleiben, auch wenn die Vorlage oder das Konto
  gelöscht wird, und gehen erst mit der Einrichtung. Sie enthalten sonst keine personenbezogenen Daten.
- **„– danach angepasst“** vergleicht die Einträge der Woche mit dem Stand direkt nach dem Einsetzen. Es erscheint
  also auch ohne Eingriff in die Woche, wenn ein Mitarbeiter die Einrichtung wechselt oder neu dazukommt, ein Dienst
  gelöscht wird, Dienste neue Zeiten bekommen („auch bestehende Dienste ändern“) oder der Plan auf die Freigabe
  zurückgesetzt wird. Wird etwas geändert und wieder genau zurückgeändert, verschwindet der Hinweis. Er ist ein
  Hinweis, kein Änderungsprotokoll.

### Tagesvorlagen (z. B. der Tag der Teamsitzung)

Eine **Tagesvorlage** ist ein einzelner Tag statt einer Woche – etwa der monatliche Tag der Teamsitzung, an dem alle
anders arbeiten.

- **Anlegen:** unter *Einstellungen → Dienstplan → Dienstplanvorlagen* mit **„Tagesvorlage anlegen“** (derselbe Editor
  wie für Wochen, mit genau einem Tag: je Person Dienst, Sonderdienst, Pause, VZ, Büro; Info 1 / Info 2 nur bei einer
  Vorlage für die ganze Einrichtung) – oder im Dienstplan: auf das **Datum** klicken, in der Tagesübersicht **„Als
  Tagesvorlage speichern“**. Gespeichert werden dieselben Einträge wie bei einer Woche (Dienste, Sonderdienste, Pausen,
  VZ, Büro und die Info-Texte; kein Urlaub, Krank, Fortbildung, Schule, Schließtag). „Für“ steht dabei zuerst auf der
  oben gewählten Gruppe. Die Tagesvorlagen stehen auf der Seite der Vorlagen in einem eigenen Block „Tagesvorlagen“;
  Bearbeiten, Umbenennen und Löschen wie bei den Wochen. Ein Name gilt für Wochen- und Tagesvorlagen gemeinsam.
- **Arbeitszeit je Person:** wie bei den Wochen, aber gegen das Tagessoll, z. B. „Arbeitszeit 8:15 h von 7:48 h
  (+0:27)“. Eine Tagesvorlage hat keinen festen Wochentag; da das Tagessoll auf alle Arbeitstage gleich verteilt ist
  (Wochenstunden ÷ Arbeitstage laut Vertrag), gilt das Soll eines Arbeitstags. Verglichen wird nur bei Personen, die
  in der Tagesvorlage mindestens einen Eintrag haben; alle anderen zeigen „–“ (das Einsetzen ändert bei ihnen nichts).
  „frei“ gibt es hier nicht – wer am gewählten Datum nicht arbeitet, wird beim Einsetzen übersprungen.
- **Einsetzen:** Datum anklicken → **„Tagesvorlage einsetzen“** → Vorlage und Art wählen:
  - **„Nur leere Felder füllen“** – wie bei einer Woche: nur wer an dem Tag noch nichts eingetragen hat, bekommt die
    Einträge der Vorlage.
  - **„Dienste ersetzen“** – bei den Personen der Vorlage werden die Dienste des Tages (wie bei „Nur Dienste löschen“:
    Dienste, Sonderdienste, Pausen, VZ, Büro) durch die der Vorlage ersetzt. Bei einer Vorlage für eine Gruppe nur die
    Dienste, die für diese Gruppe zählen; ein Dienst für eine andere Gruppe bleibt, und wenn er sich mit der Vorlage
    überschneidet, bleibt die Person ganz unverändert („überschneidet sich mit einem anderen Dienst“).
    **Arzt und andere Einträge mit Uhrzeit** (auch was ein Termin mit Uhrzeit eingetragen hat) bleiben stehen, die
    Dienste daneben werden ersetzt. Liegt so ein Eintrag in der Zeit der Vorlage, wird nichts gekürzt: die Person bleibt
    unverändert („Arzttermin in der Zeit“ bzw. „Eintrag in der Zeit“). Wer schon genau die Dienste der Vorlage hat,
    bleibt, wie er ist (mit Notiz, Homeoffice, „→ Gruppe“), und wird in der Meldung gezählt – wie bei einer Woche.
- **Immer übersprungen** (beide Arten): wer an dem Tag ganztägig abwesend ist (Urlaub, Fortbildung, Schule,
  Sonderurlaub, ÜF … ohne Uhrzeit, auch was ein Termin ganztägig eingetragen hat, und eine längere Abwesenheit), wer
  **Krank, Kind krank, Mutterschutz oder Beschäftigungsverbot** hat (immer, auch mit Uhrzeit; die Meldung sagt nur
  „abwesend“), wer an dem Tag nicht arbeitet (freier Wochentag laut Vertrag, Feiertag, Elternzeit, nicht oder nicht mehr
  beschäftigt; **Samstag und Sonntag** wie bei Wochenvorlagen: dort für alle Beschäftigten, Büro oder VZ als ganzer Tag
  nur an einem Vertragstag), Schließtage und Tage, an denen die Person in einer anderen Einrichtung aushilft.
  Abwesenheiten, Termine und Schließtage bleiben dabei immer stehen. Die Meldung danach nennt, wer übersprungen wurde
  und warum.
- **Info 1 / Info 2** der Vorlage kommen nur in leere Info-Felder (wie bei einer Woche).
- **Freigegebener Monat:** Jede geänderte Zelle steht wie bei „Vorlage einsetzen“ oder „Leeren“ im Änderungsprotokoll,
  ist im Plan als geändert markiert und gehört zu den Änderungen, über die beim nächsten Freigeben benachrichtigt wird.
- **Rechte:** wie die Wochenvorlagen – wer den Dienstplan bearbeiten darf, auch am Tablet beim „Dienstplan bearbeiten“.
  Die Tagesvorlage setzt keinen Namen in die Wochenzeile.
- **Warnungen im Editor:** Der Tag wird wie ein Montag geprüft (Öffnung, Schließung, Pflichtdienste; „Betreuung nur
  bis“ wie bei den Wochenvorlagen so, wie es heute gilt).
- Technisch sind Tagesvorlagen Zeilen der Wochenvorlagen mit der Art „Tag“ (Update 0154; bestehende Vorlagen bleiben
  Wochenvorlagen).

## 14. Übersicht der Kinder (wie die Excel-Liste)

Unter *Kinder → Kinder* ist **„Übersicht“** der Reiter nach „Liste“. Er zeigt die Angaben der Kinder als Tabellen, aufgebaut
wie die Blätter der bisherigen Excel-Liste. Erfasst wird hier nichts: alle Werte kommen aus den Kinderakten und werden
dort geändert. Ein Kind steht je Zeile (Nachname, Vorname), nach Gruppen geordnet wie in der Liste und darin nach Alter
(das älteste Kind zuerst, bei gleichem Geburtstag nach Nachname), Kinder ohne Gruppe
am Ende („ohne Gruppe“). Mit der Gruppenauswahl zeigst du nur eine Gruppe. Der Name führt zur Akte.

### Die Unterreiter

| Unterreiter | Spalten |
|---|---|
| Datenschutz | Bastel-/Malarbeiten aufhängen · Einzel-/Gruppenfotos aufhängen · Fotoerlaubnis für fremde Portfolios · Fotos hausinterner Feste · Fotos, Namen, Geburtsdaten aufhängen · Gruppenarbeiten mit Namen ausstellen |
| Messenger | Kontaktaufnahme über WhatsApp · Fotos über WhatsApp · Fotos über Signal · WhatsApp-Elterngruppe |
| Gesundheit | Masernnachweis (mit Datum) · Belehrung Infektionsschutz (Datum) · Allergien · Fieber messen · Sonnenschutz · Pflaster kleben · Insektenschutz |
| Abholberechtigte | alle Bezugspersonen mit „darf abholen“, z. B. „Erika Muster (Oma)“ – Bezugspersonen mit Kontaktverbot stehen hier nie |
| Sorgeberechtigte | die sorgeberechtigten Bezugspersonen · **Kontaktverbot**: Name und Hinweis, rot |
| Anruf-Reihenfolge | je Spalte eine Telefonnummer in der Anruf-Reihenfolge (1., 2., … nach „Anrufen als Nr.“, danach die Eltern ohne Eintrag; ab der 8. Stelle alle weiteren in einer Spalte; siehe Abschnitt 8) mit Name, Beziehung und „mobil“, „privat“ oder „Arbeit“ – ohne Bezugspersonen mit Kontaktverbot |
| Telefonnummern | Adresse · je Spalte eine Bezugsperson nach ihrer ersten Stelle in der Anruf-Reihenfolge (siehe Abschnitt 8) mit Beziehung, Telefon mobil / privat / Arbeit (davor die Stelle, z. B. „1. mobil“) und E-Mail – Bezugspersonen mit Kontaktverbot ganz am Ende, rot mit „– Kontaktverbot“ |
| Elterngespräche | Letztes Gespräch („20.10.2026 Entwicklungsgespräch“) · Nächstes geplant („12.11.2026 14:00 Eingewöhnung“) · Alle Gespräche („20.10.26 Entwicklungsgespräch“, neueste zuerst) · Anzahl – ohne die vertraulichen Notizen (Abschnitt 8) |
| Beobachtungen | Zuletzt ausgefüllt („03.11.2026 Beobachtungsbogen U3“) · Alle Bögen („03.11.26 Beobachtungsbogen U3“, neueste zuerst) · Anzahl – Bögen und ausgefüllte PDF-Vorlagen (diese mit „(PDF)“, Abschnitt 27) |

- **Beobachtungen:** Maßgeblich ist das **Datum des Bogens bzw. PDFs** (nicht die letzte Änderung); am selben Tag
  steht der zuletzt angelegte vorn. Gezählt wird jeder Bogen und jedes PDF, das in der Akte unter „Beobachtungen“
  steht (Entwürfe gibt es bei Beobachtungsbögen nicht – auch ein noch leerer Bogen zählt); die Bögen aus dem
  Infogespräch zählen nicht. Jede Person sieht hier nie mehr als in der Akte. Kinder ohne Beobachtung stehen mit leeren
  Zellen und „0“ in der Liste. Den Reiter bekommt jede Einrichtung mit dem Update (Migration 0163) als letzten Reiter;
  heißt dort schon ein Reiter „Beobachtungen“, bleibt es bei diesem; eine Einrichtung, die alle Reiter gelöscht hat,
  bekommt ihn nicht (sie kann ihn unter Einstellungen → Kinder selbst anlegen).

- Einwilligungen und Ja/Nein-Angaben: **✓** ja (grün), **✗** nein (rot), **–** offen (grau). Leere Textfelder
  (z. B. keine Allergien) bleiben leer.
- **Gesundheitshinweise**, **Kinderarzt** (Name, darunter das Telefon), **Krankenkasse** und **Medikamente** stehen in keinem der Reiter nach dem Update; die
  Leitung kann sie unter *Einstellungen → Kinder → Reiter der Übersicht* als Spalten zu einem Reiter hinzufügen.
- Die Spaltenköpfe sind kurz. Tippe auf einen Kopf (oder fahre mit der Maus darüber), um den vollen Text zu sehen.
- Am Tablet im Hochformat lässt sich die Tabelle seitlich wischen; die Namensspalte bleibt dabei stehen.

### Wer was sieht

Es gelten dieselben Regeln wie für die Kinderakten (Abschnitt 8 und 12): Mitarbeiter sehen die Übersicht nur am
aufgeschlossenen Tablet, mit Gruppe nur die eigene und die für sie freigeschalteten Gruppen; Mitarbeiter ohne Gruppe,
Aushilfen, Leitung und Träger sehen alle aktiven Kinder (keine Vormerkungen, kein Archiv). Der Server schickt nur die
Kinder, die die Person sehen darf – Telefonnummern und Kontaktverbote anderer Gruppen kommen gar nicht erst auf das
Gerät. Mit dem eigenen Konto (Handy, privater PC) sehen Mitarbeiter keine Übersicht.

### Drucken

Leitung und Träger drucken im Büro jeden Unterreiter mit **„Drucken“** (A4 quer, als Ausdruck oder PDF). Im Kopf
stehen Einrichtung, Unterreiter, die gewählte Gruppe bzw. „Alle Gruppen“ und das Datum. Am Tablet gibt es keine
Druck-Knöpfe.

## 15. Mitarbeitende

### Die Liste

- Unter *Mitarbeitende* steht **eine Zeile pro Person** (auf dem Handy eine kleine Karte): Name, Gruppe, Wochenstunden,
  **Stundenkonto heute** (grün im Plus, rot im Minus; immer der Stand von heute) und **Resturlaub** (frei verfügbare
  Tage im Jahr des Monats, der oben gewählt ist). Mit den Pfeilen neben dem Monat blätterst du zu einem anderen Jahr
  für den Resturlaub.
- Kleine Hinweise zeigen, was fehlt: **„PIN fehlt“**, **„PIN gesperrt“** (die PIN geht gerade nicht), **„Qualifikation
  fehlt“** (für den Personalschlüssel), **„Pflichttermine offen“** (überfällig, noch kein Eintrag oder bald fällig) und
  **„kein Zugang“** (die Person hat kein Benutzerkonto).
- Die Hinweise oben (Pflichttermine, Stufenaufstieg) sind in einer Zeile **„‹n› Hinweise“** zusammengefasst; ein Tipp
  darauf klappt sie auf. Ob die Leitung die Vertragsangaben sieht, stellt der Träger unter *Mehr → Rechte und Rollen*
  ein (Mitarbeiter → „Vertragsangaben ansehen“ bei der Leitung).
- In der Spalte „Nächste Stufe“ steht bei Personen in der Probezeit zusätzlich **„in Probezeit bis ‹TT.MM.›“** (nur für
  wer die Vertragsangaben sieht, bis einschließlich zum letzten Tag der Probezeit).
- **„Mitarbeiter:in anlegen“** oben öffnet das Formular für eine neue Person.
- **„Reihenfolge ändern“** blendet die Pfeile zum Verschieben ein; „Fertig“ blendet sie wieder aus.
- Wer ausgeschieden ist (das Datum „ausgeschieden am“ liegt vor heute), steht nicht mehr bei den aktiven Mitarbeitern,
  sondern am Ende der Seite im zugeklappten Abschnitt „Ausgeschiedene Mitarbeitende“ – gelöscht wird dabei nichts, der
  Name führt weiter zu allen Daten der Person.
- Wer zum Unterschreiben senden darf, sieht bei jeder Person mit offenen Anfragen einen kleinen Hinweis **„‹n› offen“**
  (gelb, rot sobald eine überfällig ist; beim Zeigen darauf bzw. auf dem Handy daneben steht, wie viele davon überfällig
  sind). Ein Tipp darauf öffnet den Reiter „Nachweise“ der Person. Gezählt werden nur Anfragen, die man auch im Reiter
  **Unterschriften** sieht (siehe dort).
- Oben über der Liste stehen die **Reiter** der Seite: **Mitarbeitende** (die Liste), **Bewerbungen & Hospitationen**,
  **Krankheitstage**, **Unterschriften**, **Unfälle** und **Listen** – jeden Reiter gibt es nur mit dem Recht dafür.

### Reiter „Unterschriften“

- Oben **„Wer muss noch unterschreiben?“**: je Person, was noch offen ist – Bezeichnung, seit wann (gesendet am) und
  bis wann; Überfälliges steht rot und zuerst, ebenso die Personen mit Überfälligem. Der Name führt zum Reiter
  „Nachweise“ der Person (dort mit **Erinnern** und **Zurückziehen**).
- Darunter die **gesendeten Anfragen** mit dem Stand je Person (siehe Abschnitt 19, *Zum Unterschreiben senden*).
- Im Reiter und im Menü bei **Mitarbeitende** steht die Zahl der überfälligen Anfragen, z. B. „Unterschriften (1
  überfällig)“ und „Mitarbeitende (1)“. Gezählt wird je Anfrage (eine Anfrage, bei der drei Personen überfällig sind,
  zählt einmal); der Hinweis „‹n› offen“ in der Liste zählt dagegen je Person alle offenen, auch die noch nicht
  überfälligen.
- **Zurückgekommen**: Dazu zählt der Reiter, was seit dem letzten Öffnen des Reiters **zurückgekommen** ist – je Person,
  die unterschrieben oder abgelehnt hat, und nur aus den letzten 14 Tagen –, z. B. „Unterschriften (1 überfällig, 2 neu)“ und „Mitarbeitende (3)“; unter
  „Offen für dich“ steht es als „2 Dokumente unterschrieben zurück“ bzw. „1 Dokument abgelehnt“ (Link zu diesem Reiter).
  In der Liste der gesendeten Anfragen tragen diese Personen ein blaues **„neu“**. Das Öffnen des Reiters gilt als
  gesehen: Die Zahlen gehen weg, die „neu“-Marken bleiben bis zum Verlassen der Seite. Gesehen ist genau das, was die
  geladene Liste zeigt – unterschreibt jemand, während die Seite lädt, bleibt das neu. Das gilt **je Konto** – schaut die
  Leitung nach, bleibt es für den Träger stehen – und für alle Einrichtungen zusammen (wer die Einrichtung wechselt und
  den Reiter öffnet, hat auch die Rückmeldungen der anderen Einrichtung gesehen). Gezählt wird nur, was man in der Liste
  auch sieht. Beim Update auf diese Version gilt alles bis dahin Zurückgekommene als gesehen; ein neues Konto beginnt bei
  seiner Anlage. Wer erst später Unterschriften anfordern darf (z. B. ein Konto, das Leitung wird), sieht wegen der 14
  Tage nicht alles seit der Anlage des Kontos. E-Mails oder Push-Nachrichten verschickt die App dafür nicht.
- Der Reiter war früher unter **Dokumente**; alte Lesezeichen (`/documents?tab=signatures`) führen hierher.
- Wer sieht was: genau wie bisher – nur wer zum Unterschreiben senden darf, und nur die Anfragen, deren Fächer (und
  Vorlage) er sehen darf, aus der eigenen Einrichtung. Das gilt auch für den Hinweis in der Liste und den Kasten auf der
  Seite der Person. Mitarbeitende sehen weiter nur ihr eigenes **Zu unterschreiben**.

### Reiter „Unfälle“

- **Mitarbeitende → Unfälle** zeigt die Unfallanzeigen der Mitarbeitenden eines Jahres (mit den Pfeilen blättern),
  **Kinder → Kinder → Unfälle** die Unfallberichte der Kinder. Je Unfall: Datum, Person (führt zur Personalakte bzw. zur
  Kinderakte), Vorlage, Arztbesuch / arbeitsunfähig, gemeldet am und der Ausdruck. **Liste drucken** druckt die Liste
  des Jahres für Kinder bzw. für Mitarbeitende.
- Beide Reiter sieht nur, wer Unfälle verwalten darf (Recht „Unfallanzeigen“, voreingestellt Leitung und Träger), nicht
  am Tablet. Eintragen und Ändern geht wie bisher in der Kinderakte bzw. in der Personalakte (Reiter „Gesundheit“);
  **Meine Unfälle** bleibt unverändert. Der Link „zu den Unfällen“ in den Erinnerungen führt zum passenden Reiter.
- **Meine Unfälle (Mitarbeitende):** In ihrer eigenen **Unfallanzeige (U 1000)** sehen Mitarbeitende nur ihre Teile
  offen – was passiert ist, wann, wo, die Verletzung und Zeugen (dazu ihre Angaben zur Person und zur Arbeit danach).
  Die Teile, die Träger oder Leitung ausfüllen – **Unternehmen** (Felder 1–3: Anschrift, Mitgliedsnummer, Empfänger),
  **Tätigkeit** (23–26) und **Rückfragen** (29) –, sind zugeklappt mit „Diesen Teil füllen Träger oder Leitung aus“
  und lassen sich mit **Anzeigen** öffnen. Was dort steht, bleibt beim Speichern unverändert erhalten. Erkannt werden
  diese Teile an den amtlichen Feldnummern am Anfang der Fragen (so auch in geänderten Kopien der Vorlage); ein
  Abschnitt mit einem Feld der Person bleibt offen. Leitung und Träger sehen alles offen. Auf dem Handy (unter 768
  Punkten) stehen die Unfälle ohne Rahmen um Rahmen, nur die Teile des Bogens haben einen Kasten.
- Früher stand die Übersicht unter **Mehr → Unfälle**. Alte Lesezeichen (`/admin/accidents`) führen zum Reiter der
  Kinder, mit „nur Mitarbeitende“ (`filter=employee`) zum Reiter der Mitarbeitenden; das Jahr bleibt.

### Reiter „Listen“

Eigene Listen der Mitarbeitenden mit frei gewählten Spalten, z. B. für den **Betriebsarzt** (Vorname, Nachname,
Geburtsdatum, Geschlecht, Gruppe, Beruf, Eintrittsdatum, Telefon).

- **Wer:** Öffnen, Drucken und die Excel-Datei alle, die die Liste der Mitarbeitenden sehen (Recht „Mitarbeiter
  ansehen“, voreingestellt Leitung und Träger); **Neue Liste**, Bearbeiten, Kopieren und Löschen nur, wer zusätzlich
  Mitarbeitende pflegen darf („Mitarbeiter anlegen und pflegen“, voreingestellt ebenso Leitung und Träger) – mit dem
  Ansehen-Recht allein fehlen diese Knöpfe. Nie am Tablet. Die Listen gehören zur **Einrichtung**: Jede Liste sehen alle
  mit dem Recht in dieser Einrichtung, ändern alle mit dem Pflege-Recht.
- **Neue Liste:** Name (z. B. „Betriebsarzt“), dann die **Spalten** anhaken; die Reihenfolge ändern **„Nach oben“** /
  **„Nach unten“**, das Kreuz nimmt eine Spalte wieder heraus. Zur Wahl stehen die Felder der Personalakte: Name,
  Vorname, Nachname, Kürzel, Geschlecht, Geburtsdatum, Geburtstag (ohne Jahr), Straße und Hausnummer, PLZ, Ort, Telefon,
  E-Mail, Gruppe (z. B. als Abteilung), Einrichtung, Qualifikation, Wochenstunden (die heute gültigen), Ausgeschieden am,
  Beruf, Eintrittsdatum („In der Einrichtung seit“), Personalnummer, Entgeltgruppe und Stufe, befristet bis, Probezeit
  bis, Staatsangehörigkeit, Schwerbehinderung (mit Grad und „gleichgestellt“) und deren „gültig bis“. „Lohn und Steuer“
  und die Dokumente gibt es nicht als Spalte.
- **Wer draufsteht:** **alle aktuellen Mitarbeitenden** (voreingestellt), **nur Gruppen …** (Gruppen ankreuzen, auch
  „Springer (ohne Gruppe)“) oder **einzelne Personen** (ankreuzen). Mit **„mit Ausgeschiedenen“** stehen auch Personen
  drauf, deren „ausgeschieden am“ vor heute liegt (solange ihre Daten noch da sind); ohne den Haken nie – auch nicht, wenn
  sie einzeln angekreuzt sind.
- **Sortierung:** **nach Nachname** (voreingestellt; dann nach Vorname) oder **nach der ersten Spalte** (die erste
  Spalte, die man sehen darf; Daten nach Datum, Wochenstunden nach Zahl, leere Felder am Ende; bei Gleichstand nach
  Nachname). Wer die persönlichen Daten nicht sehen darf, bekommt nach dem letzten Wort des Namens sortiert.
- **Öffnen** zeigt die Tabelle immer mit den **Daten von jetzt** – gespeichert ist nur, welche Spalten und wer
  draufsteht. **Bearbeiten** ändert die Liste, **Kopieren** öffnet sie als neue Liste („Kopie von …“), **Löschen** fragt
  vorher (gelöscht wird nur die Liste).
- **Drucken** öffnet die Druckansicht (A4, ab 6 Spalten quer) mit „Gedruckt am … von …“ und „PDF herunterladen“;
  **Excel-Datei** lädt die Tabelle als CSV-Datei für Excel herunter (wie die Excel-Datei der Kasse; mit Name der Liste,
  Stand und wer sie erstellt hat). Werte, die mit + = - oder @ beginnen (z. B. eine Telefonnummer „+49 …“), stehen dort
  mit einem **'** davor – das verhindert, dass Excel sie als Formel ausführt (genauso in der Excel-Datei der Kasse). Ein
  eigenes Protokoll über Ausdrucke und Downloads gibt es – wie bei den anderen Listen – nicht.
- **Rechte je Spalte:** Jede Spalte gehört zu dem Teil der Personalakte, in dem sie steht: Vorname, Nachname,
  Geschlecht, Geburtsdatum, Anschrift, Telefon und E-Mail zu „Anschrift, Kontakt und Geburtsdatum“, Beruf,
  Eintrittsdatum, Personalnummer, Entgeltgruppe, „befristet bis“ und „Probezeit bis“ zu „Vertragsangaben ansehen“,
  Staatsangehörigkeit und Schwerbehinderung zu „Staatsangehörigkeit und Schwerbehinderung“, der Rest zu „Mitarbeiter
  ansehen“. Anhaken kann man nur Spalten, die man auch in der Personalakte sieht. Enthält eine Liste (z. B. vom Träger)
  eine Spalte, die man nicht sehen darf, steht dort **„—“** mit einem Hinweis darüber – der Server schickt die Werte gar
  nicht erst, auch nicht in Ausdruck und Excel-Datei. Beim Bearbeiten bleibt so eine Spalte („kein Recht“) erhalten; man
  kann sie verschieben oder herausnehmen, aber keine solche hinzufügen. Beim Kopieren wird sie nicht mitkopiert.
  Den **Namen** einer Liste und ihre **Auswahl** (Gruppen, angekreuzte Personen) sehen alle mit dem Recht – also keine
  besonders schützenswerten Angaben darüber ausdrücken (z. B. keine Liste „Schwerbehinderung“ mit von Hand angekreuzten
  Personen und nur der Spalte Name).

### Ausgeschiedene Mitarbeitende endgültig löschen

- Im Abschnitt „Ausgeschiedene Mitarbeitende“ steht bei jeder Person **„Endgültig löschen“**, wenn die Einstellung es erlaubt (siehe unten). Das geht nur, wenn das
  Datum „ausgeschieden am“ **vor heute** liegt (wer heute ausscheidet, ist noch aktiv). Leitung und Träger dürfen das
  für die Mitarbeiter der Einrichtung, in der sie gerade arbeiten – nur nicht den **eigenen** Eintrag, und eine Person
  mit **Träger-Konto** löscht nur der Träger.
- Ob der Knopf da ist, legt der Träger unter *Mehr → Datenschutz & Löschen → Fristen* fest („Mitarbeiter endgültig
  löschen“): **aus** (niemand; gelöscht wird nur nach Ablauf der Fristen, vom Träger unter Mehr → Datenschutz & Löschen),
  **nur Träger** oder **Leitung und Träger**. Voreingestellt ist bei einer **neuen Installation** und einer neuen
  Einrichtung **nur Träger** (Datenschutz durch Voreinstellung, Art. 25 DSGVO). In einer Installation, die schon vor
  diesem Update benutzt wurde, behalten die **Einrichtungen, die es damals schon gab**, „Leitung und Träger“ – das
  Update nimmt niemandem ein Recht weg. Eine Einrichtung, die **danach** angelegt wird, startet auch dort mit „nur
  Träger“; soll die Leitung dort löschen dürfen, stellt der Träger es um. Wer es strenger will, stellt „nur Träger“ ein. Endgültig löschen beachtet die Aufbewahrungsfristen **nicht** – nur für Probe- und
  Fehleinträge; der Dialog weist darauf hin.
- Ein Dialog zählt auf, was gelöscht wird. Zum Bestätigen **tippst du den Namen genau so ein**, wie er dasteht; erst
  dann geht der Knopf. **Das lässt sich nicht rückgängig machen** – braucht ihr die Daten vielleicht noch, lädt der
  Träger vorher eine Sicherung herunter.
- **Gelöscht werden:** Stammdaten mit Notfallkontakten, Wochenstunden, Vertragsdaten und Stempel-PIN; die Personalakte
  (persönliche Daten, Lohn und Steuer, alle Dokumente); alle Dienstplan-Einträge aller Monate
  (auch in freigegebenen Plänen – die Person verschwindet dort aus der Spalte, der Rest des Plans bleibt freigegeben –
  und als Aushilfe in anderen Einrichtungen); das Änderungsprotokoll, die Benachrichtigungen und „Zur Kenntnis
  genommen“ zu dieser Person; Zeiterfassung mit Korrekturen und Notizen, „Im Dienst erkrankt“ und Krankheitstage;
  Stundenkonto-Buchungen, Urlaubsanspruch und Urlaubsanträge; Pflichttermine und Fortbildungen; Mitarbeitergespräche
  mit allen Bögen; Einträge in Dienstplan-Vorlagen und freigegebene Bögen zum Bearbeiten am Tablet.
- **Das Benutzerkonto** der Person wird mit gelöscht, wenn sie Mitarbeiter oder Leitung ist (die Anmeldung geht danach
  nicht mehr). Ein **Träger-Konto** bleibt bestehen und ist danach nur mit keinem Mitarbeiter mehr verknüpft.
- **Bleibt erhalten:** Teamsitzungen und alles, wo der Name nur als Bearbeiter steht (z. B. „eingetragen von …“ in der
  Kinderakte). Bei Kindern, deren Bezugserzieher die Person war, ist danach niemand eingetragen.

### Löschfristen

Die App löscht **nichts von selbst** (einzige Ausnahmen: das Zugriffsprotokoll nach 12 Monaten, Abschnitt 34, und die
gemerkten Schritte für „Rückgängig“ im Dienstplan nach 12 Stunden, Abschnitt 33). Die
Fristen sagen, **ab wann** etwas gelöscht werden darf; gelöscht wird von Hand durch den **Träger** auf der Seite **Mehr → Datenschutz & Löschen** (siehe unten). Bei ausgeschiedenen Mitarbeitern gilt
je nach Art ein anderer Tag. Jede Frist beginnt am **Ende des Jahres**, in dem die Person ausgeschieden ist; löschbar
ist ab dem 1. Januar danach. Beispiel: ausgeschieden am 15.03.2026, Frist 2 Jahre → löschbar ab 01.01.2029.

| Löschbar ab | Was |
|---|---|
| am Tag nach „ausgeschieden am“ („Persönliche Daten“) | Geburtstag, PIN, Benutzerkonto (Leitung/Mitarbeiter gelöscht, ein Träger-Konto nur gelöst; gesperrt ist das Konto einer Leitung oder eines Mitarbeiters schon ab diesem Tag, siehe unten), Qualifikation, Vertragsdaten (mit „befristet bis“ und „Probezeit bis“), Notfallkontakte (mit ihren „Änderungen“), Urlaubsanträge, Benachrichtigungen, Freischaltungen für Bögen und PDF-Beobachtungen; aus der Personalakte Vorname, Nachname, Geschlecht, Geburtsjahr, Anschrift, Telefon, E-Mail, Staatsangehörigkeit, Schwerbehinderung und – solange ein Lohnbüro die Lohnunterlagen aufbewahrt (voreingestellt) – alles aus „Lohn und Steuer“; die Kinder der Person mit „alleinerziehend“; die Begründungen für Sonderurlaub (die Sonderurlaubstage selbst bleiben bei den Zeitdaten); als Bezugserzieher wird die Person bei Kindern entfernt |
| „Sonstige Überstunden- und Zeitdaten“ (voreingestellt 2 Jahre) | Dienstplan-Einträge mit Änderungsprotokoll, Wochenstunden-Verläufe, Aushilfen, Stempelzeiten, Notizen der Zeiterfassung, „Im Dienst erkrankt“, Stundenkonto-Buchungen ohne „ausgezahlt“, Krankheitstage, längere Abwesenheiten (Langzeitkrank, Kur/Reha, Sonstiges), Urlaubsansprüche mit den Zusatztagen nur für ein Jahr, Elternzeiten |
| „Beurteilungen und Zeugnisse“ (3 Jahre) | Mitarbeitergespräche mit allen Bögen, Fortbildungsnachweise, Pflichttermine (Belehrung Infektionsschutz, Betriebsarzt, Erste Hilfe, Masernnachweis, Untersuchungen nach dem Jugendarbeitsschutzgesetz – nicht das Führungszeugnis, das geht mit den Einsicht-Vermerken) als Nachweis, dass die Pflichten erfüllt wurden, Vermerke (mit Verlauf) eines Pflichtdokuments „nur Einsicht vermerken“ **ohne** den Haken „§ 72a SGB VIII (Führungszeugnis)“, Lesebestätigungen aus „Wissen“, die Nachweise der Unterschriften in der App („Zum Unterschreiben senden“: Zeitpunkt, Prüfsumme, Grund einer Ablehnung), die Einarbeitungs-Checklisten der Person mit Schritten, Unterschriften und Verlauf; Dokumente der Personalakte in den Fächern Bewerbung, Pflichtdokumente, Qualifikationen und Fortbildungen, Korrespondenz, Arbeitsrechtliche Maßnahmen |
| „Ausgezahlte Überstunden“ (voreingestellt und mindestens 8 Jahre) | Stundenkonto-Buchungen mit dem Häkchen **„ausgezahlt“** (setzt du beim Anlegen der Buchung oder später in der Liste der Buchungen); Dokumente der Personalakte in den Fächern Vertrag und Nachträge und Gehalt; die Unfallanzeigen über die Person. Unter „Jetzt löschbar“ heißt die Zeile „ausgezahlte Überstunden, Verträge, Gehalt“. 8 Jahre, weil Buchungsbelege seit 01.01.2025 so lange aufzubewahren sind (§ 147 Abs. 3 AO, § 257 Abs. 4 HGB, geändert durch das Bürokratieentlastungsgesetz IV; vorher 10 Jahre). Lohnkonto (§ 41 EStG), Geschäftsbriefe und sonstige Unterlagen: 6 Jahre; Bücher und Jahresabschlüsse: 10 Jahre (führt die App nicht). Bestehende Einrichtungen mit der alten Vorgabe 10 bekamen beim Update 8; eine selbst gewählte andere Zahl blieb. Weniger als 8 Jahre lassen sich nicht mehr speichern; war vorher weniger gespeichert, rechnet die App trotzdem mit 8 Jahren, und die Einstellungen weisen darauf hin. Die Unfallanzeigen (5 Jahre, DGUV Vorschrift 1 § 24 Abs. 6) sind damit ebenfalls abgedeckt. „Endgültig löschen“ im Archiv der Seite *Mitarbeitende* beachtet die Fristen nicht (siehe oben). Stand 19.11.2026 |
| „Lohn und Steuer“ (nur ohne Lohnbüro: 6 Jahre) | Steuer-ID, Steuerklasse, Sozialversicherungsnummer, Krankenkasse, Bankverbindung, Konfession – wenn der Haken **„Lohnunterlagen bewahrt ein Lohnbüro/Steuerbüro auf“** fehlt, also die Einrichtung die Lohnunterlagen selbst aufbewahrt (Lohnkonto nach § 41 EStG, § 147 AO): löschbar ab dem 1. Januar nach dem Ende des 6. Jahres (ausgeschieden 2026 → ab 01.01.2033). Mit dem Haken (voreingestellt, wie bisher) gehören sie zu den „Persönlichen Daten“ |
| „Einsicht-Vermerke (Führungszeugnis)“ (spätestens 3 Monate) | der Vermerk zum erweiterten Führungszeugnis (Datum des Führungszeugnisses, ggf. Tag der Einsicht, „keine einschlägige Eintragung“, wer und wann vermerkt, dazu der Verlauf „vermerkt/geändert/gelöscht von … am …“) **und die Einträge des Pflichttermins „Erweitertes Führungszeugnis“** (dieselben Daten) – **löschbar ab dem Tag nach dem Ausscheiden, spätestens 3 Monate danach** (§ 72a Abs. 5 SGB VIII: spätestens drei Monate nach Ende der Tätigkeit löschen). Die Zeile unter „Jetzt löschbar“ zeigt „spätestens bis ‹Austritt + 3 Monate›“; ist der Tag vorbei, steht sie **rot und ganz oben** („Frist überschritten“), und der Träger bekommt zusätzlich eine rote Erinnerung auf der Startseite. Wurde die Tätigkeit gar nicht aufgenommen (Austritt vor „beschäftigt seit“ bzw. vor den ersten Wochenstunden, z. B. nach „Einstellen“ aus den Bewerbungen), gilt „unverzüglich“: sofort löschbar, die Zeile steht ebenso rot und oben, mit „sofort löschen (Tätigkeit nicht aufgenommen)“. Eine Datei gibt es dazu nicht (siehe *Pflichtdokumente*). Gilt nur für Pflichtdokumente mit dem Haken **„§ 72a SGB VIII (Führungszeugnis)“** (seit 27.11.2026; das Beispiel hat ihn); ein anderes Pflichtdokument „nur Einsicht vermerken“ bleibt bei „Beurteilungen und Zeugnisse“ (3 Jahre). Der Verlauf eines gelöschten Pflichtdokuments behält die Frist, die das Pflichtdokument hatte |
| „BEM-Unterlagen“ (3 Jahre) | jedes BEM mit Gesprächen, Maßnahmen und Notizen – **anders als die anderen Fristen ab dem Ende des BEM** (abgeschlossen, abgelehnt, keine Antwort; Tag genau), auch bei Mitarbeitern, die noch da sind. Ein noch laufendes BEM zählt ab dem Austritt. Siehe Abschnitt 21, „BEM“ |
| „Betriebliche Altersvorsorge“ (30 Jahre) | nur zur Information, die App speichert dazu nichts |
| zuletzt | der Mitarbeiter-Eintrag selbst (Name, Kürzel, Gruppe), sobald alle anderen Daten der Person gelöscht sind |

Wochenstunden und Aushilfen bleiben mit den Zeitdaten, weil das Stundenkonto und der Dienstplan sie brauchen: So steht
die Person nach dem Ausscheiden weiter im Dienstplan und Stundenkonto ihrer letzten Monate.

**Zugang nach dem Ausscheiden:** Ab dem Tag nach „ausgeschieden am“ kann sich eine Leitung oder ein Mitarbeiter
**nicht mehr anmelden** – die App sagt „Dieser Zugang ist gesperrt, weil die Person ausgeschieden ist.“, und wer gerade
angemeldet ist, wird abgemeldet. Das gilt sofort, auch wenn noch nichts gelöscht ist. Gelöscht wird das Konto erst,
wenn der Träger die Zeile „‹Name› – Persönliche Daten“ unter **Mehr → Datenschutz & Löschen** löscht. Wird das Ausscheiden
zurückgenommen (Datum entfernt oder in die Zukunft verschoben), geht die Anmeldung wieder. Ein **Träger-Konto** wird
nie gesperrt.

- Die Fristen stellt der **Träger** **je Einrichtung** unter *Mehr → Datenschutz & Löschen → Fristen* ein (1 bis 40
  Jahre). Welche Einrichtung, steht dort im blauen Kasten **„Löschfristen der Einrichtung: ‹Name›“**; darin steht der
  Abschnitt **„Mitarbeitende, Bewerbungen, Infogespräche und Kasse“**. Es ist die bei „Einstellungen für“ gewählte
  Einrichtung – kommst du aus den Einstellungen (Karte „Löschfristen (Mitarbeitende, Bewerbungen, Kasse)“, Suche, alter
  Link), bleibt deine Wahl; mit mehreren Einrichtungen kannst du sie dort auch wechseln. Die **Leitung** sieht die
  Fristen ihrer Einrichtung dort nur (über dieselbe Karte unter Einstellungen → Mitarbeitende; sie hat nur diesen
  Reiter, und der Einleitungssatz sagt ihr, dass der Träger von Hand löscht) – auch, ob sie ausgeschiedene Mitarbeitende
  selbst endgültig löschen darf. Dort stehen auch „Mitarbeitende endgültig löschen“ (siehe oben) und die
  „Aufbewahrungsfrist Kasse“ (1 bis 30 Jahre, voreingestellt 10).
- **Kurz und ausführlich:** Unter jeder Frist steht in einem Satz, was dazugehört; **„Mehr erfahren“** zeigt die ganze
  Liste und die gesetzliche Grundlage (z. B. § 147 AO bei den ausgezahlten Überstunden, § 15 AGG bei den Bewerbungen).
- **„Lohnunterlagen bewahrt ein Lohnbüro/Steuerbüro auf“** (je Einrichtung, nur der Träger; voreingestellt an): Rechnet
  ein Lohn- oder Steuerbüro ab und bewahrt es die Lohnunterlagen auf, darf „Lohn und Steuer“ schon am Tag nach dem
  Ausscheiden gelöscht werden (wie bisher, mit den „Persönlichen Daten“ in einer Zeile). Ohne Haken bleiben diese Angaben
  6 Jahre nach dem Ende des Austrittsjahres und stehen dann unter „Jetzt löschbar“ als eigene Zeile
  „‹Name› – Lohn und Steuer“ zum Löschen bereit. Wird der Haken später gesetzt, gehen schon aufbewahrte Angaben wieder
  mit den „Persönlichen Daten“.
- Eine geänderte Frist gilt sofort für „Jetzt löschbar“. Schon Gelöschtes kommt nicht zurück.
- Im Abschnitt „Ausgeschiedene Mitarbeitende“ steht bei jeder Person, ab wann was gelöscht werden darf („Persönliche
  Daten dürfen schon gelöscht werden (vom Träger unter Mehr → Datenschutz & Löschen). Zeitdaten dürfen ab … gelöscht werden,
  Beurteilungen ab …, ausgezahlte Überstunden ab …; danach der Eintrag.“). Hat die Person keine Buchung mit
  „ausgezahlt“, fehlt dieses Datum. Sind alle Fristen abgelaufen, steht dort, dass der Träger die Daten unter
  Mehr → Datenschutz & Löschen löscht und zuletzt den Eintrag.
- Wird das Ausscheiden zurückgenommen (Datum entfernt oder in die Zukunft verschoben), verschwindet die Person aus
  „Jetzt löschbar“.
- Die Fristen sind vorbelegt nach den Vorgaben des Trägers – bitte im Zweifel mit Steuerberatung bzw. Datenschutz
  klären. Gelöschtes steckt noch in älteren Sicherungen (siehe Abschnitt 8, „Gelöschte Daten und Sicherungen“).

### Löschfristen für Daten, die nie durch einen Austritt fällig werden

Manche Daten gehören zu Kindern und Mitarbeitenden, **die noch da sind**, oder zu Kindern, die nie aufgenommen wurden –
kein Austritt macht sie je löschbar. Dafür gibt es seit 15.12.2026 eigene Fristen (GDPR-Prüfung, Punkt 7; vom Träger
am 14.12.2026 so beschlossen). Auch hier löscht die App **nichts von selbst**: Fällige Daten stehen unter
*Mehr → Datenschutz & Löschen → Jetzt löschbar*, der Träger löscht sie dort von Hand – wie alles andere.

| Frist (voreingestellt) | Wann fällig | Was gelöscht wird |
|---|---|---|
| „Vormerkungen ohne Aufnahme“ (12 Monate, 1 bis 60) | 12 Monate nach dem gewünschten Eintritt („geplanter Eintritt“); ohne ihn nach dem Tag der Vormerkung („vorgemerkt am“), ohne den nach dem Tag, an dem sie angelegt wurde. Tag genau: gewünscht 01.08.2025 → löschbar ab 01.08.2026 | die ganze Akte der Vormerkung, wie „Kind löschen“ bei einem Kind, das nie da war: mit Kontakten, Dokumenten, Bögen, Notizen (auch vertraulichen), Einwilligungen mit ihrem Verlauf und dem übernommenen Infogespräch. Gibt es eine Unfallanzeige, frühestens 5 Jahre nach dem Unfall. Eine Zeile je Vormerkung, 3 Monate vorher schon unter „Später löschbar“. Hat die Vormerkung **Anwesenheiten**, war das Kind wohl doch da: Sie wird hier nicht gelöscht (wie bei „Kind löschen“), die Zeile sagt „hat Anwesenheiten – bitte Eintrittsdatum und Aufnahme in der Kinderakte prüfen“ |
| „Anwesenheiten“ (3 Jahre) | ganze Jahre nach dem **Ende des Monats** des Tages: die Anwesenheiten aus November 2023 ab 01.12.2026 | von Kindern, die noch da sind (auch Kinder mit künftigem Vertrag): die Anwesenheitstage mit Kommen und Gehen, Abholpersonen (auch „nicht hinterlegt“ und „Rücksprache mit“), angekündigten Abholpersonen, den von Hand angehakten Essen, Bemerkung des Tages, „gebracht von“, die Monats-Bemerkungen und das Änderungsprotokoll der Anwesenheit. Die Anwesenheiten abgemeldeter Kinder bleiben bei der archivierten Akte |
| „Zeiterfassung“ (8 Jahre, mindestens 2) | wie die Anwesenheiten, nach dem Monat des Tages | von Mitarbeitenden, die noch da sind: Stempelzeiten, ihre Korrekturen (Protokoll), die Notizen der Zeiterfassung, die Offline-Stempel des Tablets (auch die keiner bekannten Person) und das Änderungsprotokoll des Dienstplans (dessen Zeilen zählen nach der Einrichtung, in der sie entstanden sind: Wer die Einrichtung gewechselt hat, dessen alte Zeilen folgen der Frist der alten Einrichtung). **Nicht**: die Dienstplan-Einträge selbst, „im Dienst erkrankt“, Stundenkonto-Buchungen, Wochenstunden, Urlaub – siehe unten |
| „Teamsitzungen“ (3 Jahre) | nach dem Monat des Sitzungstages | die Sitzung mit Protokoll, Teilnehmenden und ihren Lesebestätigungen |
| „Gruppenbuch“ (3 Jahre) | nach dem Monat der Woche (ihr Montag zählt) bzw. des Tages | Wochenthemen, „Was haben wir gemacht“ der Tage und das Änderungsprotokoll des Gruppenbuchs aller Gruppen der Einrichtung |
| „Hygieneplan“ (2 Jahre) | nach dem Monat des Tages, an dem abgehakt wurde | die Häkchen des Hygieneplans (Abschnitt 36) mit Name, Uhrzeit und Aufgabentext; die Bereiche und Aufgaben selbst bleiben |

- **Einstellen:** *Mehr → Datenschutz & Löschen → Fristen*, im Kasten der Einrichtung unter **„Kinder und
  Mitarbeitende, die noch da sind“** (nur der Träger ändert, die Leitung liest). Jede Frist gilt **je Einrichtung**;
  „nie löschen“ gibt es – wie bei den anderen Fristen – nicht (mindestens 1 Monat bzw. 1 Jahr, höchstens 60 Monate bzw.
  40 Jahre). Die Zeiterfassung **gesetzlich mindestens 2 Jahre (§ 16 ArbZG, § 17 MiLoG)**: Weniger nimmt die App nicht
  an. Bestehende Einrichtungen bekamen beim Update die Vorgaben.
- **Die Vorgaben sind Vorschläge.** Welche Frist gilt, entscheidet der Träger, im Zweifel mit der bzw. dem
  Datenschutzbeauftragten. **Achtung bei den Anwesenheiten:** Für Förderung, Elternbeiträge oder die Abrechnung mit
  Jugendamt und Kommune werden Anwesenheitsnachweise oft länger gebraucht – vor dem Löschen bitte die Vorgaben des
  Landes und der Kommune prüfen und die Frist notfalls verlängern.
- **„Jetzt löschbar“:** Je Einrichtung **eine Zeile pro Art**, nur solange etwas fällig ist, mit der Zahl der
  Einträge, z. B. „Anwesenheiten älter als 3 Jahre (120 Einträge bis 30.11.2023)“; „löschbar ab“ nennt den Tag, an
  dem der älteste Monat fällig wurde. „Löschen“ entfernt **genau diese Einträge** (alles vor dem 1. des Monats, Jahre
  zurück) und nichts aus jüngeren Monaten. **An jedem 1. wird ein weiterer Monat fällig** – die Zeile (und die
  Erinnerung) kommt also jeden Monat wieder; einmal im Monat löschen reicht. Hat sich die Zahl seit dem Laden der Seite
  geändert (ein neuer Monat ist fällig geworden), löscht die App nichts und bittet, die Seite neu zu laden.
- **Viele alte Einträge:** Gelöscht wird Monat für Monat, jeder Monat für sich; zwischen zwei Monaten kommen die anderen
  Anfragen dran, die App bleibt also bedienbar – nur langsamer, solange gelöscht wird. Ein Klick löscht höchstens etwa
  20 Sekunden lang; ist dann noch etwas übrig, sagt die App **„Es sind noch ältere Einträge übrig – bitte noch einmal
  auf Löschen klicken“**. Bricht ein Monat ab, bleiben die schon gelöschten Monate gelöscht, der Rest steht weiter da.
  Das erste Löschen nach Jahren am besten außerhalb der Betreuungszeit.
- **Das Stundenkonto bleibt gleich.** Dienstplan-Einträge, „im Dienst erkrankt“, Buchungen, Wochenstunden und Urlaub
  bleiben, weil sich Stundenkonto und Urlaub aus ihnen ergeben. Die Stempelzeiten zählen aber im Stundenkonto, solange
  die Zeiterfassung läuft. Darum behält die App von den gelöschten Stempelzeiten **je Person und Tag nur die Minuten,
  die der Tag im Stundenkonto zählt** – ohne Uhrzeiten, Korrekturen, Notizen oder wer gestempelt hat. Das Stundenkonto
  rechnet für diese Tage mit diesen Minuten statt mit den Stempelzeiten: „Stand heute“, die Monate, das Jahr, der
  Stundenzettel und die Ausdrucke bleiben genau gleich, auch wenn später „Zeiterfassung ab“ oder „Stundenkonto ab“
  geändert wird oder die Person die Einrichtung wechselt. Auch wenn später der Dienstplan eines solchen alten Tages oder
  die Einstellung „Pausen“ (gestempelt oder automatisch abgezogen) geändert wird, ändern sich die behaltenen Tageswerte
  nicht mehr. Im Stundenzettel und im Plan stehen solche Tage mit ihrem
  „Ist“, aber ohne Stempelzeiten und ohne Hinweise dazu. Die Tageswerte gehören zu den Zeitdaten der Person: Sie gehen
  mit „Sonstige Überstunden- und Zeitdaten“, wenn sie ausgeschieden ist, und stehen in der Datenauskunft
  („Zeiterfassung: Tageswerte gelöschter Stempelzeiten“). Die Rückfrage beim Löschen sagt das.
- **Ausgeschiedene** sind nicht dabei: Ihre Zeitdaten gehen mit „Sonstige Überstunden- und Zeitdaten“, die Anwesenheiten
  abgemeldeter Kinder mit der Akte (siehe oben bzw. Abschnitt 8).
- **Zugriffsprotokoll:** Eine gelöschte Vormerkung steht dort wie eine gelöschte Akte („Kind gelöscht“, „nach
  Löschfrist: Vormerkung“). Die alten Einträge stehen ohne Namen als **„Alte Einträge gelöscht (Löschfrist)“** – unter
  „Kinderakten“ (Anwesenheiten, Gruppenbuch) bzw. „Personalakten“ (Zeiterfassung, Teamsitzungen), mit Einrichtung, Art,
  Stichtag und Zahl, z. B. „nach Löschfrist: Anwesenheiten vor dem 01.12.2023, 120 Einträge“. Hörte ein Klick vorher
  auf, nennt der Stichtag den Tag nach dem letzten gelöschten Monat.
- Wie alles Gelöschte verschwindet es sofort aus der Datenbankdatei (secure_delete, Abschnitt 8), steckt aber noch in
  älteren Sicherungen. Die Datenauskunft zeigt nur, was noch da ist.

### Die Seite „Datenschutz & Löschen“

- **Eine Seite für alles zum Löschen:** *Mehr → Datenschutz & Löschen* hat fünf Reiter: **Jetzt löschbar** (die
  Übersicht unten, früher „Mehr → Löschfristen“), **Fristen** (Löschfrist für abgemeldete Kinder; Löschfristen der
  Mitarbeitenden, der Bewerbungen, der Infogespräche und der Kasse, der Vormerkungen, Anwesenheiten, Zeiterfassung,
  Teamsitzungen und des Gruppenbuchs, „Mitarbeitende endgültig löschen“, „Lohnunterlagen bewahrt ein
  Lohnbüro auf“ – früher unter *Einstellungen → Einrichtung* bzw. *Einstellungen → Personal*; dazu Links zu den
  Einwilligungsfragen, den Dokumentarten, dem Tablet und den Rechten), **Datenschutzhinweise** (Link zu den
  Datenschutzhinweisen des Trägers und Vorlagen zum Ausdrucken, Abschnitt 8), **Datensicherung** (früher *Einstellungen →
  Einrichtung*) und **Datenauskunft** (siehe „Datenauskunft nach Art. 15 DSGVO“ unten). **„gilt für alle Einrichtungen“** steht nur an dem, was wirklich für alle gilt: der Löschfrist für
  abgemeldete Kinder und der Datensicherung („Jetzt löschbar“ zeigt ohnehin alle Einrichtungen). Die Löschfristen der
  Mitarbeitenden, Bewerbungen und Kasse gelten **je Einrichtung** – welche, steht darüber (siehe oben). In den
  Einstellungen steht an der alten Stelle eine Karte mit Link hierher; alte Links auf die früheren Abschnitte führen
  hierher, und die Suche der Einstellungen findet „Löschfrist“, „Datensicherung“ usw. weiterhin. Wer Fristen geändert
  und noch nicht gespeichert hat, wird vor dem Wechsel des Reiters und beim Verlassen der Seite gefragt.
- **Wer was sieht:** Der Träger alle fünf Reiter (Menü *Mehr*). Die Leitung nur **Fristen**, und dort nur die
  Löschfristen ihrer Einrichtung (Mitarbeitende, Bewerbungen, Infogespräche, Kasse) zum Lesen; sie kommt über
  *Einstellungen → Mitarbeitende → Löschfristen (Mitarbeitende, Bewerbungen, Kasse)* hin (kein Menüpunkt).

- Unter **Mehr → Datenschutz & Löschen** sieht der Träger alles, was nach Ablauf einer Frist gelöscht werden darf – aus
  **allen Einrichtungen** auf einer Seite: die Daten ausgeschiedener Mitarbeiter (je Art eine Zeile: Persönliche
  Daten, Zeitdaten, Beurteilungen, ausgezahlte Überstunden, zuletzt der Mitarbeiter-Eintrag), die Akten abgemeldeter
  Kinder, archivierte Kassen und erledigte Anfragen zum Unterschreiben (das gesendete PDF, ein Jahr nach der letzten
  Unterschrift oder Ablehnung), Vormerkungen ohne Aufnahme und – je Einrichtung, nur wenn fällig – alte Anwesenheiten,
  Zeiterfassung, Teamsitzungen und Gruppenbuch (siehe „Löschfristen für Daten, die nie durch einen Austritt fällig
  werden“). Eine Zeile steht nur da, wenn es dazu noch Daten gibt. Die Leitung hat diesen Reiter nicht.
- „Persönliche Daten“ (Geburtstag, PIN, Benutzerkonto …) sind ab dem Tag nach dem Ausscheiden löschbar. Das Konto einer
  Leitung oder eines Mitarbeiters ist ab diesem Tag schon gesperrt; mit dieser Zeile löschst du es.
- Je Zeile: Einrichtung, was (Name und Art der Daten) und **löschbar ab**. Mit **„Einrichtung“** oben zeigst du nur
  eine Einrichtung.
- **„Jetzt löschbar“** sind die Zeilen, deren Tag erreicht ist, je mit **„Löschen“**. Jedes Löschen fragt vorher nach;
  bei einer Kasse tippst du wie früher ihren Namen ein. **Lade vorher eine Datensicherung herunter** – gelöscht ist
  gelöscht.
- **„Alle fälligen löschen“** löscht genau die Zeilen, die gerade unter „Jetzt löschbar“ stehen (mit dem Filter nur
  die der gewählten Einrichtung). Die Rückfrage zählt auf, wie viele es je Art sind (z. B. „3 × Mitarbeiterdaten,
  1 × Kinderakte“). Der Mitarbeiter-Eintrag einer Person wird erst löschbar, wenn alles andere von ihr gelöscht ist –
  er steht dann beim nächsten Mal unter „Jetzt löschbar“.
- **„Später löschbar“** zeigt die übrigen Zeilen nach Datum, ohne Knopf.
- Solange etwas löschbar ist, steht beim Träger im Kasten **„Erinnerungen“** (Seite „Kinder“) „‹n› Einträge dürfen
  gelöscht werden“ mit einem Link auf die Seite.

### Datenauskunft nach Art. 15 DSGVO

Will ein Elternteil wissen, was über sein Kind gespeichert ist, oder eine Mitarbeiterin, was über sie gespeichert ist
(Auskunft nach **Art. 15 DSGVO**, Kopie der Daten nach **Art. 20 DSGVO**), erstellt der Träger unter *Mehr →
Datenschutz & Löschen → Datenauskunft* eine ZIP-Datei mit allem zu dieser Person.

- **Wen:** ein **Kind** (aktiv, abgemeldet, vorgemerkt oder in eine andere Einrichtung gewechselt – nach einem Wechsel
  kommen beide Kinderakten hinein, mit den Kontaktpersonen), eine **Mitarbeiterin / einen Mitarbeiter** (aktiv oder
  ausgeschieden, mit ihren Zugängen), eine **Bewerbung, Hospitation oder ein Praktikum**, das nicht zur Einstellung
  geführt hat, oder eine **Familie aus einem Infogespräch**, für die es noch keine Kinderakte gibt – aus **allen
  Einrichtungen**. Auch ein **Zugang ohne Mitarbeiter-Eintrag** (z. B. der Träger) lässt sich wählen. Die Auswahl hat
  eine Suche; Geburtstag, Einrichtung und Stand stehen dabei.
- **Was in der ZIP-Datei steht:**
  - **„Übersicht.pdf“** zum Lesen und Ausdrucken: oben die Person, wann und von wem erstellt; nach Bereichen geordnet
    (Stammdaten, Kontakte, Dokumente, Bögen, Anwesenheit, Dienstplan mit den freigegebenen Monatsplänen, Zeiterfassung,
    Urlaub, Gespräche, Zugriffe …) mit deutschen Überschriften und Daten; am Ende die **Hinweise** und was nicht enthalten
    ist. Lange Bereiche zeigen die ersten 250 Einträge, alle stehen im Ordner „Daten“. Kann der Server kein PDF erzeugen
    (kein Chromium, oder es dauert länger als zwei Minuten), liegt die Übersicht als „Übersicht.html“ bei.
  - **Ordner „Daten“**: alles maschinenlesbar – eine JSON-Datei mit allen Bereichen und je Bereich eine CSV-Datei
    (Semikolon, UTF-8 – öffnet sich in Excel).
  - **Ordner „Dokumente“**: jede gespeicherte Datei zur Person (Dokumente der Akte, PDF-Formulare, Anhänge von
    Unfallanzeigen, Unterlagen aus Infogespräch und Bewerbung, Dateien zum Unterschreiben) mit lesbarem Namen. Vertrauliche
    Dokumente liegen in einem eigenen Unterordner „Vertraulich – vor Herausgabe prüfen“.
- **Zwei Ausnahmen, in den Hinweisen genannt:** **Passwörter, PINs und andere Geheimnisse** stehen nur als „gesetzt“ oder
  „nicht gesetzt“ darin. **Daten anderer Personen** sind enthalten, aber markiert: **„enthält Daten anderer Personen – vor
  Herausgabe prüfen“**. Das sind z. B. Kontaktpersonen ohne Sorgerecht, Eltern mit eigenen Angaben (Anschrift,
  Geburtsdatum, Beruf …) und die Bankdaten – beides gehört nur einem Elternteil und ist vor der Herausgabe an den anderen
  zu prüfen –, Unfallanzeigen mit ihren früheren Fassungen und
  Fotos, § 34-Meldungen „Erkrankung in der Wohngemeinschaft“, Einträge im Gruppenbuch oder Teamprotokoll und Bögen,
  Notizen oder Elterngespräche **anderer Kinder**, in denen der Name des Kindes vorkommt, und freie Texte zum Kind
  (Notizen, Bögen, Bemerkungen), in denen der **Name eines anderen Kindes** derselben Einrichtung vorkommt (z. B. ein
  Geschwisterkind). Diese Namenssuche findet keine Spitznamen und kann gleichlautende Wörter markieren – vor der
  Herausgabe also trotzdem lesen. Vertrauliches (Kontaktverbot, vertrauliche Dokumente und Notizen, Notizen zu Elterngesprächen) ist
  markiert: **„vertraulich – vor Herausgabe prüfen“**. Diese Stellen ansehen und, wo nötig, schwärzen oder weglassen
  (Art. 15 Abs. 4 DSGVO).
- **Empfänger und Zugriffe:** Die Einträge des Zugriffsprotokolls zur Person und die Änderungsverläufe sind mit den
  Namen der Konten enthalten, die zugegriffen oder geändert haben – das ist die Auskunft über die Empfänger (Art. 15 Abs. 1
  lit. c DSGVO); sie sind entsprechend markiert.
- **Eigene Bearbeitungen:** Bei einer Mitarbeiterin steht auch, wann sie Daten anderer angelegt, geändert, geöffnet oder
  freigegeben hat (z. B. „Notiz zu einem Kind geschrieben“, mit Zeitpunkt und dem betroffenen Kind) – ohne den Inhalt
  dieser Daten und als Daten anderer Personen markiert. Die Übersicht zeigt die Anzahl je Art und die neuesten 250,
  „Daten/Eigene Bearbeitungen.csv“ alle.
- **Sicher herausgeben:** Die Datei enthält besonders schützenswerte Daten. Nur **ausgedruckt** oder auf einem
  **verschlüsselten USB-Stick** herausgeben, **nicht als gewöhnliche E-Mail**; danach vom Computer löschen. Die App
  speichert die Datei nicht (sie wird beim Herunterladen erzeugt), und der Browser hält sie nicht im Zwischenspeicher.
  Die Seite holt die Datei selbst und meldet „Fertig“ erst, wenn sie da ist. Den Export liefert der Server nur dieser
  Seite der App: Ein Aufruf über einen Link oder von einer fremden Webseite aus wird abgelehnt.
- **Im Zugriffsprotokoll:** Jeder Export steht dort als **„Datenexport erstellt“** bei der Person – jedes Mal (bei einem
  Zugang ohne Mitarbeiter-Eintrag unter „Zugang“, bei einer Bewerbung unter „Personalakten“, bei einem Infogespräch unter
  „Kinderakten“).
- **Frist:** Die Auskunft ist ohne unangemessene Verzögerung, spätestens **innerhalb eines Monats** zu geben (Art. 12
  Abs. 3 DSGVO). Im Zweifel die bzw. den Datenschutzbeauftragten fragen.

### Die Seite einer Person

Ein Tipp auf den Namen öffnet die Seite der Person. Sie ist in bis zu sieben Reiter aufgeteilt, jeder mit einem oder
mehreren Abschnitten (auf dem Handy untereinander):

- **Stammdaten:** die Stammdaten (Name, Kürzel, ausgeschieden am, Gruppe, Geburtstag; mit Recht auch die persönlichen
  Daten der Personalakte), Kinder, Notfallkontakte, Qualifikation (Personalschlüssel) und beim Träger „in andere
  Einrichtung verschieben“.
- **Vertrag & Lohn:** Vertragsangaben (mit „befristet bis“ und **Probezeit**), **Elternzeit** und **Lohn und Steuer**
  (Personalakte) – jeweils nur mit dem Recht dafür; ohne eines davon (die Leitung in der Grundeinstellung) gibt es den
  Reiter nicht.
- **Zeiten & Urlaub:** Wochenstunden, Stundenkonto heute und am Ende eines wählbaren Monats, Stundenkonto-Buchungen,
  Urlaubskonto eines wählbaren Jahres (Anspruch, Übertrag, genommen, verplant, frei verfügbar), Urlaubsanspruch mit
  „Zusatztag nur für dieses Jahr“, Stempel-PIN und „Stempeln und Pausen“.
- **Nachweise:** **Noch zu unterschreiben** (nur wer zum Unterschreiben senden darf und nur, solange etwas offen ist:
  die offenen Anfragen mit „bis“, Überfälliges rot, mit **Erinnern** und **Zurückziehen**), **Pflichtdokumente**,
  Pflichttermine und Fortbildungen, **Personalakte** (die Dokumente, nur die Fächer, für die du das Recht hast, siehe
  unten).
- **Gesundheit:** **Unfälle** (Recht „Unfallanzeigen“), **Krankheitstage** eines wählbaren Jahres (mit Link zur Liste
  aller), **Längere Abwesenheit**, **BEM** und **Mutterschutz** (Recht „Krankheitstage …“) – nur mit dem jeweiligen
  Recht; Krankheitstage, Längere Abwesenheit, BEM und Mutterschutz nie auf der eigenen Seite.
- **Gespräche** und **Zugang**.

Ältere Links mit einem früheren Reiter oder Abschnitt (z. B. `?tab=bem`, `?tab=hours`, `?tab=stamping`) öffnen den
Reiter, in dem der Abschnitt jetzt steht. Ein alter Link auf „Vertrag & Lohn“ öffnet für jemanden ohne die Vertragsangaben
(die Leitung in der Grundeinstellung) „Zeiten & Urlaub“, wo die früher dort stehenden Wochenstunden und das
Stundenkonto jetzt sind.

Einen Reiter, von dem du keinen Abschnitt sehen darfst, gibt es für dich nicht. Die App merkt sich keinen Reiter; sie
öffnet immer mit „Stammdaten“, außer ein Link führt direkt zu einem Reiter oder Abschnitt (z. B. aus dem Hinweis auf
Pflichttermine oder aus „Was noch fehlt“). Was du in einem Reiter eingibst, bleibt beim Wechsel in einen anderen Reiter
stehen. **Jeder Abschnitt hat sein eigenes Speichern, und das speichert nur seine Felder** – Eingaben in einem anderen
Abschnitt oder Reiter werden dabei nicht mitgespeichert und auch nicht gelöscht. Gibt es noch nicht gespeicherte
Änderungen, fragt die App vor dem Wechsel des Reiters nach.

### Pflichttermine: Betriebsarzt und Belehrung Infektionsschutz

Die vorgegebenen Pflichttermine (*Einstellungen → Mitarbeitende → Pflichttermine*) sind Betriebsarzt, Erste-Hilfe-Kurs,
Erweitertes Führungszeugnis, Masernimpfung (Nachweis), Erst- und Nachuntersuchung nach dem JArbSchG (siehe
„Jugendarbeitsschutz“) und **„Belehrung Infektionsschutz (§ 34 Abs. 5a IfSG)“**. Was das Gesetz für Betriebsarzt,
Belehrung und die beiden Untersuchungen verlangt, steht in den Einstellungen am **ⓘ** neben „vorgegeben“ in der Zeile der
jeweiligen Art; über der Liste steht nur noch ein kurzer Hinweis mit „Mehr erfahren“.

- **Erweitertes Führungszeugnis** (seit 27.11.2026): Eingetragen wird nur das **Datum**, keine Bemerkung – das Feld fehlt
  im Formular, und die App lehnt eine Bemerkung ab (§ 72a Abs. 5 SGB VIII erlaubt nicht mehr; keine Rechtsberatung). Die
  Einträge haben dieselbe Löschfrist wie der Einsicht-Vermerk bei den *Pflichtdokumenten*: löschbar ab dem Tag nach dem
  Ausscheiden, **spätestens 3 Monate danach** (siehe *Löschfristen*, Zeile „Einsicht-Vermerke“); alle anderen
  Pflichttermine bleiben bei 3 Jahren. Bemerkungen von früher löscht die App **nicht** von selbst: Sie stehen unter
  *Datenschutz & Löschen → Jetzt löschbar* als Hinweis „Notizen beim Pflichttermin ‚Erweitertes Führungszeugnis‘“ mit
  „Notiz löschen“ (das Datum bleibt); bei der Person steht derselbe Knopf in den Einträgen. Das gilt **nur für die
  vorgegebene Art** „Erweitertes Führungszeugnis“: Legst du selbst eine weitere Art an (z. B. „Führungszeugnis
  Ehrenamt“), behält sie das Feld „Bemerkung“ und die üblichen 3 Jahre (Beurteilungen) – nimm dafür die vorgegebene Art
  oder trage dort keine Bemerkung ein.

- **Betriebsarzt** (arbeitsmedizinische Pflichtvorsorge wegen biologischer Arbeitsstoffe in der Kita, ArbMedVV Anhang
  Teil 2 Abs. 1 Nr. 3 Buchst. f, AMR 2.1): die **erste vor dem ersten Arbeitstag** (höchstens 3 Monate vorher), die
  **zweite spätestens 12 Monate nach Aufnahme der Tätigkeit**, danach **spätestens alle 36 Monate**. In den
  Einstellungen steht dafür „der zweite [12] Monate nach Arbeitsbeginn, dann alle [36] Monate“; beides lässt sich
  ändern (die Werte sind Höchstwerte, die Betriebsärztin oder der Betriebsarzt kann kürzere festlegen). Mit dem Häkchen
  **„Zweiter Termin ab Arbeitsbeginn“** schaltest du diese Regel für eine Art ein oder aus (ohne Häkchen gilt nur „alle
  [36] Monate“).
  - So rechnet die App: Arbeitsbeginn ist „beschäftigt seit“ (sonst die ersten Wochenstunden). Zu dieser Beschäftigung
    zählen nur Vorsorgen ab 3 Monaten vor dem Arbeitsbeginn. Ist genau eine davon eingetragen und liegt sie vor dem Ende
    der ersten 12 Monate, ist es die erste: die zweite ist **12 Monate nach dem Arbeitsbeginn** fällig. Liegen alle
    eingetragenen Vorsorgen mehr als 3 Monate vor dem Arbeitsbeginn, zählt keine davon als erste (AMR 2.1): Die Vorsorge
    ist **zum Arbeitsbeginn** fällig und steht vorher wie eine fehlende im Hinweis („noch kein Eintrag“). Sonst – ab der
    zweiten Vorsorge dieser Beschäftigung, oder wenn die einzige später liegt – ist die nächste **36 Monate nach der
    neuesten** fällig.
  - **Für schon länger Beschäftigte** reicht es also, die letzte Vorsorge einzutragen: die nächste ist 36 Monate später
    fällig.
  - Beim Update wurde der Abstand nur dort auf „12, dann 36“ umgestellt, wo noch die alte Vorgabe 24 Monate stand; ein
    selbst gewählter Abstand blieb (das Häkchen kann man dort selbst setzen).
- **Belehrung Infektionsschutz (§ 34 Abs. 5a IfSG):** vor dem ersten Arbeitstag, danach mindestens alle 2 Jahre (24
  Monate). Das Protokoll bewahrt der Arbeitgeber 3 Jahre auf. Beim Update bekam jede Einrichtung diese Art dazu (eine
  eigene Art mit genau diesem Namen wurde zur vorgegebenen). **Für alle, die schon da sind, steht sie danach als „noch
  kein Eintrag“ im Hinweis, bis die letzte Belehrung eingetragen ist.** Wer die Belehrung schon unter einem eigenen
  Namen geführt hat (z. B. „Infektionsschutzbelehrung“ oder „Belehrung § 35 IfSG“, die frühere Fundstelle): die
  Einträge bei der neuen Art nachtragen und die eigene Art löschen. Gibt es neben der vorgegebenen eine eigene Art mit
  „Belehrung“ im Namen, sagt das ein Hinweis in den Einstellungen.
- **Schon vor dem ersten Arbeitstag:** Betriebsarzt und Belehrung erscheinen für neue Mitarbeitende schon 3 Monate vor
  „beschäftigt seit“ (sonst vor den ersten Wochenstunden) im Hinweis, fällig zum ersten Arbeitstag. Eine Vorsorge vor
  dem ersten Arbeitstag trägst du mit ihrem Datum ein.
- **Als Termin im Jahreskalender** (seit 27.11.2026): Ein Erste-Hilfe-Kurs im Haus, eine Belehrung für alle … lässt
  sich als Termin mit dem Häkchen **„Pflichttermin“** eintragen (nicht das Führungszeugnis und die Untersuchungen nach
  dem JArbSchG). Vorher steht bei den Teilnehmenden „geplant am …“ (in
  der Liste *Mitarbeitende*, Spalte „Pflichttermine“, bei der Person und auf ihrer Seite „Meine Pflichttermine“),
  danach bestätigst du die Teilnahme, und die App trägt den Pflichttermin für alle mit Haken ein – genau wie von Hand.
  Einzelheiten in Abschnitt 17, „Pflichttermine als Termine“.
- **Meine Pflichttermine** (Mitarbeitende mit eigenem Konto, unter **Meins**, nur lesen): Oben steht ein roter Kasten
  **„Fällig“** mit genau dem, was die Startseite als „Pflichttermine überfällig“ zählt – überfällige Termine („Betriebsarzt
  – seit 01.01.2026 fällig“) und noch nie eingetragene nach den ersten 4 Wochen der Beschäftigung („Erste-Hilfe-Kurs –
  noch nie“), jeweils mit einem schon geplanten Termin („…, geplant am 15.12.2026“). Darunter alle Arten mit „Zuletzt“
  und **„Nächster Termin“**: der im Kalender für die Person geplante Pflichttermin („geplant am …“), sonst das
  Fälligkeitsdatum. „Bald fällig“ und die Bemerkungen sehen weiter nur Leitung und Träger. Die eigenen Notfallkontakte
  stehen auf einer eigenen Seite (siehe *Notfallkontakte*).

Quellen: ArbMedVV mit Anhang, AMR 2.1 (Fristen der Pflichtvorsorge); § 34 Abs. 5a IfSG. Stand 19.11.2026.

### Notfallkontakte

Im Reiter **Stammdaten** steht unter den Stammdaten der Abschnitt **„Notfallkontakte“**: wen ihr anruft, wenn der
Person im Dienst etwas passiert. Je Kontakt: **Name** und **Telefon** (beides Pflicht), **Beziehung** (z. B. „Ehemann“,
„Mutter“), **Telefon 2** und ein **Hinweis** (z. B. „nur abends erreichbar“). Mit den Pfeilen ↑↓ legst du die
Reihenfolge fest – **der erste Kontakt wird zuerst angerufen**; höchstens 10 Kontakte je Person. Sehen und ändern können die
Notfallkontakte **Leitung und Träger** und **die Person selbst**; das Tablet zeigt sie nur mit Zustimmung (siehe unten).

- **Mitarbeiter mit eigenem Konto** pflegen ihre eigenen Notfallkontakte selbst: unter **Meins → „Meine
  Notfallkontakte“** (eine eigene Seite; früher stand das auf „Meine Pflichttermine“) hinzufügen, ändern, mit ↑↓ sortieren und löschen – mit denselben Feldern und Pflichtangaben
  wie hier. Nur die eigenen, nie die von jemand anderem. Am Kita-Tablet geht das nicht (auch nicht nach dem
  Aufschließen), und wer kein Konto hat, kann sie nicht selbst ändern – dann trägt sie die Leitung ein.
- Bei jedem Kontakt steht **„zuletzt geändert von ‹Name› am ‹Datum›“** (bei Kontakten von vor dieser Funktion fehlt die
  Zeile). Unter der Liste klappt **„Änderungen“** auf: wer wann einen Kontakt hinzugefügt, geändert, gelöscht oder die
  Reihenfolge geändert hat (angezeigt die neuesten 50, aufbewahrt die neuesten 200; ohne die alten Werte). Das sehen
  Leitung und Träger.

**„Notfallkontakte
drucken“** (oben auf der Seite *Mitarbeitende* und im Abschnitt selbst) öffnet die Liste **„Notfallkontakte aller
Mitarbeitenden“** (A4 hochkant): alle, die nicht ausgeschieden sind, in der Reihenfolge der Liste *Mitarbeitende*, je mit
ihren Kontakten in der Anruf-Reihenfolge – wer keinen hat, steht mit „keine Notfallkontakte erfasst“ darin. Nach dem
Ausscheiden gehören die Notfallkontakte mit ihren „Änderungen“ zu den **„Persönlichen Daten“** (löschbar ab dem Tag
nach dem Ausscheiden, siehe „Löschfristen“).

#### Notfallkontakte am Tablet nur mit Zustimmung

Am Kita-Tablet sehen die Kolleginnen und Kollegen die Notfallkontakte einer Person **nur, wenn diese zugestimmt hat**
(voreingestellt: nein). Die Liste **„Notfallkontakte Team“** gibt es nur mit Name und PIN:

- **Auf der Startseite** als eigene Kachel **„Notfallkontakte Team“**: Namen antippen, PIN eingeben, **„Notfallkontakte
  zeigen“** – die Liste erscheint sofort, **ohne dass das Tablet aufgeschlossen wird** (die Kinderdaten bleiben zu). Mit
  **„Schließen“** oder **„Start“** ist sie wieder weg, von selbst nach der Sperrzeit der Einrichtung, **spätestens nach
  2 Minuten** (auch wenn man in der Liste weiterblättert). Öffnen darf sie jede Person, die heute mit PIN auf der Liste
  des Tablets steht – wie beim Aufschließen auch Aushilfen aus einer anderen Einrichtung, die heute hier eingeplant sind.
  Eine falsche PIN zählt wie beim Stempeln und Aufschließen mit (nach 5 falschen Versuchen ist die PIN gesperrt). Öffnet
  eine andere Person die Liste, endet ein Aufschließen der Kinder, das noch auf der Startseite stand (wie beim Stempeln).
- **Nach dem Aufschließen** (wie die Kinderdaten, mit derselben Sperrzeit) als Kachel unter „Kinder“ und als Knopf in der
  Leiste oben auf jeder aufgeschlossenen Seite, ohne neue PIN.

Die Liste zeigt nur Mitarbeiter der Einrichtung, die nicht ausgeschieden sind und mindestens einen
Kontakt haben: Name, Kontakt, Beziehung und Telefonnummern zum Antippen – **nie den Hinweis**, nichts anderes.
Ein Widerruf gilt sofort. Ändert die Person ihre Kontakte selbst, zeigt das Tablet sofort den neuen Stand (die
Zustimmung bleibt, wie sie ist); löscht sie alle, fällt sie aus der Liste. Im **Zugriffsprotokoll** steht, wer die Liste
geöffnet hat (mit Name und PIN jedes Öffnen als „Mitarbeiter-Liste“ mit „Notfallkontakte Team geöffnet (Name und
PIN)“, sonst die Person, die aufgeschlossen hat), und jede falsche PIN.

- **Mitarbeiter mit Konto** schalten unter **Meins → „Meine Notfallkontakte“ → „Notfallkontakte am
  Tablet“** den Schalter „Meine Notfallkontakte am Kita-Tablet zeigen“ selbst ein und aus; darüber stehen ihre Kontakte.
- **Leitung und Träger** tragen im Abschnitt „Notfallkontakte“ der Person ein: **„Zustimmung liegt schriftlich vor am
  ‹Datum›“** (für Personen ohne Konto oder wenn die Zustimmung auf Papier gegeben wurde; das Datum darf nicht in der
  Zukunft liegen) und bei Bedarf **„Widerruf schriftlich eintragen“**. Hat die Person selbst in der App zugestimmt, steht
  dort „Zugestimmt am ‹Datum› (selbst)“ ohne Änderungsmöglichkeit: nur die Person selbst nimmt das zurück.
- **Der Widerruf der Person gilt immer:** Hat sie in der App widerrufen, kann die Leitung die Zustimmung nicht wieder
  einschalten, sondern nur eine **neue schriftliche Zustimmung mit einem späteren Datum** als dem Widerruf eintragen
  (am Tag des Widerrufs selbst also noch nicht).
- Jede Zustimmung und jeder Widerruf steht mit Wer und Wann in einem **Protokoll**, das nie geändert wird. Es wird mit der
  Person gelöscht (Löschfristen, „Sofort“, mit den Notfallkontakten).

### Personalakte

Die Seite einer Person ist zugleich ihre **digitale Personalakte**. Was jemand davon sieht, hängt an eigenen Rechten;
fehlt das Recht, schickt der Server die Daten gar nicht erst (sie sind also auch nicht im Seitenquelltext).
Voreingestellt gilt:

| Teil | Wo | Träger | Leitung | Mitarbeiter, Tablet |
|---|---|---|---|---|
| Vorname, Nachname, Geburtsjahr (mit dem Geburtstag das volle Geburtsdatum); Geschlecht (weiblich, männlich, divers, keine Angabe), Anschrift (Straße, PLZ, Ort), Telefon, E-Mail | Reiter **Stammdaten**, oben beim Namen; ab Geschlecht im Kasten „Persönliche Daten“ | ja | ja | nein |
| Staatsangehörigkeit, Schwerbehinderung (ja/nein, Grad der Behinderung 20–100, „gleichgestellt“, gültig bis) | Reiter **Stammdaten**, Abschnitt „Staatsangehörigkeit und Schwerbehinderung“ | ja | nein | nein |
| „befristet bis“, „Probezeit bis“ | Reiter **Vertrag & Lohn**, Vertragsangaben | bearbeiten | wie unter *Rechte und Rollen* eingestellt (Grundeinstellung: nein; „Vertragsangaben ansehen“ = nur lesen, „Vertragsangaben bearbeiten“ = auch ändern) | nein |
| Steuer-ID, Steuerklasse, Sozialversicherungsnummer, Krankenkasse, IBAN, Kontoinhaber, Konfession (Kirchensteuer) | Reiter **Vertrag & Lohn**, Abschnitt „Lohn und Steuer“ | ja | nein | nein |
| Dokumente in den Fächern „Pflichtdokumente“ und „Qualifikationen und Fortbildungen“ | Reiter **Nachweise**: „Pflichtdokumente“ im Kasten „Pflichtdokumente“, „Qualifikationen“ im Abschnitt „Personalakte“ | ja | ja | nein |
| Dokumente in den Fächern „Vertrag und Nachträge, Stellenbeschreibung“, „Bewerbung“, „Korrespondenz“, „Arbeitsrechtliche Maßnahmen“, „Gehalt“ | Reiter **Nachweise**, Abschnitt „Personalakte“ | ja | nein | nein |

Mitarbeiter sehen nichts davon – auch nicht ihre eigene Akte; am Tablet und auf den „Mein …“-Seiten steht nichts davon.
Ausnahme: Füllt eine Person unter „Meine Unfälle“ ihre eigene Unfallanzeige aus, stehen dort ihr Geburtsdatum, ihre
Anschrift, ihre Krankenkasse, ihre Tätigkeit und „In der Einrichtung seit“ schon drin. Diese Unfallanzeige lesen auch alle,
die Unfälle der Mitarbeitenden verwalten dürfen (Grundeinstellung: Leitung und Träger) – die Leitung sieht dort also auch
die Krankenkasse, die Tätigkeit und „In der Einrichtung seit“. In der eigenen laufenden **Einarbeitungs-Checkliste**
(„Zu unterschreiben“, am Tablet nach der PIN) sieht die Person außerdem ihre Funktion (die Tätigkeit) und ihr
Eintrittsdatum.
Am Tablet bleibt der Geburtstag **ohne Jahr** als Erinnerung.

- **Stammdaten:** Das Geburtsjahr steht neben Tag und Monat des Geburtstags; daneben erscheint das volle Geburtsdatum
  (TT.MM.JJJJ). „Speichern“ speichert die persönlichen Daten zusammen mit den Stammdaten. PLZ (5 Ziffern) und E-Mail
  werden auf ihr Format geprüft; der Hinweis steht am Feld.
- **Vorname, Nachname, Geschlecht** (seit 09.12.2026, z. B. für die Listen): eigene Felder neben dem **Namen**, der
  weiter überall angezeigt wird und unverändert bleibt. Beim Update wurden Vorname und Nachname einmal aus dem Namen
  vorbelegt, getrennt am **letzten Leerzeichen** („Anna Maria Müller“ → Vorname „Anna Maria“, Nachname „Müller“; ein
  Name ohne Leerzeichen wird ganz zum Nachnamen) – bitte einmal prüfen, z. B. bei Doppelnamen oder „von …“. Vorbelegt
  wurden alle aktuellen Mitarbeitenden und Ausgeschiedene, deren persönliche Daten noch da sind; wessen „Persönliche
  Daten“ schon gelöscht wurden, bekommt keine Namen zurück (unter *Datenschutz & Löschen* taucht dadurch nichts wieder
  auf). Eine neue Person bekommt sie beim Anlegen genauso aus dem Namen vorbelegt (das Formular „Mitarbeiter:in anlegen“
  bleibt, wie es ist). Ändert man später den **Namen**, ziehen Vorname und Nachname mit, solange sie noch so sind, wie sie
  aus dem alten Namen vorbelegt waren („Anna Müller“ → „Anna Schmidt“); von Hand geänderte bleiben, und passen sie dann
  nicht mehr zum Namen, steht ein Hinweis an den Feldern. Geschlecht ist voreingestellt „keine
  Angabe“.
- **Lohn und Steuer:** Steuer-ID und Sozialversicherungsnummer zeigen nur die letzten 3 Zeichen, die IBAN nur Länderkennung
  und die letzten 4 (z. B. „DE•• •••• •••• •••• •• 3000“), Steuerklasse und Konfession sind ganz verdeckt.
  **„anzeigen“** beim Wert (oder **„Alle anzeigen“**) zeigt den vollen Wert; beim Verlassen des Reiters ist wieder alles
  verdeckt. **„Bearbeiten“** öffnet das Formular; hast du dort etwas geändert und willst in einen anderen Reiter, fragt
  die App vorher (danach ist das Formular geschlossen und die Änderung verworfen). Geprüft werden die IBAN (Prüfziffer), die Steuer-ID (11 Ziffern mit Prüfziffer), die
  Sozialversicherungsnummer (12 Zeichen mit Prüfziffer) und die Steuerklasse (1–6); ein falscher Wert lässt sich nicht
  speichern, der Hinweis steht am Feld. Ein leeres Feld ist immer erlaubt. Die Werte werden erst geladen, wenn du den
  Reiter **Vertrag & Lohn** öffnest.
- **Dokumente:** Je Fach ein Abschnitt mit **„Hochladen“** (das Fach „Pflichtdokumente“ steht seit 08.12.2026 im Kasten
  *Pflichtdokumente*, siehe dort): PDF, JPG oder PNG bis 30 MB, dazu Titel, Datum und eine
  freiwillige Notiz. Je Dokument: Titel antippen oder ↗ öffnet es in einem neuen Tab, ⤓ lädt es herunter, der Stift
  ändert Titel, Datum, Notiz oder das Fach (zur Auswahl stehen nur Fächer, für die du das Recht hast), der Papierkorb
  löscht es nach einer Rückfrage. Gelöschte Dateien sind sofort aus der Datenbank entfernt (ältere Sicherungen enthalten
  sie noch, siehe Abschnitt 8).
- **Rechte:** Jeder Teil hat ein eigenes Recht („Anschrift, Kontakt und Geburtsdatum“, „Staatsangehörigkeit und
  Schwerbehinderung“, „Lohn und Steuer“ und je Fach „Dokumente: …“). Das Fach „Pflichtdokumente“ hat
  sein eigenes Recht („Dokumente: Pflichtdokumente“, unter *Rechte und Rollen* der Schalter „Dokumente Pflichtdokumente“),
  voreingestellt für Leitung und Träger. Die Übersicht der Rechte unter *Benutzer* zeigt, wer was voreingestellt darf.
- **Löschfristen:** Nach dem Ausscheiden gehören Vorname, Nachname, Geschlecht (der Name bleibt), Geburtsjahr, Anschrift, Kontakt, Staatsangehörigkeit,
  Schwerbehinderung, „befristet bis“, „Probezeit bis“ und – solange ein Lohnbüro die Lohnunterlagen aufbewahrt
  (voreingestellt) – alles aus „Lohn und Steuer“ zu den **„Persönlichen Daten“** (löschbar ab dem Tag nach dem
  Ausscheiden; ohne Lohnbüro bleibt „Lohn und Steuer“ 6 Jahre, siehe *Löschfristen*). Die Dokumente in den Fächern Bewerbung, Pflichtdokumente, Qualifikationen, Korrespondenz und Maßnahmen gehen
  mit den **„Beurteilungen“** (3 Jahre), die in den Fächern Vertrag und Gehalt mit den **„ausgezahlten Überstunden“**
  (voreingestellt 8 Jahre; unter „Jetzt löschbar“ heißt die Zeile „ausgezahlte Überstunden, Verträge, Gehalt“). Gelöscht wird
  wie immer von Hand durch den Träger unter **Mehr → Datenschutz & Löschen** (siehe oben).

### Pflichtdokumente

Welche Dokumente jede Person in der Personalakte haben muss (z. B. Arbeitsvertrag, erweitertes Führungszeugnis,
Masernnachweis), legt die Einrichtung als **Pflichtdokumente** fest. Die App zeigt dann je Person, was da ist, was fehlt
und was bald abläuft.

- **Einstellen:** *Einstellungen → Mitarbeitende → Pflichtdokumente* (Leitung und Träger, Recht „Einstellungen der
  Einrichtung“). Je Pflichtdokument: **Name**, das **Fach** der Personalakte, in das es gehört (bei einem neuen ist
  „Pflichtdokumente“ vorgewählt, wenn du dieses Fach sehen darfst; ein anderes Fach lässt sich wählen), **gilt für** (alle oder nur
  bestimmte Qualifikationen; wer keine Qualifikation eingetragen hat, braucht nur die für alle), freiwillig **gültig für**
  (Monate, z. B. 60 beim Führungszeugnis; leer = unbegrenzt), freiwillig eine **Vorlage** zum Ausfüllen oder Unterschreiben
  und **aktiv** (ein inaktives wird nirgends verlangt). Nach **Reihenfolge ändern** ändert ▲/▼ die Reihenfolge (unter den Pflichtdokumenten, die du
  siehst). Löschen fragt nach; die schon abgelegten Dokumente bleiben in der Akte, nur nicht mehr als Pflichtdokument
  zugeordnet. Namen sind eindeutig (unter den Pflichtdokumenten, die du siehst). Bekommt ein Pflichtdokument ein anderes
  Fach, verlieren die schon zugeordneten Dokumente im alten Fach die Zuordnung (sie bleiben in der Akte).
- **Fach „Pflichtdokumente“:** Jede Personalakte hat dafür ein eigenes Fach. Sehen und befüllen dürfen es alle mit dem
  Recht „Dokumente: Pflichtdokumente“ (Schalter „Dokumente Pflichtdokumente“; voreingestellt Leitung und Träger, nicht
  Gruppenleitung und Mitarbeiter). Nur der **Arbeitsvertrag** bleibt im Fach „Vertrag und Nachträge, Stellenbeschreibung“, weil er
  Gehaltsangaben enthält.
- **Beispiele:** Jede Einrichtung – auch jede neu angelegte – startet mit acht aktiven Beispielen, die du ändern oder
  löschen kannst: Arbeitsvertrag (Fach Vertrag), Erweitertes Führungszeugnis (60 Monate, nur Einsicht vermerken, siehe
  unten), Masernnachweis, Belehrung Infektionsschutz, Verpflichtung auf den Datenschutz, Erste-Hilfe-Nachweis
  (24 Monate), Schweigepflichterklärung und Einarbeitung (alle im Fach Pflichtdokumente; „Einarbeitung“ wird nur
  verlangt, wenn für die Person eine *Einarbeitungs-Checkliste* gestartet ist, siehe unten).
- **Nachweis: Datei oder „nur Einsicht vermerken“:** Je Pflichtdokument stellst du ein, ob eine **Datei in der
  Personalakte** abgelegt wird (wie bisher) oder **nur die Einsicht vermerkt** wird (keine Datei, keine Vorlage). Das
  Beispiel „Erweitertes Führungszeugnis“ ist „nur Einsicht vermerken“. Grund (keine Rechtsberatung): Nach § 72a Abs. 5
  SGB VIII darf der Träger beim erweiterten Führungszeugnis nur speichern: **den Umstand der Einsichtnahme**, **das Datum
  des Führungszeugnisses** und **ob eine einschlägige Verurteilung** (§ 72a Abs. 1) vorliegt; eine Kopie darf nicht
  aufbewahrt werden, und die Daten sind spätestens drei Monate nach Ende der Tätigkeit zu löschen (wird sie nicht
  aufgenommen: unverzüglich). Im Zweifel mit der Datenschutzbeauftragten klären.
  - **Haken „§ 72a SGB VIII (Führungszeugnis)“** (seit 27.11.2026): Nur ein Pflichtdokument „nur Einsicht vermerken“
    mit diesem Haken bekommt die Texte mit § 72a und die Löschfrist des Gesetzes (löschbar ab dem Tag nach dem
    Ausscheiden, spätestens 3 Monate danach, rot und mit Erinnerung, wenn überfällig). Beim Update bekam ihn das Beispiel
    „Erweitertes Führungszeugnis“ (am Namen erkannt wie beim Update am 26.11.2026), neue Einrichtungen bekommen ihn beim
    Beispiel gleich mit. Ein selbst angelegtes Pflichtdokument „nur Einsicht vermerken“ hat ihn nicht: neutrale Texte („in
    Ordnung (keine Beanstandung)“, „Beanstandung – bitte prüfen“) und die üblichen 3 Jahre (Beurteilungen). Setzen oder
    entfernen kann ihn **nur der Träger** (wer das Recht „Löschen nach Fristen“ hat) in den Einstellungen des
    Pflichtdokuments (die Leitung sieht ihn nur); **Umbenennen ändert ihn nicht**. In der Liste der Pflichtdokumente steht
    dann „Führungszeugnis (§ 72a)“. **Entfernt** der Träger den Haken, fragt die App vorher und sagt, wie viele vorhandene
    Vermerke dann die Frist von 3 Monaten verlieren und wie üblich 3 Jahre aufbewahrt werden; ohne Bestätigung speichert
    sie nicht.
  - **Bei der Person:** Statt Hochladen, Zuordnen, Ausfüllen und Senden gibt es **Einsicht vermerken**: **„Datum des
    Führungszeugnisses“** (Pflicht, nicht in der Zukunft), **„Eingesehen am“** (freiwillig, nicht in der Zukunft und
    nicht vor dem Datum des Führungszeugnisses) und das **Ergebnis**: **„keine einschlägige Eintragung (§ 72a Abs. 1 SGB
    VIII)“** oder **„einschlägige Eintragung vorhanden“**. Keins von beiden ist vorausgewählt – auch nicht bei **Neu
    vermerken**, dort muss es erneut gewählt werden; vorher lässt sich nicht speichern, und die App lehnt einen Vermerk
    ohne Ergebnis ab (er wird nie als „Eintragung“ gewertet). Gespeichert werden nur diese Angaben und wer sie wann
    vermerkt hat. Mit „keine einschlägige Eintragung“ gilt das Pflichtdokument als vorhanden; die Gültigkeit (beim
    Führungszeugnis 60 Monate) läuft **ab dem Datum des Führungszeugnisses**, „läuft ab“ und „abgelaufen“ wie bei
    Dokumenten. Mit „einschlägige Eintragung vorhanden“ steht dort **„Eintragung vorhanden – bitte prüfen“** (rot, zählt
    wie „fehlt“ in der Mitarbeiterliste und unter „Was noch fehlt“); mehr wird nicht gespeichert. **Neu vermerken**
    ersetzt den Vermerk, **Vermerk löschen** nimmt ihn zurück. Darunter steht der **Verlauf**: „vermerkt / geändert /
    Vermerk gelöscht / beim Wechsel der Einrichtung übernommen von … am …“ – nur wer und wann, nichts vom Inhalt; er wird
    mit dem Vermerk nach dem Ausscheiden gelöscht (siehe *Löschfristen*).
  - **Wechsel der Einrichtung:** Verschiebt der Träger die Person in eine andere Einrichtung, geht der Vermerk mit, wenn
    es dort ein aktives Pflichtdokument „nur Einsicht vermerken“ mit dem Haken „§ 72a“ gibt, das für die Person gilt
    (gleicher Name zuerst; bei einem Pflichtdokument ohne Haken nur eines mit gleichem Namen). Sonst wird der Vermerk
    **entfernt** – die neue Einrichtung könnte ihn nicht anzeigen, die alte sieht die Person nicht mehr –, und der Träger
    bekommt nach dem Verschieben den Hinweis „Einsicht-Vermerk zum Führungszeugnis wurde entfernt, weil …“ (nur, wenn er
    das Fach sehen darf); hatte der entfernte Vermerk „einschlägige Eintragung vorhanden“, steht im Hinweis „… (mit
    einschlägiger Eintragung)“ – auch das nur, wenn er das Fach sehen darf. Dann in der neuen Einrichtung neu vermerken.
    Darum **vor dem Wechsel prüfen**, ob die neue Einrichtung dieses Pflichtdokument „nur Einsicht vermerken“ hat.
  - **Verlauf ohne Pflichtdokument:** Wird ein Pflichtdokument gelöscht, gehen seine Vermerke mit (je eine Zeile „mit
    dem Pflichtdokument gelöscht“ im Verlauf). Der Verlauf eines gelöschten Pflichtdokuments – und der eines beim
    Wechsel entfernten Vermerks – steht unter *Datenschutz & Löschen → Jetzt löschbar* als „Verlauf zu entfernten
    Einsicht-Vermerken“ (nur wer und wann, für alle, die das Fach sehen dürfen) und wird mit den Daten der Person nach dem
    Austritt gelöscht. Dateien mit Lösch-Markierung behalten nach dem Löschen des Pflichtdokuments ihren Hinweis mit
    § 72a.
  - **Wer es sieht:** Sehen, vermerken und löschen darf, wer das Fach des Pflichtdokuments sehen darf (beim
    Führungszeugnis das Recht „Dokumente: Pflichtdokumente“, Schalter „Dokumente Pflichtdokumente“; voreingestellt
    Leitung und Träger). Wer dieses Recht über ein Bündel oder eine Ausnahme bekommt, sieht also auch „Eintragung
    vorhanden – bitte prüfen“ – gib es nur Personen, die das wissen dürfen. Dateien, die gelöscht werden sollen, sieht
    man nur, wenn man das Fach sehen darf, in dem sie gerade liegen (das braucht man auch zum Öffnen und Löschen).
  - **Was die App ablehnt:** Hochladen, Zuordnen, Ausfüllen und „Zum Unterschreiben senden“ für so ein Pflichtdokument
    (der Senden-Dialog bietet es gar nicht erst an). Eine Datei, die nicht aufbewahrt werden darf (siehe unten), lässt
    sich nur noch öffnen, verschieben und löschen – nicht **bearbeiten**, keinem Pflichtdokument zuordnen und nicht
    versenden; in der Personalakte trägt sie den Hinweis „nicht aufbewahren“. War eine Anfrage „Zum Unterschreiben
    senden“ mit „Als Pflichtdokument ablegen“ beim Umstellen noch offen, legt die App die unterschriebene Kopie
    **ohne Zuordnung** in das Fach, setzt sie auf die Löschliste und zeigt dem Absender in der Übersicht „nicht als
    Pflichtdokument abgelegt“ mit Erklärung.
  - **Umstellen:** Stellst du ein Pflichtdokument auf „nur Einsicht vermerken“ um, zählen seine schon abgelegten Dateien
    nicht mehr und kommen auf die Löschliste. Stellst du es zurück auf „Datei“, sind seine Dateien wieder normale
    Dateien; schon vermerkte Einsichten bleiben **sichtbar (nur lesen)**, „Eintragung vorhanden – bitte prüfen“ bleibt
    stehen, und **Vermerk löschen** funktioniert weiter, bis sie gelöscht sind.
  - **Inaktiv oder nicht mehr zutreffend:** Setzt du ein Pflichtdokument auf inaktiv, oder gilt es nicht mehr für die
    Person (andere Qualifikation oder „Gilt für“ geändert), bleibt ihr Vermerk bei der Person trotzdem **sichtbar (nur
    lesen)**: ganz unten, mit „Art nicht mehr aktiv“ bzw. „gilt nicht mehr für diese Person“, dem Ergebnis (auch
    „einschlägige Eintragung vorhanden“) und **Vermerk löschen**. Er zählt nicht als fehlend, neu vermerken geht dort
    nicht. Unter *Datenschutz & Löschen → Jetzt löschbar* stehen solche Vermerke als „Einsicht-Vermerke zu
    Pflichtdokumenten, die nicht mehr abgefragt werden“ (mit Ergebnis, **Zur Person** und **Vermerk löschen**; nur für
    alle, die das Fach sehen dürfen). So verschwindet kein Vermerk unbemerkt.
  - **Alte Dateien:** Beim Update am 26.11.2026 wurde nur das Beispiel „Erweitertes Führungszeugnis“ (am Namen erkannt,
    verglichen wie in der App, in jedem Fach) auf „nur Einsicht vermerken“ umgestellt; selbst angelegte Pflichtdokumente
    blieben bei „Datei“. Schon hochgeladene Führungszeugnisse löscht die App **nicht** von selbst; sie zählen auch nicht
    mehr. Beim Update am 27.11.2026 bekam jede dieser Dateien eine feste **Lösch-Markierung**; dieselbe Markierung
    bekommen die Dateien eines Pflichtdokuments, das später auf „nur Einsicht“ umgestellt wird, und eine nachträglich
    unterschriebene Kopie (siehe oben). Die Markierung bleibt, auch wenn die Datei in ein anderes Fach verschoben oder
    ihre Zuordnung gelöst wird – die Datei verschwindet erst mit dem Löschen von der Liste (zurückgenommen wird die
    Markierung nur, wenn das Pflichtdokument wieder auf „Datei“ gestellt wird). Die Dateien stehen bei der Person gelb
    markiert („Als Datei gespeichert – nach § 72a Abs. 5 SGB VIII nicht aufbewahren …“) mit **Datei ansehen** und
    **Datei jetzt löschen**, und unter **Mehr → Datenschutz & Löschen → Jetzt löschbar** (Träger) oben als Hinweis
    „Führungszeugnisse als Datei gespeichert“ – aus **allen** Einrichtungen, die man sehen darf, wie die Liste darunter;
    bei einer anderen als der gerade gewählten steht deren Name („zum Öffnen oben die Einrichtung wechseln“), sonst Links
    zur Person und zur Datei. Aufräumen: bei der Person die Einsicht vermerken (Datum des Führungszeugnisses aus der
    Datei), dann „Datei jetzt löschen“. Ältere Datensicherungen enthalten die Datei noch (siehe Abschnitt 8).
  - **Vorhandene Vermerke (Update 27.11.2026):** Vermerke von vorher hatten nur den Tag der Einsicht. Beim Update wurde
    dieser Tag auch als „Datum des Führungszeugnisses“ übernommen (der Tag der Einsicht bleibt erhalten). Stimmt das nicht,
    bei der Person **Neu vermerken** mit dem echten Datum aus dem Führungszeugnis – sonst läuft die Gültigkeit etwas zu
    lange.
  - **Löschfrist:** Der Vermerk einer ausgeschiedenen Person ist **ab dem Tag nach dem Ausscheiden löschbar und muss
    spätestens 3 Monate danach gelöscht sein**; „Jetzt löschbar“ zeigt „spätestens bis …“ und färbt die Zeile rot, wenn
    der Tag vorbei ist (bei nicht aufgenommener Tätigkeit sofort, mit „sofort löschen (Tätigkeit nicht aufgenommen)“),
    dazu kommt eine rote Erinnerung für den Träger. Nur mit dem Haken „§ 72a“ (siehe oben). Siehe
    *Löschfristen*, Zeile „Einsicht-Vermerke“. Gelöscht wird wie immer von Hand. Der Pflichttermin „Erweitertes
    Führungszeugnis“ hat seit 27.11.2026 dieselbe Frist und keine Bemerkung mehr (siehe *Pflichttermine*).
- **„Führungszeugnis anfordern“** (freigegeben 2026-12-30): Brief, mit dem eine Person das erweiterte Führungszeugnis
  beantragt, mit der Bestätigung nach § 30a Abs. 2 BZRG. Der Knopf steht bei der Person im Reiter **Nachweise** über den
  Pflichtdokumenten und, für Personen, die noch nicht in der App sind, oben auf der Seite **Mitarbeitende**.
  - **Wer:** nur Leitung und Träger – nach der **Rolle**, nicht über „Rechte“: Gruppenleitung und Mitarbeiter bekommen ihn
    auch mit zusätzlichen Rechten nicht (der Server lehnt ab, 403), das Tablet nie. Nur für Personen der gewählten
    Einrichtung.
  - **Was eingesetzt wird:** Vorname und Nachname, Geburtsdatum und Adresse nur mit dem Recht „Anschrift und Kontakt“ (sonst
    der Name aus der Mitarbeiterliste, mit der Bitte, ihn zu ergänzen), die Tätigkeit nur mit
    „Vertragsangaben ansehen“ (voreingestellt der Träger; „Erzieher/in mit besonders schwierigen …“ erscheint als
    „Erzieher/in“). Was fehlt, nennt das Fenster; man trägt es dort ein, ohne dass es in die Personalakte kommt. Einrichtung, Ort, Unterzeichner,
    Kopf, Fuß und Ränder kommen aus *Einstellungen → Einrichtung → Briefe*, ebenso der Standardtext.
  - **Anlass:** Neueinstellung, Erneuerung, Praktikum oder Ehrenamt – davon hängen ein Satz und die Zeile „Anlass“ ab. Jeder
    Text lässt sich vor dem Drucken ändern. Ohne Briefdatum druckt die App eine Linie „Ort, Datum“ zum Ausfüllen. Zu Gebühren
    und Fristen schreibt die App nichts; wer dazu etwas sagen will, fügt einen Absatz hinzu.
  - **Drucken:** im Druckfenster des Browsers, eine Seite A4 hochkant, dort auch als PDF. Der Brief wird **nicht
    gespeichert**, und nichts Eingetragenes geht an den Server. Bei einer Person aus der App steht der Ausdruck im
    **Zugriffsprotokoll** („Aus der Personalakte gedruckt“, „Führungszeugnis anfordern“, ohne Inhalt).
- **Umstellung am 26.11.2026:** Beim Update kamen die vorhandenen Pflichtdokumente ins Fach „Pflichtdokumente“ – samt
  den ihnen zugeordneten Dokumenten, damit nichts auf „fehlt“ springt. Umgezogen sind nur Pflichtdokumente mit
  bekanntem Inhalt: alle aus dem Fach Qualifikationen, aus den Fächern Bewerbung und Korrespondenz nur die Beispiele
  „Erweitertes Führungszeugnis“ und „Masernnachweis“, aus dem Fach Vertrag nur die Beispiele „Verpflichtung auf den
  Datenschutz“ und „Schweigepflichterklärung“ (ohne Gehaltsangaben). Erkannt wurden die Beispiele am Namen, verglichen
  wie in der App (ohne Rücksicht auf Groß- und Kleinschreibung und Leerzeichen am Rand); ein umbenanntes Beispiel blieb in
  seinem Fach und zählt dort wie bisher. Geblieben sind ein Pflichtdokument namens „Arbeitsvertrag“ (egal in welchem
  Fach) und selbst angelegte Pflichtdokumente in den Fächern Bewerbung, Korrespondenz, Vertrag, Gehalt und
  Arbeitsrechtliche Maßnahmen – samt ihren Dokumenten und Anfragen (ihr Inhalt ist unbekannt; sie sieht weiter nur, wer
  das Fach sieht, voreingestellt der Träger). Wer sie ins neue Fach legen will, ändert das Fach beim Pflichtdokument
  (die schon zugeordneten Dokumente verlieren dabei die Zuordnung). Nicht zugeordnete Dokumente blieben, wo sie waren. Offene Anfragen „Zum
  Unterschreiben senden“ eines umgezogenen Pflichtdokuments legen die unterschriebene Kopie ebenfalls im neuen Fach ab.
  Rechte: Den neuen Schalter „Dokumente Pflichtdokumente“ bekam jede Rolle und jede Person, die vorher „Dokumente
  Qualifikationen“ oder „alle übrigen Dokumente“ hatte (auch mit einer gespeicherten Einstellung oder einer Ausnahme
  für die Person) – so verliert niemand ein Pflichtdokument, das er vorher sah. Die Leitung sieht damit in der
  Grundeinstellung wie bisher Belehrung Infektionsschutz und Erste-Hilfe-Nachweis und jetzt **zusätzlich**
  Führungszeugnis, Masernnachweis, Verpflichtung auf den Datenschutz und Schweigepflichterklärung (so vom Träger
  gewünscht; vorher lagen sie in den Fächern Bewerbung und Vertrag, die nur der Träger sieht). Die Dokumente zu Datenschutz und Schweigepflicht gehen nach dem Ausscheiden jetzt mit den
  „Beurteilungen“ (3 Jahre) statt mit den „ausgezahlten Überstunden“.
- **Bei der Person:** Reiter **Nachweise**, Kasten **Pflichtdokumente**: je Pflichtdokument, das für sie gilt, der Stand –
  **vorhanden** (mit Datum), **fehlt**, **läuft ab am …** (in den letzten zwei Monaten der Gültigkeit) oder
  **abgelaufen am …**. Es zählt das neueste zugeordnete Dokument im Fach des Pflichtdokuments (sein Datum, sonst der
  Tag des Hochladens). Wird ein Dokument in ein anderes Fach verschoben, ist es danach keinem Pflichtdokument mehr
  zugeordnet. Ein Dokument zählt nur für **ein** Pflichtdokument.
  - **Hochladen** legt eine neue Datei im Fach des Pflichtdokuments ab und ordnet sie zu (ohne Titel heißt sie wie das
    Pflichtdokument).
  - **Vorhandenes Dokument zuordnen** wählt ein Dokument, das schon im richtigen Fach liegt. Ist es schon einem anderen
    Pflichtdokument zugeordnet, steht das dabei, und die App fragt nach, bevor sie es umhängt (das andere fehlt dann).
  - **Ausfüllen** (nur mit einer Vorlage, die du sehen darfst) öffnet die Vorlage in der Ausfüll-Ansicht. Beim Speichern
    ist das Fach des Pflichtdokuments vorgewählt; die Kopie wird beim Speichern zugeordnet. Wählst du ein anderes Fach,
    wird sie nicht zugeordnet (die App sagt es).
  - **Zum Unterschreiben senden** (nur mit Vorlage und dem Recht dazu) schickt die Vorlage an die Person; die
    unterschriebene Kopie wird von selbst zugeordnet (siehe *Zum Unterschreiben senden*).
  - **Dateien im Kasten** (seit 08.12.2026): Das Fach „Pflichtdokumente“ steht nicht mehr zusätzlich unten im Abschnitt
    „Personalakte“ (dort steht nur ein Hinweis; alle anderen Fächer bleiben, wie sie sind), sondern im Kasten selbst.
    Direkt unter jedem Pflichtdokument dieses Fachs stehen seine zugeordneten Dateien – die zählende zuerst, frühere
    (z. B. nach einer Erneuerung) eingeklappt unter **frühere Dateien (n)** – je mit Größe, „hochgeladen von … am …“ und
    Notiz wie bisher im Fach, mit **Öffnen** und **⋯** für alles, was das Fach bisher bot: **Herunterladen**, **Im PDF
    bearbeiten** (PDF weiter ausfüllen, ersetzt die Datei),
    **Zum Unterschreiben senden** (mit dem Recht dazu), **Ändern** (Titel, Datum, Notiz, Fach – das Datum bestimmt die
    Gültigkeit) und **Löschen** (mit derselben Rückfrage). Ein Pflichtdokument in einem **anderen** Fach (z. B. der
    Arbeitsvertrag im Fach Vertrag) behält alle Knöpfe an der Zeile (auch **Öffnen**) und zeigt den Hinweis „Datei im
    Fach ‹Fach›“ – die Dateizeile steht nur dort im Abschnitt „Personalakte“, nicht ein zweites Mal im Kasten.
    Ganz unten im Kasten steht **Weitere Dateien im Fach**: alle übrigen Dateien des Fachs „Pflichtdokumente“ (keinem
    Pflichtdokument zugeordnet, oder einem, das bei der Person nicht mehr abgefragt wird), mit denselben Knöpfen und dazu
    **Einem Pflichtdokument zuordnen**: Datei steht fest, du wählst das Pflichtdokument (eines mit Datei, im selben Fach;
    bei einer schon zugeordneten fragt die App wie oben nach). Mit **Datei hochladen** legst du dort eine Datei ins Fach,
    ohne sie zuzuordnen (Titel, Datum, Notiz). Der Teil steht da, sobald du das Fach sehen darfst – ohne solche Dateien
    nur mit dem Knopf. Eine Datei, die nicht aufbewahrt werden darf, steht wie bisher gelb beim Pflichtdokument „nur
    Einsicht vermerken“ – mit **Öffnen**, **⋯** (Herunterladen, Ändern, also auch in ein anderes Fach verschieben) und
    **Datei jetzt löschen** –, sonst mit dem Hinweis „nicht aufbewahren“ unter „Weitere Dateien“ (Öffnen, Herunterladen,
    Ändern, Löschen); bearbeiten, zuordnen und versenden geht für sie wie bisher nicht. Können die Pflichtdokumente
    einmal nicht geladen werden, sagt der Kasten das (mit **Erneut versuchen**) und zeigt alle Dateien des Fachs unter
    „Weitere Dateien im Fach“ – keine verschwindet. Verschoben oder gelöscht wurde dabei nichts; die Suche, Löschfristen
    und Exporte bleiben gleich.
    **Rechte wie bisher:** Die Dateien des Fachs sieht nur, wer das Recht „Dokumente: Pflichtdokumente“ hat; Kasten und
    Abschnitt erscheinen unter derselben Bedingung (Recht auf mindestens ein Fach), daher sieht niemand eine Datei mehr
    oder weniger als vorher.
- **Mitarbeiterliste:** Spalte **Pflichtdokumente** mit der Zahl der fehlenden oder abgelaufenen (die Namen beim
  Darüberfahren, am Handy darunter) und der Filter **Nur mit fehlenden Pflichtdokumenten**. Es zählen nur Mitarbeitende,
  die noch nicht ausgeschieden sind.
- **Was noch fehlt:** je Pflichtdokument ein Punkt „‹n› Mitarbeitende ohne gültiges Dokument „‹Pflichtdokument›““ (fehlt
  oder abgelaufen),
  mit den Namen und dem Link auf den Reiter Nachweise der Person.
- **Rechte:** Es gelten die Rechte der Fächer („Dokumente: …“). Ein Pflichtdokument in einem Fach, das du nicht sehen
  darfst, erscheint für dich nirgends – nicht in den Einstellungen, nicht bei der Person, nicht in der Liste und nicht
  unter „Was noch fehlt“. Ohne Recht auf irgendein Fach fehlt die Spalte ganz. Jede Einrichtung hat ihre eigenen
  Pflichtdokumente.

### Einarbeitungs-Checkliste

Für neue Mitarbeitende startest du eine Liste mit allen Schritten der Einarbeitung (seit 29.12.2026). Bei jedem Schritt
unterschreiben **zwei Personen**: die neue Person und wer den Schritt erklärt hat. Ist alles erledigt, legt die App ein
PDF in der Personalakte ab.

- **Vorlagen einstellen:** *Einstellungen → Mitarbeitende → Einarbeitungs-Checklisten* (gleiche Rechte wie die
  Pflichtdokumente). Du kannst mehrere anlegen (z. B. für Fachkräfte und für Praktikum), umbenennen, ordnen, kopieren,
  inaktiv stellen und löschen. Schritte tippst du ein, fügst sie als **Text** ein (jede Zeile ein Schritt, eine Zeile
  mit „:“ am Ende wird ein Abschnitt) oder liest sie aus einer **Word- (.docx), Excel- oder CSV-Datei**. Du siehst
  immer erst eine Vorschau zum Korrigieren. Die Datei wird nicht gespeichert. Höchstens 400 Schritte je Liste.
- **Aus Word:** Überschriften und kurze Zeilen direkt vor einer Tabelle oder Aufzählung werden Abschnitte. Schritte sind die
  erste Spalte jeder Tabelle (ohne Kopfzeile) und alle Aufzählungen. Kopftabelle (nur bekannte Angaben
  wie „Name“, „Gruppe“, „Eintrittsdatum“), leere Zeilen, Linien und Unterschriftsfelder bleiben weg. Titel, „Hinweis zur Nutzung“ und „Bestätigung“ übernimmt die App in die Felder der
  Vorlage, wenn diese noch leer sind. Alte .doc-Dateien und Dateien mit Passwort speicherst du erst in Word neu als .docx.
- **Jeden Punkt ändern:** Text, Hinweis und Name des Abschnitts tippst du direkt in der Liste. Über **„⋯“** fügst du an
  jeder Stelle etwas ein, machst einen Schritt zum Abschnitt (und zurück) oder löschst. Mit **Reihenfolge ändern**
  verschiebst du Schritte und ganze Abschnitte. Lange Listen zeigen die Abschnitte zuerst geschlossen.
- **Texte der Vorlage (freiwillig):** Der **Hinweis zur Nutzung** steht über der Liste. Die **Bestätigung am Ende** ist ein
  letzter Schritt: Erst wenn alles andere erledigt ist oder entfällt, unterschreiben ihn die neue Person und die Leitung
  oder die Ansprechperson. Wählen lassen sich dort die Ansprechperson und Mitarbeitende mit einem Zugang als Leitung oder
  Träger; gibt es davon niemanden, alle. Hat eine Seite unterschrieben, lässt sich darüber nichts mehr öffnen oder ergänzen, bis diese
  Unterschrift zurückgenommen ist.
- **Änderungen an einer Vorlage** gelten nur für neue Listen. Eine gestartete Liste behält ihre Schritte.
- **Pflichtdokument:** Jede Vorlage nennt das Pflichtdokument, als das die fertige Liste zählt (vorgewählt
  „Einarbeitung“). Dieses hat den Haken **„Nur verlangen, wenn eine Einarbeitungs-Checkliste gestartet ist“**: Wer keine
  Liste hat, dem fehlt nichts – auch nicht den Mitarbeitenden, die schon lange da sind. Solange die Liste läuft, steht
  es bei der Person auf „fehlt“. Die App hat „Einarbeitung“ beim Update in jeder Einrichtung angelegt. Gab es dort schon
  ein Pflichtdokument mit diesem Namen, blieb es unverändert und wird wie bisher von allen verlangt; setz dann den Haken
  selbst. Ohne Pflichtdokument kommt das PDF ins Fach „Pflichtdokumente“.
- **Starten:** beim Anlegen einer Person (Feld „Einarbeitungs-Checkliste“) oder später in der Akte unter **Nachweise →
  Pflichtdokumente** mit **Einarbeitung starten**. Es läuft höchstens eine Liste je Person. Fertige und abgebrochene
  bleiben stehen, danach kannst du eine neue starten.
- **Kopf der Liste:** Name, Gruppe und Qualifikation kommen aus der Akte. Dazu gibst du, wenn du willst, die
  **Ansprechperson / Pat*in** und das **geplante Abschlussgespräch** an. Die Ansprechperson wird beim Unterschreiben zuerst
  vorgeschlagen. Die ganze Liste sieht sie dadurch nicht. Unter **Angaben und Anmerkungen** änderst du beides, solange die Liste
  läuft, und schreibst **Anmerkungen / noch offene Punkte**. Hat jemand die Bestätigung am Ende unterschrieben, geht das
  nicht mehr. Die neue Person sieht den Kopf und die Anmerkungen, beides steht im PDF.
- **Funktion und Eintrittsdatum** sind Vertragsangaben. In der Akte und beim Drucken sieht sie nur, wer die Vertragsangaben sehen
  darf, dazu die Person selbst in ihrer Liste. Im **abgelegten PDF** stehen sie nie: Das Fach „Pflichtdokumente“ darf auch
  öffnen, wer dieses Recht nicht hat. Dort steht stattdessen die Qualifikation.
- **Unterschreiben – die neue Person:** unter **Meins → Zu unterschreiben** oder am Kita-Tablet mit PIN. Dort steht
  „Einarbeitung: ‹Name der Liste›“. Sie zeichnet ihre Unterschrift **einmal**, wählt je Schritt, wer ihn erklärt hat, und
  tippt auf **Unterschreiben**. Wählen kann sie alle aktiven Mitarbeitenden der Einrichtung, nur nicht sich selbst.
- **Unterschreiben – wer erklärt hat:** Diese Person findet unter „Zu unterschreiben“ den Eintrag „Einarbeitung von
  ‹Name›: 3 Schritte“ und unterschreibt genauso. Sie sieht nur Text, Hinweis und Abschnitt dieser Schritte und den Namen. Mit
  **Habe ich nicht erklärt** gibt sie einen Schritt zurück; die neue Person wählt dann jemand anderen. Das geht auch,
  wenn die gewählte Person ausgetreten ist oder die Einrichtung gewechselt hat.
- **Unterschrieben wird, was zu sehen war:** Hat die Leitung den Text eines Schritts, seinen Hinweis oder den Abschnitt geändert,
  während die Seite offen war, nimmt die App die Unterschrift nicht an („Der Text wurde geändert. Bitte lies ihn noch
  einmal.“) und zeigt den neuen Text. Bei der Bestätigung am Ende gilt das für die neue Person auch bei den Anmerkungen; sie
  stehen dort direkt dabei. Wer erklärt hat, sieht die Anmerkungen nicht, nur den Satz, dass es welche gibt.
- **Die gezeichnete Unterschrift** merkt sich die App nur, solange die Seite offen ist. Am Tablet ist sie mit „Fertig“
  oder dem Ende der Sperrzeit weg. Bei jedem Tipp wird sie mit diesem Schritt gespeichert (PNG, höchstens 200 KB). Datum und
  Uhrzeit setzt der Server. **Niemand kann für jemand anderen unterschreiben**, auch die Leitung nicht. Es ist eine einfache
  elektronische Signatur.
- **Was die Leitung kann** (wer das Fach des Pflichtdokuments nutzen darf), solange die Liste läuft: einen Schritt mit
  Grund auf **Entfällt** setzen (und zurück), einen **Schritt nur für diese Person ergänzen**, den **Text ändern**, solange
  niemand den Schritt unterschrieben hat (der alte Text bleibt im Verlauf), eine Unterschrift aus
  Versehen mit Grund **zurücknehmen** (Name und Grund bleiben im Verlauf), die Einarbeitung mit Grund **abbrechen**. **Löschen**
  geht nur, solange die Liste nicht fertig ist und noch nie jemand unterschrieben hat.
- **Fertig** ist die Liste, sobald jeder Schritt beide Unterschriften hat oder entfällt. Die App erstellt das PDF im Hintergrund und legt es einmal in der Akte ab. Klappt das nicht, geht nichts
  verloren: In der Akte und im Überblick steht dann **PDF erstellen**. Das PDF sieht aus wie eine
  Liste auf Papier: Kopf, je Abschnitt eine Tabelle mit beiden Unterschriften, Anmerkungen, Bestätigung. Eine laufende Liste kannst du jederzeit **drucken**; dabei wird nichts abgelegt.
- **Fertig und doch falsch:** Auch in einer fertigen Liste kannst du eine Unterschrift **zurücknehmen** oder ein „Entfällt“
  **wieder öffnen**. Es darf, wer das auch in der laufenden Liste darf. Die App fragt nach: Die Liste läuft dann wieder, das abgelegte
  PDF wird gelöscht, das Pflichtdokument steht auf „fehlt“. Ist alles erledigt, legt die App ein neues PDF ab. Im Verlauf
  steht „wieder geöffnet“, im Zugriffsprotokoll auch das gelöschte PDF, wenn es eines gab. Wurde die Liste erst fertig, während
  deine Seite offen war, öffnet die App sie nicht einfach: Sie zeigt erst den Hinweis, dann entscheidest du noch einmal. Ist die Bestätigung am Ende unterschrieben, nimmst du zuerst
  diese Unterschriften zurück. Es geht nicht, wenn für die Person schon eine andere Liste läuft oder sie ausgetreten ist.
  Alles andere (Texte, Kopf, Anmerkungen) änderst du erst, wenn die Liste wieder läuft.
- **Überblick:** *Mitarbeitende → Unterschriften* zeigt unter „Laufende Einarbeitungen“ den Stand und wessen Unterschrift
  fehlt. Eine fertige Liste steht dort, solange ihr PDF noch nie abgelegt wurde, mit **PDF erstellen**.
  Hast du ein abgelegtes PDF selbst gelöscht, steht sie dort nicht mehr; in der Akte bleibt der Knopf. Wann ein PDF abgelegt wurde, steht im Verlauf. Im Menü und unter „Offen für dich“ zählt jede Liste **einmal**, nicht jeder Schritt.
- **Ohne Zugang und ohne PIN** kann niemand unterschreiben, ein gesperrter Zugang zählt nicht. Der Kasten in der Akte und
  der Überblick sagen das. In den Auswahllisten steht bei solchen Personen „kein Zugang, keine PIN“; vorgeschlagen werden sie nicht.
- **Sperrvermerk:** Mit einem Sperrvermerk kann nur noch der Träger etwas an der Liste ändern. Unterschreiben geht für die Person
  selbst und für die Erklärenden weiter, wie bei Dokumenten zum Unterschreiben.
- **Wechsel in eine andere Einrichtung:** Die Liste geht mit. Wer aus der alten Einrichtung gewählt war und noch nicht
  unterschrieben hat, muss neu gewählt werden. Gibt es in der neuen Einrichtung ein Pflichtdokument mit gleichem Namen, zählt sie
  dafür.
- **Auskunft und Löschen:** Die Datenauskunft der neuen Person enthält ihre Listen mit Schritten, Unterschriften und
  Verlauf; die der Erklärenden nur die eigenen Unterschriften und den Text dieser Schritte. Nach dem Austritt gehören die
  Listen zu „Beurteilungen und Zeugnisse“ (3 Jahre). Wird jemand gelöscht, der erklärt hat, bleibt dessen Unterschrift mit
  dem Namen in der Liste der anderen Person stehen – wie in einem unterschriebenen PDF.
- **Protokoll:** Starten, Ändern, Abbrechen und Löschen stehen als „Personalakte geändert“ im Zugriffsprotokoll, das
  Drucken als „Aus der Personalakte gedruckt“. Was mit den Schritten geschah, steht im **Verlauf** der Liste.

### Probezeit und Entgeltgruppe

- **„Probezeit bis“** (Reiter **Vertrag & Lohn**, Vertragsangaben; der Träger trägt es ein, sehen darf es, wer die
  Vertragsangaben sieht): der letzte Tag der Probezeit. Ist das Feld leer und „In der Einrichtung seit“ eingetragen,
  schlägt die App einen Tag vor – sechs Monate minus einen Tag (01.03. → 31.08.), bei Auszubildenden (Qualifikation
  „Azubi“) vier Monate minus einen Tag (§ 20 BBiG). Der Vorschlag steht nur im Feld und wird erst mit „Speichern“
  übernommen; du kannst ihn ändern. Bei bestehenden Personen, deren Probezeit nach dem Vorschlag schon vorbei wäre,
  bleibt das Feld leer.
- **Hinweise** (gelb, speichern geht trotzdem): länger als 6 Monate (die kürzere Kündigungsfrist gilt höchstens 6
  Monate, § 622 Abs. 3 BGB); bei Auszubildenden länger als 4 Monate oder kürzer als 1 Monat (§ 20 BBiG); Ende vor dem
  Eintritt.
- **Erinnerung:** 4 Wochen vor dem Ende erscheint im Kasten „Erinnerungen“ (Seite *Kinder*) **„Probezeit von ‹Name›
  endet am ‹TT.MM.JJJJ›“** mit „zum Vertrag“ – für den Träger und für die Leitung, wenn sie die Vertragsangaben sieht
  (nicht am Tablet), bis einschließlich zum letzten Tag. Wer vorher ausscheidet, wird nicht erinnert.
- **Löschen:** „Probezeit bis“ gehört zu den Vertragsangaben und geht mit den „Persönlichen Daten“.
- **„Stufe 1 beginnt am“** (Vertragsangaben; sehen und ändern darf es, wer auch die anderen Vertragsangaben sehen und ändern
  darf): Bleibt das Feld leer, beginnen die Stufenjahre wie bisher mit „In der Einrichtung seit“, nach einer Ausbildung oder
  einem Studium hier am Tag nach dem Ende (mit „Anerkennungsjahr zählt als Stufe 1“ ein Jahr früher). Steht dort ein Datum,
  zählen alle Stufen ab diesem Tag – zum Beispiel, wenn jemand schon während des Studiums Vollzeit gearbeitet hat (Studium bis
  31.07.2026, Vollzeit ab 01.09.2025: Stufe 2 am 01.09.2026 statt am 01.08.2027) oder frühere Arbeitszeit angerechnet wird; der
  Tag darf vor dem Eintritt liegen. Das Kästchen zum Anerkennungsjahr ist dann ausgeblendet und zählt nicht. Der
  Stufenvorschlag und die Spalte „Nächste Stufe“ richten sich danach, Elternzeit verschiebt die Stufe weiterhin. Die
  eingetragene Stufe ändert sich nicht von selbst („Diese Stufe übernehmen“). Ob die Zeit wirklich zählt, bitte mit der
  Personalabteilung klären. Das Feld geht mit den „Persönlichen Daten“.
- **Entgeltgruppe S 10:** Seit dem 01.05.2026 steht S 10 nicht mehr in der Tabelle des TVöD SuE (S 5 und S 6 gibt es
  ebenfalls nicht). Neu wählen lässt sich S 10 nicht mehr. Ist bei einer Person noch S 10 gespeichert, bleibt der Wert
  stehen und wird als **„S 10 (nicht mehr in der Tabelle)“** angezeigt; beim Speichern anderer Angaben bleibt er
  unverändert, bis der Träger eine andere Entgeltgruppe wählt.

### Elternzeit

- **Wo:** Reiter **Vertrag & Lohn**, Abschnitt **„Elternzeit“**. Eintragen und ändern darf, wer die Vertragsangaben
  bearbeiten darf (der Träger); sehen darf es, wer die Vertragsangaben sieht (die Leitung mit „Vertragsangaben
  ansehen“).
- **„Elternzeit eintragen“:** Kind wählen (aus dem Abschnitt „Kinder“ der Personalakte; ohne Recht auf die persönlichen
  Daten oder für ein anderes Kind das Geburtsdatum eingeben), Beginn, Dauer in Monaten **oder** Enddatum (das andere
  rechnet die App aus: Ende = Beginn + Monate − 1 Tag, 31.01. + 1 Monat → 28./29.02.). Als Beginn schlägt die App den
  Tag nach dem Mutterschutz nach dieser Geburt vor – nur wer die Krankheitstage sehen darf (Mutterschutz ist eine
  Gesundheitsangabe); sonst und ohne eingetragenen Mutterschutz den Tag der Geburt.
- **Prüfungen:** Ende nicht vor dem Beginn, Beginn nicht vor der Geburt, Ende spätestens am Tag vor dem 8. Geburtstag,
  keine Überschneidung mit einer anderen Elternzeit der Person (Speichern geht dann nicht). **Hinweise** (Speichern
  geht trotzdem): mehr als drei Abschnitte für ein Kind (ein vierter nur mit Zustimmung des Arbeitgebers, § 16 Abs. 1
  BEEG), mehr als 36 Monate für ein Kind (bei der Mutter zählt die Mutterschutzfrist nach der Geburt mit, § 15 Abs. 2
  Satz 3 – soweit eingetragen und für die Person sichtbar), mehr als 24 Monate zwischen dem 3. und 8. Geburtstag (§ 15
  Abs. 2 Satz 2). Zwillinge unterscheidet die App am gewählten Kind der Personalakte (nicht am Geburtsdatum).
- **Mutterschutz nach der Geburt und die 36 Monate** (§ 15 Abs. 2 BEEG): Bei der Mutter zählt die Schutzfrist nach der
  Geburt zur Elternzeit. Die App nimmt sie aus dem Eintrag „Mutterschutz“ dieser Geburt; gibt es keinen (z. B. weil
  der Mutterschutz nicht in der App geführt wurde), kann im Dialog **„Mutterschutz nach der Geburt bis“** eingetragen
  werden (vom Tag der Geburt bis höchstens 20 Wochen danach; gilt für die Geburt, bei Zwillingen also einmal). Ein
  Mutterschutz-Eintrag geht dem von Hand eingetragenen Ende vor. Je Kind steht im Abschnitt „Elternzeit“ eine
  Übersicht: **„Mutterschutz nach der Geburt: ‹von› – ‹bis› (zählt zur Elternzeit)“** und **„36 Monate insgesamt ·
  davon Mutterschutz x Monate · Elternzeit eingetragen y Monate · noch möglich: z Monate“**. Gerechnet wird in Tagen:
  Die 36 Monate sind die Tage von der Geburt bis zum Tag vor dem 3. Geburtstag (1095 oder 1096), ein Tag in
  Mutterschutz und Elternzeit zählt einmal; angezeigt werden Monate als Tage geteilt durch 30,44 (365,25 / 12) mit
  einer Nachkommastelle. Ist die geplante Elternzeit länger als noch möglich, warnt der Dialog (Speichern geht
  trotzdem). **Datenschutz:** Die Dauer der Schutzfrist verrät 8 oder 12 Wochen (Frühgeburt, Mehrlinge, Behinderung
  des Kindes) und ist eine Gesundheitsangabe. Daten, Monate des Mutterschutzes und das von Hand eingetragene Ende sieht
  und ändert nur, wer die Krankheitstage sehen darf. Alle anderen sehen nur „Mutterschutzfrist wird angerechnet“, die
  eingetragenen Monate und **„noch möglich: höchstens z Monate (abzüglich der Mutterschutzfrist)“** – also 36 minus
  die Elternzeit; wie viel der Mutterschutz davon abzieht, steht nirgends (auch nicht in der Warnung des Dialogs, die
  für sie den Mutterschutz nicht mitrechnet), damit sich seine Länge nicht ausrechnen lässt. Das von Hand eingetragene
  Ende wird mit den Zeitdaten gelöscht.
- **„Erster Arbeitstag danach“** steht im Dialog und in der Liste: der nächste Arbeitstag der Person nach dem Ende
  (ihre Arbeitstage laut Stunden, ohne Wochenende, Feiertage und Schließzeiten der Einrichtung; schließt eine weitere
  Elternzeit direkt an, erst danach).
- **Dienstplan und Stunden:** In einer Elternzeit ohne Teilzeit gibt es **kein Soll** (kein Minus) und keine Warnung
  „Eintrag fehlt“; der Dienstplan zeigt an den Arbeitstagen **„Elternzeit“**, ebenso die Tagesübersicht, „Mein
  Dienstplan“ (die eigene Elternzeit) und der Jahreskalender (Kalender & Urlaub). Es wird kein Eintrag gespeichert,
  auch nicht in der Freigabe: Die Markierung gilt so, wie die Elternzeit jetzt eingetragen ist, **auch in schon
  freigegebenen Monaten** (ohne Änderungsmeldung). Wer schon Einträge in dieser Zeit hat, bekommt sie beim Eintragen
  aufgelistet (Krank, Kind krank, Mutterschutz, Beschäftigungsverbot als „abwesend“ für alle ohne das Recht auf die
  Krankheitstage) – sie bleiben stehen und zählen weiter (z. B. als Plusstunden); bitte prüfen. **Mit Teilzeit**
  (höchstens 32 Stunden pro Woche) gibst du die **Arbeitstage der Teilzeit** an (Vorgabe: die Arbeitstage laut
  Vertrag): Das Soll verteilt sich auf diese Tage, nur sie zählen als Urlaubstage und erwartete Arbeitstage; davor und
  danach gelten die normalen Wochenstunden. Arbeitet die Person an weniger Tagen pro Woche als laut Vertrag, muss der
  Jahresurlaub für diese Zeit anteilig umgerechnet werden (z. B. 30 → 18 Tage bei 3 statt 5 Tagen; schon erworbener
  Urlaub bleibt, BAG 14.03.2017 – 9 AZR 7/16, EuGH C-415/12): Der Dialog weist darauf hin, die App rechnet **nicht**
  um – bitte den Urlaubsanspruch von Hand anpassen. Auch die Mutterschutz-Hinweise zur vereinbarten Arbeitszeit rechnen in
  dieser Zeit mit den Teilzeit-Stunden. Neue Schließzeiten werden in der Elternzeit ohne Teilzeit nicht gebucht.
- **Wer „Elternzeit“ sieht:** Personen mit dem Recht „Mitarbeiter ansehen“. Alle anderen (Mitarbeiter, Tablet) sehen
  **„abwesend“** – im Dienstplan wie im Jahreskalender. Unter **Einstellungen → Mitarbeitende → „Elternzeit im
  Dienstplan“** kann der Träger **„Elternzeit für alle sichtbar anzeigen“** einschalten (Standard: aus); dann sehen alle
  „Elternzeit“.
- **Urlaub:** Nur wenn der Arbeitgeber die Kürzung erklärt („Urlaub kürzen“, Standard: aus), wird der Jahresanspruch um
  1/12 je **vollem Kalendermonat** Elternzeit ohne Teilzeit gekürzt (§ 17 Abs. 1 BEEG). Gekürzt wird nur der
  eingetragene Jahresanspruch – nicht die „Zusatztage nur für dieses Jahr“ und nicht ein Zusatzurlaub (das wäre
  erlaubt, die App lässt es zugunsten der Person). Gerundet wird der verbleibende Anspruch wie beim gesetzlichen
  Teilurlaub: ab einem halben Tag auf einen ganzen Tag aufgerundet, kleinere Bruchteile bleiben (30 Tage, 5 Monate →
  17,5 → 18 Tage, gekürzt um 12). Der Urlaubskasten zeigt **„gekürzt wegen Elternzeit: −n Tage“**.
- **Resturlaub (§ 17 Abs. 2 BEEG):** Reicht eine Elternzeit (auch mit Teilzeit) in ein Urlaubsjahr hinein und beginnt
  sie spätestens am Verfallsdatum dieses Jahres, verfällt der Resturlaub dieses Jahres nicht zum üblichen Datum,
  sondern erst am 31.12. des Jahres nach der Rückkehr. Der Urlaubskasten zeigt „Resturlaub verfällt nicht wegen
  Elternzeit – zu nehmen bis 31.12.JJJJ“. Der **Hinweis auf Resturlaub (Verfall)** nennt dann dieses Datum: Er erscheint
  ab dem 1. Juli des letzten Jahres bis zu diesem Tag. Schützt eine Elternzeit mehrere Urlaubsjahre (alle mit
  demselben Datum), gibt es **einen** Hinweis für das letzte dieser Jahre mit allen Tagen, die an diesem Tag verfallen.
  Laufen zwei Hinweise gleichzeitig (z. B. von Oktober bis Dezember der geschützte und der übliche des Jahres nach der
  Rückkehr), sieht die Person zuerst den mit dem früheren Datum und nach „Gelesen“ den nächsten. Die Liste unter
  „Kalender & Urlaub“ zeigt die Person ab dem 1. Juli mit „Elternzeit: verfällt erst am …“ – in der Liste **des
  Urlaubsjahres** (z. B. 2026 im Jahr 2029; das Jahr dort auswählen), vorher gar nicht. In der Mitarbeiterliste steht
  beim Resturlaub des laufenden Jahres „Resturlaub ‹Jahr› (Elternzeit): Hinweis offen/gelesen“, solange kein üblicher
  Hinweis läuft. Der Urlaub eines Jahres, das erst nach der Rückkehr beginnt, verfällt wie üblich. Die übrigen Tage
  berechnet die App wie sonst (Urlaub ab dem Folgejahr verbraucht zuerst den Übertrag) – eine Näherung.
- **TVöD-Stufen:** Elternzeit ohne Teilzeit zählt nicht als Stufenlaufzeit (§ 17 Abs. 3 TVöD). Die Spalte „Nächste
  Stufe“ verschiebt den Tag um die Elternzeit-Tage seit Beginn der Stufenjahre („Stufe 4 ab … (30 Tage später wegen
  Elternzeit)“); der Abschnitt „Elternzeit“ nennt die Verschiebung ebenfalls. Das ist eine **Näherung, bitte prüfen**:
  Bei mehr als fünf Jahren Elternzeit am Stück wird die Person der Stufe vor der erreichten zugeordnet, und
  Unterbrechungen von weniger als einem Monat im Kalenderjahr können als Stufenlaufzeit zählen (§ 17 Abs. 3 Satz 1
  lit. e; ob das für Elternzeit gilt, ist umstritten). Beides rechnet die App nicht, sie zeigt dann einen Hinweis.
- **Erinnerung:** 4 Wochen vor dem ersten Arbeitstag danach erscheint im Kasten „Erinnerungen“ **„‹Name› kommt am
  ‹TT.MM.JJJJ› aus der Elternzeit zurück“** (folgt direkt eine Teilzeit-Elternzeit: „‹Name› wechselt am ‹TT.MM.JJJJ› in
  Teilzeit-Elternzeit“) mit „zur Elternzeit“ – für alle, die die Vertragsangaben sehen (nicht am Tablet), bis zu
  diesem Tag.
- **Fristen** (im Dialog aufklappbar): Anmeldung schriftlich spätestens 7 Wochen vor Beginn (Zeit bis zum 3.
  Geburtstag) bzw. 13 Wochen vor Beginn (zwischen 3. und 8. Geburtstag), § 16 BEEG; Kündigungsschutz ab der Anmeldung,
  frühestens 8 bzw. 14 Wochen vor Beginn, und während der Elternzeit, § 18 BEEG. Keine Rechtsberatung.
- **Löschen:** Die Elternzeit bestimmt Soll-Stunden und Urlaubskonto und wird deshalb mit den **Zeitdaten** gelöscht
  (nicht schon mit den persönlichen Daten), mit der Person endgültig.

### Längere Abwesenheit

Wer Wochen oder Monate fehlt, steht in dieser Zeit nicht im Dienstplan – statt jeden Tag einzeln „Krank“ einzutragen.

- **Wo:** Reiter **Gesundheit**, Abschnitt **„Längere Abwesenheit“**. Sehen, eintragen, ändern und löschen darf, wer die
  Krankheitstage sehen darf (Leitung und Träger), nie über sich selbst (die eigene trägt der Träger ein), nie am Tablet.
- **„Längere Abwesenheit eintragen“:** Grund, **Von** und **Bis**; Bis bleibt leer, wenn das Ende noch nicht bekannt ist
  („bis auf Weiteres“). Gründe: **Langzeitkrank**, **Kur/Reha**, **Sonstiges (z. B. Sabbatical)**. Zwei längere
  Abwesenheiten einer Person dürfen sich nicht überschneiden. Endet sie früher oder später, das Bis ändern – ab dem Tag
  danach steht die Person von selbst wieder im Dienstplan.
- **Mutterschutz/Beschäftigungsverbot und Elternzeit** werden **nicht** noch einmal eingetragen: Der Abschnitt zeigt sie
  als „übernommen“ – den Mutterschutz, sobald die Schutzfristen bzw. das Beschäftigungsverbot im Dienstplan eingetragen
  sind („Schutzfristen eintragen“), jede volle Elternzeit (ohne Teilzeit) für alle, die die Vertragsangaben sehen.
  Geändert werden sie dort, wo sie eingetragen sind. Es gibt also nur eine Stelle für jede Angabe.
- **Im Dienstplan:** Wer an allen eigenen Arbeitstagen des Monats abwesend ist, hat keine Spalte mehr (Monatsplan,
  Tagesübersicht, Drucken und PDF) – gleich aus welchem Grund und für alle gleich, auch wenn im Monat noch Urlaub, eine
  Schließzeit, eine Fortbildung (auch aus einem Pflichttermin) oder ein anderer Code steht. Nur ein **Dienst** hält die
  Person im Plan: eine Schicht, ein Sonderdienst (auch als Aushilfe), Büro, VZ oder Arzt mit Uhrzeit, ein ganzer
  Büro-/VZ-Tag; eine Fortbildung zählt dabei nie als Dienst. Unter dem Plan steht nur **„Längere Abwesenheit: N Personen“**; ein Klick zeigt
  Namen und Zeitraum. Die Zeile sehen nur, wer den Dienstplan bearbeiten darf (Abschnitt 33, „Stunden nur für
  Planbearbeiter“); Mitarbeiter, Tablet und Kollegen sehen sie nicht – die ganz Abwesenden fehlen für sie einfach im
  Plan. Den Grund sehen nur Leitung und Träger (Recht für die Krankheitstage), die übrigen Planbearbeiter nur Namen und
  Zeiträume, bei der Elternzeit wie im Plan („Elternzeit“ oder „abwesend“). Aufeinanderfolgende Zeiträume mit gleichem sichtbarem Grund stehen in einer Zeile (wer nur „abwesend“
  sieht, erkennt nicht, wo Mutterschutz in Elternzeit übergeht). Beginnt oder endet die Abwesenheit mitten im Monat,
  bleibt die Spalte; an den Arbeitstagen der Abwesenheit ohne Eintrag steht der Grund bzw. „abwesend“. Die Person fehlt
  nicht in „Eintrag fehlt“ und zählt nicht für Pflichtdienste, Öffnung/Schließung, „anwesend“ (auch nicht in der
  Tagesübersicht) und den Personalschlüssel. Die Person selbst sieht unter „Mein Dienstplan“ an diesen Tagen
  **„Längere Abwesenheit“**. Die Zeile unter dem Plan folgt der oben gewählten Gruppe (deren Mitglieder und Springer).
  Gedruckt wird sie nur mit „Stunden mitdrucken“ (Abschnitt 33); dann ist die Liste aufgeklappt, den Grund zeigt sie
  nur, wer ihn auch am Bildschirm sieht.
- **„im Plan zeigen“** (wer den Dienstplan bearbeiten darf): In der aufgeklappten Zeile steht bei jeder ausgeblendeten
  Person „im Plan zeigen“. Ihre Spalte erscheint dann in diesem Monat wieder (bis „wieder ausblenden“ oder zu einem
  anderen Monat), z. B. um einen Tag zu korrigieren, Arbeit vor der Geburt (§ 3 Abs. 1 MuSchG) oder eine
  Wiedereingliederung einzuplanen. Was dort steht, sieht man wie immer (private Codes als „abwesend“ ohne das Recht).
- **Was im Zeitraum noch im Dienstplan steht**, nennt der Abschnitt bei der Abwesenheit, solange es dort steht (nicht nur
  direkt nach dem Speichern) – bei jeder Art, auch beim übernommenen Mutterschutz und bei der Elternzeit (dort nur
  Urlaub, Schließzeit-Urlaub und offene Anträge; ein Dienst zählt dort ganz normal). Nichts wird still geändert oder
  gelöscht:
  - **Dienste** („In diesem Zeitraum sind noch 3 Dienste eingetragen …“) mit **„Dienste entfernen“** (nur mit dem Recht,
    den Dienstplan zu bearbeiten; jede Entfernung ist eine Änderung im Plan bis zur nächsten Freigabe). Dienste an Tagen
    mit **Stempelzeiten** bleiben immer stehen („gestempelt – bleibt stehen“); dann bitte prüfen, ob „Von“ stimmt. Ein
    behaltener Dienst (auch ein ganzer Büro-/VZ-Tag) lässt die Person im Plan stehen, zählt aber nicht mit; der Tag
    zeigt die Warnung **„‹Name›: Dienst eingetragen, obwohl längere Abwesenheit – zählt nicht mit, bitte entfernen“**,
    und die Tagesübersicht nennt ihn als „zählt nicht“ – beides nur für Planbearbeiter mit dem Recht für die
    Krankheitstage. Alle anderen (Leitung ohne das Recht, Mitarbeiter, Tablet) sehen den Dienst einfach so: Ein Dienst
    während eines gebuchten Mutterschutzes oder einer vollen Elternzeit zählt nämlich mit, die Markierung würde also
    verraten, welche Art Abwesenheit es ist. Die Besetzungswarnungen rechnen trotzdem richtig. Dienste als Aushilfe in
    einer anderen Einrichtung entfernt diese selbst.
  - **„Schließtag als Urlaub gebucht – bitte entfernen“**: Urlaub, den eine Schließzeit der eigenen Einrichtung gebucht
    hat, bevor die Abwesenheit bekannt war (oder bevor der Mutterschutz eingetragen wurde – „Schutzfristen eintragen“
    bietet dafür das Häkchen „Schließtage als Urlaub in der Schutzfrist entfernen“ an, siehe „Mutterschutz“). Mit dem
    Recht, den Dienstplan zu bearbeiten, entfernt **„entfernen“** genau diese Schließzeit-Buchungen dieses Zeitraums
    (jede eine Änderung im Plan bis zur nächsten Freigabe); anderer Urlaub, Schließtage im Modus „Schließtag“ und alles
    andere bleiben, ein zweiter Klick ändert nichts mehr. Im Mutterschutz steht danach an diesen Tagen der Mutterschutz
    bzw. das Beschäftigungsverbot (sonst fehlte dort die Gutschrift) – genau so, als wäre die Schließzeit erst nach dem
    Mutterschutz angelegt worden. Urlaub aus einer Schließzeit einer **früheren** Einrichtung (vor einem Wechsel) steht
    unter „Urlaub – bitte prüfen“.
  - **„Fortbildung im Dienstplan – bitte entfernen“**: die Fortbildung, die ein Pflichttermin mit „im Dienstplan
    eintragen“ in den Zeitraum gesetzt hat, bevor die Abwesenheit bekannt war (während einer Abwesenheit setzt er keine).
    **„entfernen“** (gleiches Recht wie oben) nimmt genau diese Fortbildungen heraus – wie von Hand im Dienstplan
    gelöscht: Speichern des Termins bringt sie nicht wieder, auch wenn die Abwesenheit später kürzer wird oder gelöscht
    ist („wieder eintragen“ im Termin-Fenster schon). Im Mutterschutz steht danach an Arbeitstagen wieder der
    Mutterschutz bzw. das Beschäftigungsverbot. Eine von Hand eingetragene Fortbildung steht hier nicht.
  - **Urlaub** (auch Sonderurlaub, Überstundenfrei) und **offene Urlaubsanträge**: „bitte prüfen“, siehe „Urlaub“ unten.
    Bei Langzeitkrank und Kur/Reha zählt er nicht als genommen, bei Sonstigem und in der Elternzeit auch nicht (keine
    Arbeitstage); im Mutterschutz zählt er wie bisher – Urlaub, der wegen des Mutterschutzes nicht genommen werden kann,
    bleibt aber erhalten (§ 24 MuSchG), „Schutzfristen eintragen“ gibt solchen Urlaub zurück. **Urlaub hält niemanden im
    Plan**, für alle gleich und gleich aus welchem Grund. Wer den Dienstplan bearbeitet, erreicht die Person über „im
    Plan zeigen“; Leitung und Träger mit dem Recht für die Krankheitstage sehen bei Langzeitkrank und Kur/Reha neben dem
    Urlaub die Abwesenheit (in einem Monat, in dem die Person sichtbar ist).
  - **Stempelzeiten** im Zeitraum: Bei Langzeitkrank und Kur/Reha zählt dort – wie bei „Krank“ – das Tagessoll, nicht die
    gestempelte Zeit.
- **Im Hintergrund (Stunden):**
  - **Langzeitkrank:** Jeder Arbeitstag der Person im Zeitraum (nach ihren Wochenstunden und Arbeitstagen, ohne
    Feiertage) zählt wie ein Tag „Krank“: im **Stundenkonto** wird das Tagessoll gutgeschrieben (das Konto bleibt
    stehen), in den **Krankheitstagen** (Mitarbeitende → Krankheitstage und Abschnitt „Krankheitstage“, nur bis heute)
    und beim **BEM** (mehr als 6 Wochen in 12 Monaten) zählt er als Krankheitstag – genau wie ein ganztägiger Eintrag
    „Krank“, also auch in Schließzeiten (eine Schließzeit bucht über „Krank“ nichts). Es wird nichts je Tag gespeichert:
    Wird die Abwesenheit kürzer, länger oder gelöscht, stimmen die Zahlen sofort; einzeln eingetragene „Krank“-Tage
    bleiben, wie sie sind, und zählen nicht doppelt. Im **Jahreskalender** (Kalender & Urlaub) stehen die Tage
    als „Krank“ (für alle ohne das Recht als „abwesend“), auch über einem Urlaub.
  - **Urlaub (§ 9 BUrlG):** An Tagen von Langzeitkrank und Kur/Reha wird – wie bei „Krank“ – kein Urlaub verbraucht:
    Eine **Schließzeit** im Modus „Urlaub“ (oder „Schließtag“) bucht an diesen Tagen nichts, wie über einem Eintrag
    „Krank“. **Schon eingetragener oder genehmigter Urlaub** im Zeitraum zählt im Urlaubskonto, in den Urlaubslisten und
    beim Hinweis auf Resturlaub und bei „Schließzeiten als Urlaub“ nicht als genommen (Voraussetzung ist wie immer der
    ärztliche Nachweis); im Dienstplan steht dort neben dem Urlaub die Abwesenheit (nur für alle, die den Grund sehen
    dürfen, siehe oben). Ein Urlaubsantrag in diesem Zeitraum zählt keine Tage. Endet die
    Abwesenheit früher, zählt der Urlaub danach wieder; eine Schließzeit, die an diesen Tagen nichts gebucht hat, bucht
    dann nicht von selbst nach – bitte im Dienstplan eintragen.
  - **Kur/Reha:** wie Langzeitkrank. Eine medizinische Vorsorge oder Rehabilitation wird wie eine Arbeitsunfähigkeit
    bezahlt (§ 9 EFZG); vorher hat man eine Kur meist als „Krank“ eingetragen, das bleibt so.
  - **Sonstiges (z. B. Sabbatical, unbezahlte Freistellung):** unbezahlt – keine Soll-Stunden und keine Arbeitstage (wie
    eine volle Elternzeit), keine Krankheitstage, Urlaub zählt dort nicht (keine Arbeitstage). Für eine unbezahlte
    Freistellung entsteht in der Regel kein Urlaubsanspruch (BAG, 19.03.2019 – 9 AZR 315/17); die App kürzt ihn nicht von
    selbst, der Abschnitt weist darauf hin (bei Bedarf beim Urlaubsanspruch des Jahres anpassen).
  - **Mutterschutz/Beschäftigungsverbot und Elternzeit:** alles bleibt, wie es ist (Stunden, Urlaub, „abwesend“).
  - **Schließzeiten bei jeder Art:** Während einer längeren Abwesenheit bucht eine neue Schließzeit (Modus „Urlaub“ oder
    „Schließtag“) für die Person nichts – bei Langzeitkrank und Kur/Reha wie über „Krank“, bei Sonstigem und voller
    Elternzeit gibt es keine Arbeitstage, und an den Tagen eines im Dienstplan eingetragenen Mutterschutzes oder
    Beschäftigungsverbots auch dort nicht, wo dessen Eintrag fehlt. Schon vorher gebuchter Schließzeit-Urlaub steht bei
    der Abwesenheit („bitte entfernen“, siehe oben).
- **Erinnerung:** 2 Wochen vor dem ersten Arbeitstag nach einem bekannten Ende erscheint im Kasten „Erinnerungen“
  **„‹Name› kommt am ‹TT.MM.JJJJ› zurück (längere Abwesenheit) – Rückkehr planen“** mit „zur Person“ – für Leitung und
  Träger (Recht für die Krankheitstage, nicht am Tablet, nie über sich selbst), bis zu diesem Tag; ohne Grund. Folgt
  direkt eine weitere längere Abwesenheit, zählt deren Ende. Die Rückkehr aus der Elternzeit hat ihre eigene Erinnerung
  (4 Wochen vorher).
- **Löschen:** Wie die Krankheitstage mit den **Zeitdaten** („Sonstige Überstunden- und Zeitdaten“), mit der Person
  endgültig.

### Gesetzlicher Mindesturlaub (nur ein Hinweis)

Beim **Anlegen eines Mitarbeiters** und unter **„Zeiten & Urlaub“ → Urlaubsanspruch** (je Jahr, auch beim Eintragen)
zeigt die App den **gesetzlichen Mindesturlaub** nach dem Bundesurlaubsgesetz an; liegt der eingetragene Anspruch (ohne
Übertrag) darunter, erscheint ein gelber Hinweis. Eingetragen wird nichts. Rechnung: 24 Werktage bei einer 6-Tage-Woche,
also **24 × Arbeitstage pro Woche ÷ 6** (5 Tage → 20, 4 → 16, 3 → 12); bei **Schwerbehinderung** (nur wer die
Personalakte-Angaben sehen darf, nicht bei „gleichgestellt“ – § 151 Abs. 3 SGB IX) **5 Tage je 5-Tage-Woche** mehr.
Endet die Schwerbehinderung im Jahr („gültig bis“), gibt es den Zusatzurlaub nur zu **1/12 je vollem Monat** der
Schwerbehinderung im Arbeitsverhältnis, gezählt ab 1. Januar bzw. ab Eintritt bis „gültig bis“ bzw. bis zum Ausscheiden
(§ 208 Abs. 2 SGB IX; ab einem halben Tag wird aufgerundet, ein kleinerer Rest bleibt; dieser Teil wird nicht noch
einmal gezwölftelt). Beispiel: gültig bis 31.03., 5-Tage-Woche → 20 + 1,25 Tage. Grenze: Der **Beginn** der
Schwerbehinderung wird nicht gespeichert – die App nimmt an, dass sie schon vor dem Jahr (bzw. seit Eintritt) bestand.
Beginnt sie im Jahr, bitte den Anspruch selbst nachrechnen (Stand der Regel: 19.11.2026). „Gültig bis“ ist das Ende der
Schwerbehinderung laut Bescheid, nicht nur der Ablauf des Ausweises: Der Schutz endet erst mit einem Bescheid und gilt
bis zum Ende des dritten Monats danach (§ 199 Abs. 1 SGB IX); bei Verlängerung das neue Datum eintragen (Hinweis auch am
Feld). Die Arbeitstage stammen
aus dem Wochenstunden-Eintrag, der am 1. Januar gilt (bei Eintritt im Jahr: am Eintrittstag). Nach sechs Monaten
Beschäftigung (Wartezeit) gilt der volle Jahresurlaub, also auch bei Eintritt bis zum 1. Juli und bei Ausscheiden nach
erfüllter Wartezeit ab dem 1. Juli. **1/12 je vollem Beschäftigungsmonat** (gezählt ab dem Eintrittstag, z. B.
15.7.–14.8.) gibt es nur bei Eintritt nach dem 1. Juli, bei Ausscheiden vor Ende der Wartezeit und bei Ausscheiden bis
zum 30. Juni. Ein Rest von mindestens einem halben Tag wird auf einen ganzen Tag aufgerundet, ein kleinerer bleibt
stehen (Eintritt 1. August: 8,33 Tage). Das ist **keine Rechtsberatung**; Tarifvertrag oder Arbeitsvertrag geben meist
mehr (TVöD: 30 Tage bei einer 5-Tage-Woche, **ab 2027 31 Tage** nach der Tarifeinigung vom 06.04.2025).

**Vorschlag nach TVöD:** Beim Anlegen steht im Feld „Urlaubstage pro Jahr“ der TVöD-Urlaub als Platzhalter, darunter der Satz
„Vorschlag nach TVöD für ‹Jahr›: … Tage pro Jahr“; unter „Urlaubsanspruch“ ist das Feld „Tage“ damit vorbelegt (beim
Wechsel des Jahres wandert der Vorschlag mit, solange du ihn nicht geändert hast). Gerechnet wird mit 30 Tagen (bis
2026) bzw. 31 Tagen (ab 2027) für 5 Arbeitstage pro Woche, umgerechnet auf die Arbeitstage der Person (§ 26 Abs. 1
TVöD; ein Rest ab einem halben Tag wird aufgerundet, ein kleinerer fällt weg: 4 Tage → 24 bzw. 25, 3 Tage → 18 bzw.
19). Das gilt mit und ohne den Schalter „Wir arbeiten nach TVöD SuE“. Gespeicherte Ansprüche ändern sich nicht von
selbst: Für 2027 trägst du die 31 Tage selbst ein.

**Eintrittsjahr anteilig (beim Anlegen, so entschieden am 03.12.2026):** „Urlaubstage pro Jahr“ ist der **volle
Jahresanspruch**. Beginnt „gültig ab“ nicht am 1. Januar, rechnet die App den Anspruch fürs Eintrittsjahr selbst aus:
**Jahresanspruch × volle Beschäftigungsmonate im Eintrittsjahr ÷ 12** (gezählt ab dem Eintrittstag wie beim
Mindesturlaub: 1.12.–31.12. = 1 Monat, 15.7.–14.8. = 1 Monat; ab 1. Januar = 12), gerundet wie der TVöD-Vorschlag (ein
Rest ab einem halben Tag wird aufgerundet, ein kleinerer fällt weg). Nie weniger als der **gesetzliche Mindesturlaub**
des Eintrittsjahres (wie im Hinweis oben: Wartezeit, Arbeitstage aus dem Wochenstunden-Eintrag; ohne Schwerbehinderung,
weil die Personalakte beim Anlegen noch leer ist; ein Bruchteil wie 8,33 bleibt stehen) und nie mehr als der
Jahresanspruch. Unter dem Feld steht, wie es zustande kommt, z. B. „Für 2026: 3 Tage (1 voller Monat × 30 ÷ 12)“ oder
„Für 2026: 20 Tage (gesetzlicher Mindesturlaub; anteilig wären es 15)“. Daneben steht das Feld **„Davon im
Eintrittsjahr 2026“**, vorbelegt mit diesem Wert und änderbar (auch über den Jahresanspruch hinaus, bis 100 Tage);
einmal von Hand geändert, folgt es dem Jahresanspruch nicht mehr, **„neu berechnen“** holt den gerechneten Wert zurück.
Ändert sich „gültig ab“ (und damit vielleicht das Eintrittsjahr), gilt wieder der gerechnete Wert für das neue Datum –
ein von Hand eingetragener Wert bleibt also nie für ein anderes Datum stehen. Leer gelassen zählt der gerechnete Wert. Gespeichert werden dann **zwei Ansprüche**: das Eintrittsjahr mit diesem Wert
(und dem Resturlaub als Übertrag) und das Folgejahr mit dem vollen Jahresanspruch; die Jahre danach übernehmen ihn wie
immer. Bei Eintritt am 1. Januar (oder wenn der gerechnete Wert der volle Jahresanspruch ist) gibt es nur das eine Feld
und einen Anspruch. Mit **„Urlaub nur an Schließtagen“** wird wie bisher kein Anspruch gespeichert. Bestehende
Mitarbeiter ändern sich nicht. Die Vorschau „Schließzeiten als Urlaub“ rechnet das Eintrittsjahr mit dem Wert des
Eintrittsjahres, das Folgejahr mit dem Jahresanspruch. (Technisch: `POST /api/employees` nimmt dazu
`entryYearVacationDays` neben `vacationDays`; ohne `vacationDays` wird es abgelehnt, außer mit „Urlaub nur an
Schließtagen“: dann wird es wie `vacationDays` still übergangen (nichts gespeichert); wer nur `vacationDays` schickt,
bekommt wie bisher einen Anspruch für das Eintrittsjahr.)

### TVöD SuE, Heiligabend und Silvester

Unter **Einstellungen → Mitarbeitende → „TVöD, Heiligabend und Silvester“** legt der **Träger je Einrichtung** fest
(„Einstellungen für“ wählt die Einrichtung; die Leitung sieht die Einstellung nur):

- **„Wir arbeiten nach TVöD SuE“** (voreingestellt an, auch für schon bestehende Einrichtungen): Der 24.12. und der
  31.12. sind **bezahlt frei** (TVöD § 6 Abs. 3). Diese Tage kosten keinen Urlaub und zählen für die Mitarbeiter der
  Einrichtung wie ein Feiertag: keine Sollstunden (das Stundenkonto ändert sich entsprechend), im Dienstplan als
  „Heiligabend (bezahlt frei)“ bzw. „Silvester (bezahlt frei)“ markiert, Schließzeiten verbrauchen an diesen Tagen
  keinen Urlaub, Wochenvorlagen lassen sie aus. Die **Besetzungs-Warnungen bleiben** an diesen Tagen: Der TVöD stellt
  nur frei, „soweit die dienstlichen Verhältnisse es zulassen“ – hat die Kita geöffnet, muss der Dienstplan stimmen
  (wer dann arbeitet, bekommt die Stunden als Plus; ist die Kita zu, eine Schließzeit oder einen Schließtag
  eintragen). Unter „Der 24.12. und der 31.12. zählen als“ steht dann fest „bezahlt frei (TVöD § 6 Abs. 3)“. Den
  Urlaubsanspruch von Mitarbeitenden mit **„Urlaub nur an Schließtagen“** ändert der Schalter nicht. Entgeltgruppe,
  Stufe und Stufenaufstieg bleiben in beiden Fällen sichtbar und nutzbar (viele arbeiten „in Anlehnung“ an den TVöD).
- **Ohne den Schalter** wählt die Einrichtung selbst: **ganzer Urlaubstag** (wie früher voreingestellt), **halber
  Urlaubstag** oder **bezahlt frei** (wirkt wie der Schalter). Mit „halber Urlaubstag“ zählt so ein Tag überall 0,5: im
  Urlaubskonto (genommen, verplant, frei verfügbar, Übertrag ins nächste Jahr), beim Resturlaub in der
  Mitarbeiterliste, im Reiter „Zeiten & Urlaub“, in „Mein Urlaub“, bei Urlaubsanträgen (Tage, „danach noch …“) und beim
  Buchen von Schließzeiten für neu Eingestellte; Stundenkonto und Sollstunden ändern sich dabei nicht, in der
  Zeile „im Urlaub“ des Jahreskalenders zählt die Person an dem Tag weiter als eine Person im Urlaub. Die Wahl bleibt gespeichert, während der
  Schalter an ist.

**Jede Änderung gilt erst ab einem Jahr, frühere Jahre ändern sich nie.** Die App merkt sich je Einrichtung, wie der
24.12. und der 31.12. in welchem Jahr zählen. Wer den Schalter umlegt oder die Wahl ändert, ändert das ab dem
**laufenden Jahr** – ab dem 24.12. erst ab dem **nächsten Jahr** (der 24.12. des laufenden Jahres ist dann schon da).
Neben dem Schalter (ohne TVöD neben der Wahl) steht, ab wann die aktuelle Regel gilt („gilt ab 2026“), darunter die
Regel der Jahre davor (zum Beispiel „Bis 2025: ganzer Urlaubstag.“). Zählen die Jahre davor schon so, wie neu
eingestellt, merkt sich die App dafür kein neues Jahr. Urlaub, Sollstunden und Stundenkonto früherer Jahre bleiben also, wie sie
sind – auch wenn „bezahlt frei“ später wieder ausgeschaltet wird: Dann bleiben die bisher bezahlt freien Jahre bezahlt
frei. Beim Einspielen dieser Version gilt für schon bestehende Einrichtungen bis 2025 die bisherige Einstellung (ganzer
oder halber Urlaubstag) und ab 2026 „bezahlt frei“; neu angelegte Einrichtungen sind ab dem Jahr bezahlt frei, in dem
sie angelegt werden.

**Schon eingetragener Urlaub am 24.12./31.12.2026:** Urlaub, der vor dem Einspielen dieser Version an diesen Tagen
eingetragen war (auch aus Schließzeiten oder genehmigten Anträgen), bleibt im Dienstplan sichtbar, zählt aber ab jetzt
**0 Urlaubstage** (die Tage sind bezahlt frei). Wer ihn nicht mehr sehen will, entfernt ihn im Dienstplan.

Es gilt die Einstellung der **Stammeinrichtung** der Person. Hört „bezahlt frei“ ab einem Jahr auf (Schalter aus,
ganzer oder halber Urlaubstag), bucht die App vorhandene Schließzeiten an diesen Tagen ab diesem Jahr nach, wie beim
Wechsel des Bundeslands; frühere Jahre bleiben unberührt.
Keine gesetzlichen Feiertage sind die beiden Tage trotzdem: Die Anwesenheit und die Betreuungstage der Kinder, der
Personalschlüssel-Bericht, die Besetzungs-Warnungen im Dienstplan, Mutterschutz- und Jugendarbeitsschutz-Hinweise
rechnen sie weiter als normale Tage.

### Zusatztag nur für dieses Jahr

Unter **„Zeiten & Urlaub“ → Urlaubsanspruch** gibt es den Knopf **„Zusatztag nur für dieses Jahr“**: Jahr (voreingestellt
das laufende), Tage (voreingestellt 1; halbe Tage möglich, 0,5 bis 30) und eine **Begründung** (Pflicht, höchstens
200 Zeichen, z. B. „Dank für Sommerfest“). Darunter stehen alle Zusatztage, z. B. „2026: + 1 Tag – Dank für Sommerfest
(von ‹Name›, 20.11.2026)“, jeweils mit **Löschen** (mit Rückfrage). Hinzufügen und löschen darf genau, wer den
Urlaubsanspruch ändern darf (Recht „Mitarbeiter anlegen und pflegen“, nur in der eigenen Einrichtung; ein Mitarbeiter
mit diesem Recht nicht für sich selbst). Ein Zusatztag geht nur für ein Jahr, für das ein Urlaubsanspruch eingetragen ist
(auch ein aus einem früheren Jahr übernommener); sonst erscheint ein Hinweis. Für ein Jahr, das schon vorbei ist, sagt
der Dialog vor dem Speichern, dass der Übertrag in alle folgenden Jahre größer wird. Wird später der Urlaubsanspruch so
gelöscht, dass das Jahr keinen Anspruch mehr hat, nennt die Rückfrage die betroffenen Zusatztage; in der Liste steht
danach „zählt nicht – kein Urlaubsanspruch für ‹Jahr›“, bis wieder ein Anspruch eingetragen ist. Die **Begründung**
sehen die Person selbst und alle, die die Urlaubsübersicht oder die Mitarbeiterseite sehen (anders als die Begründung
beim Sonderurlaub) – daher nichts Persönliches eintragen; der Dialog sagt das auch.

So wird gerechnet: Zusatztage erhöhen **nur den frei verfügbaren Urlaub ihres Jahres** (Anspruch des Jahres + Zusatztage
+ Übertrag − genommen − verplant). Der **Anspruch der folgenden Jahre ändert sich nicht**. Was am Jahresende übrig ist,
wird wie der übrige **Resturlaub** ins nächste Jahr übertragen (die automatische Übertragsrechnung sieht einfach mehr
verfügbaren Urlaub) und zählt beim **Hinweis auf Resturlaub (Verfall)** genauso wie der übrige Übertrag. Auch Schließzeiten als
Urlaub (Grenze für Eintritte im Jahr) und die Prüfung von Urlaubsanträgen rechnen mit den Zusatztagen.

Angezeigt werden sie überall, wo der Anspruch des Jahres steht: im Urlaubskasten der Mitarbeiterseite („Anspruch 30
+ 1 Zusatztag“, darunter die Begründung), unter **„Mein Urlaub“** (eigene Kachel „Zusatztage“ und die Begründungen – die
Person sieht, wofür), unter **Kalender & Urlaub → „Alle Anträge und Urlaube“** und deren Druck („Anspruch 30 + 1 Zusatztag
(Dank für Sommerfest) + Übertrag …“) sowie in der Vorschau „Schließzeiten als Urlaub“ („Bei 31 Urlaubstagen bleiben …“).
Gelöscht werden sie mit den Urlaubsansprüchen (Löschfrist „Sonstige Überstunden- und Zeitdaten“).

### Urlaub nur an Schließtagen

Für Mitarbeitende, die nur an den Schließtagen frei haben, gibt es unter **„Zeiten & Urlaub“ → Urlaubsanspruch** die
Einstellung **„Urlaub nur an Schließtagen“** (auch schon beim **Anlegen** unter „Urlaub und Stunden zum Start“; dann
gilt sie ab dem Jahr von „gültig ab“, Urlaubstage und Resturlaub werden dort nicht eingetragen). Ändern darf sie
genau, wer den Urlaubsanspruch ändern darf (Recht „Mitarbeiter anlegen und pflegen“, nur in der eigenen Einrichtung; ein
Mitarbeiter mit diesem Recht nicht für sich selbst).

Die Einstellung gilt **je Jahr**: Unter „Ab Jahr“ wählt man das Jahr (voreingestellt das laufende, möglich sind auch das
vorige und das nächste) und schaltet sie **ab diesem Jahr** ein oder aus; daneben steht, für welche Jahre sie gilt
(„Gilt ab 2026.“, „Gilt 2025 bis 2026.“). Die Jahre davor bleiben, wie sie sind – auch ihr Urlaubskonto und was daraus
übertragen wird. Beispiel: Ab 01.01.2027 gilt ein normaler Vertrag mit 30 Tagen. Dann „Ab 2027 ausschalten“ und für 2027
den Anspruch eintragen; 2026 bleibt unverändert, was von 2026 übrig ist, wird übertragen. Wieder einschalten geht nur im
Anschluss an den bisherigen Zeitraum (es wird nur ein Zeitraum gespeichert). Im Dienstplan ändert das Ein- oder
Ausschalten nur die **Schließtage ohne Urlaub** (Schließzeiten im Modus „Schließtag“, siehe unten), und zwar ab heute
(bzw. ab dem 1. Januar des gewählten Jahres, wenn das später ist): Beim Einschalten werden ihre schon eingetragenen
„Schließtag“-Einträge entfernt, beim Ausschalten werden sie wieder eingetragen, aber nur in leere Felder. Vergangene
Tage und der Urlaub aus Schließzeiten bleiben, wie sie sind. Die Rückfrage vor dem Umschalten sagt das. (Wer die
Einstellung vor diesem Stand gesetzt hatte, hat sie ab dem Jahr des Updates.)

In einem Jahr mit dieser Einstellung gilt:

- **Frei nur an den Schließtagen „Urlaub“.** Frei hat die Person nur an den Tagen der Schließzeiten im Modus „Urlaub“,
  an denen sie laut ihren Arbeitstagen arbeiten würde. Sie werden wie bei allen anderen als Urlaub gebucht.
- **An allen anderen Tagen arbeitet sie – auch an Schließtagen ohne Urlaub.** Eine Schließzeit im Modus „Schließtag“
  (z. B. ein Konzeptionstag oder eine Schließung ohne Urlaub), die für alle anderen „Schließtag“ einträgt (gutgeschrieben
  wie Urlaub, ohne Urlaub zu verbrauchen), trägt für sie **nichts** ein: Der Tag ist ein ganz normaler Arbeitstag mit
  Sollstunden. Sie wird im Dienstplan wie an jedem anderen Tag eingeplant, und die Hinweise „Eintrag fehlt“ bzw.
  „Sollzeit nicht erreicht“ gelten für sie wie an einem normalen Tag (die Besetzungs-Warnungen gibt es an Schließtagen
  weiterhin nicht – die Kita ist zu). Wird eine Schließzeit nachträglich von „Urlaub“ auf „Schließtag“ umgestellt,
  werden ihre Urlaubstage darin entfernt; umgekehrt bucht die Umstellung auf „Urlaub“ diese Tage für sie als Urlaub
  (ab heute wie beim Anlegen einer Schließzeit). An **vergangenen** Tagen bucht sie Urlaub nur in leere Felder oder in
  Felder mit nur Schließzeit-Einträgen: Hat sie an einem vergangenen Tag gearbeitet (Dienst, Eintrag mit Zeiten oder
  gestempelte Zeit), bleibt der Tag, wie er ist, dort wird kein Urlaub gebucht, und nach dem Speichern steht zum Beispiel
  „2 Tage mit Arbeit bleiben, bitte prüfen: …“ mit Namen und Datum. Wird ein Aushilfe-Tag an einem solchen Schließtag
  wieder frei, kommt kein „Schließtag“ zurück, ebenso wenig bei **„Freigabe zurücksetzen“** (Verwerfen) eines Monats, der
  noch vor dem Einschalten freigegeben wurde: Der Rest des Feldes wird zurückgesetzt, der alte „Schließtag“ nicht, und die
  Meldung „Kein „Schließtag“ zurückgeholt (…)“ nennt Namen und Tag. Ein Urlaubsantrag oder „Abwesenheit eintragen“ zählt
  diese Tage als normale Arbeitstage mit, Dienstplanvorlagen füllen sie, und für „erster Arbeitstag danach“ (Elternzeit, längere Abwesenheit) zählen sie als
  Arbeitstag. In **„Mein Dienstplan“** steht neben dem Namen der Schließzeit „für dich ein Arbeitstag“; im Jahreskalender
  steht für sie an dem Tag nur, was eingetragen ist. Für die Einrichtung bleibt der Tag ein Schließtag: Die Zeile im
  Dienstplan ist blau wie an jedem Schließtag, und auf dem **Tablet** gelten die Zeitfenster
  „Keine automatische Sperre“ an dem Tag nicht. Stempeln mit der PIN (am Tablet oder, wenn erlaubt, am Handy) geht für
  sie wie an jedem anderen Tag.
- **Anspruch = genau die Schließtage „Urlaub“.** Der Anspruch des Jahres wird nicht eingetragen, sondern gezählt: die
  Tage der Schließzeiten im Modus „Urlaub“ in diesem Jahr, an denen die Person laut ihren Arbeitstagen arbeiten würde –
  genau die Tage, die die Schließzeit als Urlaub bucht: keine Feiertage, keine freien Tage einer Teilzeitkraft, nur
  während der Beschäftigung (bei Eintritt im Jahr nur die Schließtage ab Eintritt), nicht in einer vollen Elternzeit,
  nicht an Tagen von **Langzeitkrank** oder **Kur/Reha** (dort wird kein Urlaub verbraucht, § 9 BUrlG; auch Urlaub aus
  einer Schließzeit zählt dort 0), nicht in einer längeren Abwesenheit „Sonstiges“. Bei Wechsel der Einrichtung zählen
  die Schließzeiten der neuen ab dem Wechseltag, davor die der bisherigen Einrichtung (so, wie sie dort eingetragen
  sind; kam die Person im Jahr aus mehr als einer anderen Einrichtung, nur die Tage, die dort noch als
  Schließzeit-Urlaub gebucht sind). Der 24.12. und der 31.12. zählen wie in der Einrichtung eingestellt (halber Tag oder
  bezahlt frei). Ändert sich eine Schließzeit, ändert sich der Anspruch sofort mit. Unter „Urlaubsanspruch“ steht er
  nur zum Lesen („Schließtage 2026: 15 Tage“, daneben der gesetzliche Mindesturlaub).
- **Kein vertraglicher Anspruch, kein TVöD.** Ein vertraglicher Anspruch, der TVöD-Schalter der Einrichtung und ein für
  die Person eingetragener Urlaubsanspruch füllen den Anspruch **nicht** auf. Statt der früheren Auswahl „Vertraglicher
  Urlaubsanspruch“ steht dort „Vertraglicher Urlaubsanspruch: gilt nicht bei „Urlaub nur an Schließtagen““ und der
  Hinweis „Gilt für die Person ein Tarifvertrag (z. B. TVöD), stehen ihr ggf. mehr Tage zu.“ (auch beim Anlegen); unter
  dem Formular für den eingetragenen Anspruch stehen für ein solches Jahr kein „Vorschlag nach TVöD“ und kein
  Mindesturlaub. Ein früher gewählter Wert und eingetragene Urlaubsansprüche bleiben gespeichert (der frühere Wert lässt
  sich nicht ändern, solange die Einstellung gilt); eingetragene Ansprüche gelten wieder für die Jahre ohne die
  Einstellung. Steht einer Person laut Tarif oder Vertrag mehr zu, passt die Einstellung nicht (oder die fehlenden Tage
  als **Zusatztag** eintragen).
- **Mindestens der gesetzliche Mindesturlaub.** Ergeben die Schließtage weniger als den **gesetzlichen Mindesturlaub**
  (Bundesurlaubsgesetz: 24 Werktage bei einer 6-Tage-Woche, also 20 Tage bei 5 Arbeitstagen, entsprechend weniger bei
  weniger Arbeitstagen; **wechseln die Arbeitstage im Jahr, anteilig** nach den Monaten jedes Wochenstunden-Eintrags,
  z. B. 3 Tage bis Juni und 5 ab Juli: 6 + 10 = 16 Tage; bei Eintritt oder Austritt im Jahr anteilig wie unter
  „Gesetzlicher Mindesturlaub“ beschrieben; nach einer erklärten Kürzung wegen Elternzeit gekürzt; um den Anteil einer
  längeren Abwesenheit **„Sonstiges“** (unbezahlt) gekürzt, weil während unbezahlten Sonderurlaubs kein Urlaub
  entsteht), zählen genau die fehlenden Tage zum Anspruch dazu. Leitung und Träger sehen dann einen gelben Hinweis auf
  der Seite der Person, in der Mitarbeiterliste bei „Resturlaub“ und unter „Alle Anträge und Urlaube“, zum Beispiel
  „Nur 15 Schließtage – gesetzlich stehen 20 Tage zu (Mindesturlaub). Muss noch 5 Tage zusätzlich frei bekommen.“ (in
  den Listen kurz „Muss noch 5 Tage zusätzlich frei bekommen“). Genau diese Tage können außerhalb der Schließzeiten
  beantragt oder im Dienstplan als Urlaub eingetragen werden – ein **Zusatztag ist dafür nicht nötig** (er käme sonst
  doppelt dazu). Der Hinweis nennt die Tage, die davon noch frei sind, und steht nur, solange noch etwas frei ist;
  danach steht auf der Seite der Person „… außerhalb der Schließzeiten bis zum Mindesturlaub sind eingeplant“. Der
  **Zusatzurlaub bei Schwerbehinderung** und der höhere **Mindesturlaub für Jugendliche** sind darin nicht enthalten
  (das sind Angaben der Personalakte): Wer diese Angaben sehen darf, bekommt unter „Urlaubsanspruch“ einen eigenen
  Hinweis und trägt die fehlenden Tage als **Zusatztag** ein. Das ist **keine Rechtsberatung**.
- **Schließzeiten noch nicht eingetragen.** Solange für ein Jahr noch keine Schließzeit im Modus „Urlaub“ eingetragen
  ist, die in diesem Jahr **beginnt**, kommt nichts dazu: Der Anspruch ergibt sich erst, wenn die Schließzeiten
  feststehen (sonst würde Urlaub, der vorher außerhalb genommen wird, später zum Minus). Eine Schließzeit über den
  Jahreswechsel (z. B. 23.12.2026–08.01.2027) zählt dafür nur für das Jahr, in dem sie beginnt: Ihre Januartage werden
  für 2027 gezählt und gebucht, 2027 gilt aber erst als eingetragen, wenn eine Schließzeit eingetragen ist, die 2027
  beginnt. Statt des gelben Hinweises steht dann neutral „Schließzeiten für 2027 sind noch nicht eingetragen – der
  Anspruch ergibt sich, sobald sie feststehen“ (auch für das kommende Jahr, das ab 1. Oktober angezeigt wird). Außerhalb der Schließzeiten gehen in dieser Zeit nur Zusatztage und übertragener
  Resturlaub. Werden die Schließzeiten eines Jahres nach und nach eingetragen, gilt der Ausgleich ab der ersten; wird
  danach noch eine Schließzeit dazugenommen, kann das Konto ins Minus gehen (siehe unten).
- **Zusatztage** („Zusatztag nur für dieses Jahr“) bleiben möglich, auch ohne eingetragenen Anspruch: Sie kommen zum
  gezählten Anspruch dazu und können ebenfalls außerhalb der Schließzeiten genommen werden.
- **Kein weiterer Urlaub außerhalb der Schließzeiten.** Ein Urlaubsantrag außerhalb der Schließzeiten, „Urlaub
  eintragen“ und Urlaub im Dienstplan werden abgelehnt, sobald der frei verfügbare Urlaub des Jahres dadurch unter 0
  fiele (die Meldung nennt die Tage, die noch gehen); bei Anträgen zählen offene Anträge mit, beim Genehmigen wird
  noch einmal geprüft, ebenso bei **„Freigabe zurücksetzen“** (wurde der Urlaub inzwischen in einen anderen Monat
  verlegt, wird das Zurücksetzen abgelehnt) und beim **Füllen einer Woche aus einer alten Dienstplanvorlage**, die noch
  Urlaub enthält (heute speichern Vorlagen keinen Urlaub mehr): Dann wird nichts eingetragen, und die Meldung bittet,
  den Urlaub in der Vorlage zu entfernen („Bearbeiten“). Möglich bleibt also, was der Anspruch noch hergibt: die Tage bis zum
  gesetzlichen Mindesturlaub, die Zusatztage, übertragener Resturlaub und Schließtage, an denen die Person
  doch gearbeitet hat oder krank war. **Sonderurlaub** und **Überstundenfrei** gehen wie immer. Wird eine Schließzeit
  nachträglich verlängert, kann das Konto ins Minus gehen; dann bleibt der vorhandene Urlaub bearbeitbar, nur neuer
  kommt nicht dazu (ein Minus wird nicht übertragen).
- **Resturlaub wie bei allen anderen.** Was am Jahresende frei bleibt – nicht genommene Tage bis zum gesetzlichen
  Mindesturlaub, Schließtage, die nicht als Urlaub genommen wurden, Zusatztage, übertragener Resturlaub –,
  wird ins nächste Jahr übertragen; es gelten das Verfallsdatum, der **Hinweis auf Resturlaub (Verfall)** und der
  Schutz bei **Elternzeit** genau wie für alle anderen. Nichts verfällt still am 31.12. Schließtage, an denen die Person
  **krank** war (§ 9 BUrlG) oder im **Mutterschutz** bzw. **Beschäftigungsverbot** (§ 24 MuSchG), werden wie bei allen
  anderen nicht als Urlaub gebucht („Krank“ geht vor Urlaub) und bleiben als Urlaub erhalten. Beispiel: 25 Schließtage,
  Mindesturlaub 20, an 8 Schließtagen krank – 17 genommen, alle **8 Tage werden übertragen** und stehen im Hinweis auf
  Resturlaub; im nächsten Jahr können sie außerhalb der Schließzeiten genommen werden, bis zum Verfallsdatum wie bei
  allen anderen. Wie bei allen anderen wird **zuerst der übertragene Urlaub verbraucht**: Urlaub im nächsten Jahr bis
  zum Verfallsdatum – auch der, den eine Schließzeit bucht (z. B. die Januartage einer Weihnachtsschließzeit) – zählt
  zuerst gegen den Übertrag, erst danach gegen den Anspruch des neuen Jahres; so verfällt möglichst wenig. Über ein
  Jahr **ohne Beschäftigung** wird nichts übertragen (z. B. ein Anspruch, der schon für ein Jahr vor dem Eintritt
  eingetragen war; Resturlaub beim Ausscheiden wird abgegolten, § 7 Abs. 4 BUrlG) – das gilt für alle Mitarbeitenden.
  Das ist **keine Rechtsberatung**.

Unter **„Mein Urlaub“** sieht die Person, dass sie an den Schließtagen frei hat und an Schließtagen ohne Urlaub arbeitet,
und wie viele Tage bis zum Mindesturlaub außerhalb dazukommen (oder dass die Schließzeiten noch nicht eingetragen
sind); Warnungen an Leitung und Träger sieht sie dort nicht. Die Vorschau „Schließzeiten als Urlaub“ (Anlegen und Seite
der Person) zeigt den gezählten Anspruch und, wenn etwas dazukommt, den Grund.

### Hinweis auf Resturlaub (Verfall)

Der Arbeitgeber muss jeden Mitarbeiter rechtzeitig auf seinen Resturlaub hinweisen und darauf, dass er sonst verfällt
(Bundesurlaubsgesetz, Rechtsprechung des Bundesarbeitsgerichts). Dafür gibt es unter **Einstellungen → Mitarbeitende →
„Hinweis auf Resturlaub“** je Einrichtung (Leitung und Träger):

- **„Resturlaub verfällt am“**: Tag und Monat im Folgejahr, voreingestellt 31.03. (erlaubt zwischen 1. Januar und
  30. September).
- **Text des Hinweises** mit den Platzhaltern ‹Tage›, ‹Jahr› und ‹Verfall›. Ein eigener Text muss ‹Tage› und
  ‹Verfall› enthalten, sonst lässt er sich nicht speichern; „Standardtext einsetzen“ stellt den vorgegebenen Text her.

Vom **1. Oktober** bis zum Verfallsdatum im Folgejahr sehen alle Mitarbeiter mit eigenem Zugang und Resturlaub aus dem
Jahr den Hinweis unter „Mein Urlaub“ und auf ihrer Startseite, bis sie **„Gelesen“** klicken. Gespeichert wird, wann
sie gelesen haben, mit den genannten Tagen und dem genauen Text; diese Einträge werden nicht mehr geändert. Bis zum
31.12. zählt, was im Jahr noch frei verfügbar ist, danach der Übertrag, der bis zum Verfallsdatum weder genommen noch
eingeplant ist. Werden es später **mehr Tage** als gelesen (z. B. nach einer Korrektur des Anspruchs) oder ändert die
Einrichtung **Verfallsdatum oder Text**, erscheint der Hinweis noch einmal und es kommt ein weiterer Eintrag dazu
(der alte bleibt). Weniger Tage zeigen ihn nicht noch einmal. Auch wer **vor dem Verfallsdatum ausscheidet**, bekommt
den Hinweis, solange er noch beschäftigt ist.

Unter **Kalender & Urlaub → „Kalender“** (für alle mit der Urlaubsübersicht, also Leitung und Träger, auch ohne
Urlaubsanträge; ganz unten) steht **„Hinweis auf Resturlaub ‹Jahr›“** mit Name, Tagen und Status: „gelesen am …“, „gelesen am …
(5 Tage) – jetzt 7 Tage, erneut offen“, „offen“ oder **„kein Konto – bitte schriftlich hinweisen“** (diese Personen
musst du auf Papier hinweisen). Vor dem 1. Oktober des Jahres steht dort nur, ab wann der Hinweis erscheint. Die Liste
lässt sich drucken (A4 hochkant). Die Einträge werden mit den Zeitdaten einer endgültig gelöschten Person gelöscht.

### Urlaubsanträge: Urlaub, Überstundenfrei, Fortbildung oder Schule

Ist das Modul Urlaubsanträge aktiv, wählt man unter **„Mein Urlaub“** im Antrag oben **„Urlaub“** (voreingestellt),
**„Überstundenfrei“**, **„Fortbildung“** oder **„Schule“**. Beantragt werden immer **ganze Tage** (Arbeitstage ohne Feiertage, freie Tage und Schließzeiten).
Über den Daten steht die Auswahl **„Ein Tag | Mehrere Tage“** (voreingestellt „Mehrere Tage“ mit Von und Bis). Bei
„Ein Tag“ gibt es nur das Feld **„Am“**; der Antrag gilt dann genau für diesen Tag. Beim Umschalten wird „Von“ zu „Am“
und zurück „Am“ zu Von und Bis. Die Vorschau rechnet in beiden Fällen gleich; ein einzelner Tag ohne Arbeitstag
(Wochenende, Feiertag …) wird wie ein Zeitraum ohne Arbeitstag abgewiesen.

- **Urlaub** nimmt Urlaubstage; die Vorschau zeigt „danach noch … Tage Urlaub“.
- **Überstundenfrei** nimmt **keine Urlaubstage**. Die Vorschau zeigt, wie viele Stunden der Antrag vom Stundenkonto
  nimmt (die Sollstunden der Tage; Tage, an denen schon Krank, Urlaub u. Ä. steht, kosten nichts) und
  **„Stundenkonto danach: …“**: der Stand heute minus dieser Antrag, andere offene
  Überstundenfrei-Anträge und schon eingetragenes Überstundenfrei nach heute. Ein Minus ist erlaubt; die Leitung
  entscheidet.
- In „Meine Anträge“ und bei den offenen Anträgen (Kalender & Urlaub) steht bei solchen Anträgen das Abzeichen **„Überstundenfrei“**.
  Genehmigen und Ablehnen gehen genau wie beim Urlaub (dieselben Zuständigen, dieselbe Zahl am Menü). Beim Genehmigen
  trägt das Programm **„ÜF“** statt „Urlaub“ in den Dienstplan ein; Tage mit Krank, Urlaub, Fortbildung u. Ä. bleiben
  unverändert.
- **Fortbildung** und **Schule** nehmen **keine Urlaubstage**. Die Vorschau zeigt nur die Arbeitstage, z. B. „3
  Arbeitstage, kein Urlaub“. In „Meine Anträge“ und bei den offenen Anträgen steht das Abzeichen **„Fortbildung“** bzw.
  **„Schule“**, in „Alle Anträge und Urlaube“ die Art; genehmigt und abgelehnt wird wie beim Urlaub (dieselben
  Zuständigen, dieselbe Zahl am Menü, dieselbe Rückfrage vor dem Ersetzen von Diensten). Beim Genehmigen bucht das
  Programm die Tage **genau wie „Abwesenheit eintragen“** mit dieser Art (siehe unten): ganze Tage ohne Uhrzeit, nur an
  Arbeitstagen, im Stundenkonto angerechnet wie beim Code Fortbildung bzw. Schule eingestellt (voreingestellt das
  Tagessoll), kein Urlaub, nicht im Urlaubskonto und in keiner Urlaubsliste; Krank, Urlaub u. Ä., die Fortbildung eines Pflichttermins und eine Fortbildung/Schule mit
  Uhrzeit bleiben stehen. Für die **Höchstzahl gleichzeitig im Urlaub** zählen sie nicht (weder beantragt noch
  eingetragen); in der Zeile „im Urlaub“ des Jahreskalenders zählen offene Anträge dieser Art deshalb nicht – sie
  stehen in der Liste „Offene Anträge“ und (für wen den Kalender bearbeiten darf) schraffiert im Jahreskalender.
- **„Zurückziehen“** geht nur, solange ein Antrag offen ist (bei allen Arten gleich). Ist er genehmigt, ändert oder
  entfernt die Leitung die Tage wie jede eingetragene Abwesenheit (Reiter „Zeiten & Urlaub“, „Bearbeiten“ /
  „Entfernen“); der Antrag bleibt als „genehmigt“ in der Liste – wie bei Überstundenfrei.
- Für die **Höchstzahl gleichzeitig im Urlaub** zählt Überstundenfrei (eingetragen oder beantragt) wie Urlaub. Nur
  ein **halber Tag ÜF** zählt dort nicht mit: ÜF **mit Uhrzeit**, wenn am selben Tag auch ein Dienst der Person
  eingetragen ist – die Person ist an dem Tag ja da. Steht ÜF mit Uhrzeit allein in der Zelle, fehlt die Person den
  ganzen Tag und zählt mit. Anträge sind immer ganze Tage und zählen. Im Jahreskalender
  erscheint ÜF türkis als „Überstundenfrei“ (auch ÜF mit Uhrzeit).
- **Oben auf „Mein Urlaub“** steht eine kurze Zeile statt der Zahlenkästen, z. B. „Noch frei: 32 Tage (davon 32 aus
  2026, bis 31.03.2027 nehmen) · beantragt: 5 Tage“. „Noch frei“ ist „frei verfügbar“ des gewählten Jahres; der Teil
  in Klammern erscheint, solange der Hinweis auf Resturlaub läuft (ab 1. Oktober bis zum Verfallsdatum); „beantragt“
  zählt die Tage der offenen Urlaubsanträge. Die Kästen und Listen der Jahre liegen hinter **„Einzelheiten“**; beim
  Folgejahr steht unter „Übertrag Vorjahr“ „voraussichtlich, verfällt am 31.03.“. **„Zurückziehen“** ist bei offenen
  Anträgen ein richtiger Knopf.

### Abwesenheit eintragen (Urlaub, ÜF, Fortbildung, Schule)

Wer den Dienstplan bearbeitet, trägt für eine Person **Urlaub, Sonderurlaub, Überstundenfrei, Fortbildung oder Schule**
direkt ein: bei der Person im Reiter „Zeiten & Urlaub“ oder unter **Kalender & Urlaub** (wer Urlaub plant) mit **„Abwesenheit eintragen“**
(Fenster „Abwesenheit eintragen – ‹Name›“, Auswahl „Art“). Über den Daten steht **„Ein Tag | Mehrere Tage“**
(voreingestellt „Mehrere Tage“ mit Von und Bis; bei „Ein Tag“ nur **„Am“**).

- Eingetragen wird nur an den **Arbeitstagen** der Person (nicht an Wochenenden, Feiertagen und Schließtagen), auch für
  vergangene Tage. Ein einzelner Tag ohne Arbeitstag wird wie ein Zeitraum ohne Arbeitstag abgewiesen.
- Krank, Urlaub, Fortbildung u. Ä. bleiben stehen (die Meldung nennt die Tage, die unverändert blieben); stehen schon
  Dienste an den Tagen, fragt die App vorher (**„Ersetzen und eintragen“**). Tage mit eingetragenem Mutterschutz oder
  Beschäftigungsverbot, Langzeitkrank/Kur und Elternzeit ohne Teilzeit bleiben frei wie beim Urlaub. Wird eine
  Schutzfrist oder ein Beschäftigungsverbot erst später eingetragen, ersetzt **„Schutzfristen eintragen“** bzw.
  **„Beschäftigungsverbot eintragen“** eine ganztägige Fortbildung oder Schule ohne Uhrzeit nach derselben Rückfrage wie
  Dienste; die Fortbildung eines Pflichttermins oder eine mit Uhrzeit bleibt stehen.
- Ein genehmigter **Antrag auf Fortbildung oder Schule** (unter „Mein Urlaub“) bucht genau so wie dieses Fenster.
- **Fortbildung und Schule** stehen als ganze Tage **ohne Uhrzeit** im Plan: Das Stundenkonto bekommt die Sollstunden
  des Tages, Urlaub wird nicht genommen, und sie zählen in keiner Urlaubsliste („Alle Anträge und Urlaube“,
  Urlaubskonto). Eine Fortbildung mit Uhrzeit oder „Ganze Dauer anrechnen“ wird weiter im Dienstplan eingetragen. So
  eingetragene Fortbildungen gelten als „von Hand eingetragen“, nie als Fortbildung eines Pflichttermins. Steht an
  einem Tag schon die Fortbildung eines Pflichttermins oder eine Fortbildung/Schule mit Uhrzeit, bleibt der Tag wie er
  ist (wie eine andere Abwesenheit).
- Bei der Person im Reiter „Zeiten & Urlaub“ (nicht unter „Kalender & Urlaub“) stehen darunter die eingetragenen Zeiträume
  des Jahres – **„Eingetragen (Urlaub, ÜF, Fortbildung, Schule)“** und
  Sonderurlaub mit Begründung – jeweils mit **„Bearbeiten“** und **„Entfernen“**. Die Fortbildung eines Pflichttermins
  steht dort mit **„aus Termin ‹Titel›“** und ohne Knöpfe (sie wird im Termin geändert); den Titel sieht nur, wer den
  Termin auch im Kalender sieht, alle anderen lesen „aus einem Termin“. Eine Fortbildung oder Schule
  mit Uhrzeit steht mit „mit Uhrzeit – ändern im Dienstplan“ und nur mit „Entfernen“ (das Fenster kennt keine Uhrzeit).
- **„Bearbeiten“** öffnet das Fenster „Abwesenheit bearbeiten – ‹Name›“ mit Art und Daten des Zeitraums (bei einem
  einzelnen Tag „Ein Tag“); **„Speichern“** ersetzt den alten Zeitraum in einem Schritt durch den neuen, auch mit
  anderer Art (z. B. Urlaub → ÜF). Tage, die wegfallen, werden wie bei „Entfernen“ frei (Urlaub aus Schließzeiten
  bleibt), die neuen wie bei „Eintragen“ gebucht. Einträge mit Uhrzeit im neuen Zeitraum (z. B. ÜF 13–17 aus dem
  Dienstplan) bleiben unverändert; bei anderer Art fragt die App vorher, ob sie ersetzt werden sollen. Fragt die App
  wegen Diensten nach und brichst du ab, bleibt alles wie vorher. Fallen vergangene Tage heraus, warnt die App vorher (sie zählen ohne andere Einträge als Minusstunden).
  Urlaubskonto, Plan und Stundenkonto folgen von selbst; das Änderungsprotokoll freigegebener Monate zeigt Entfernen und
  Eintragen nacheinander. Ein genehmigter Antrag bleibt in der Antragsliste unverändert; in „Alle Anträge und Urlaube“
  gehören die geänderten Tage weiter nach dem Datum zum Antrag (siehe unten).

### Kalender & Urlaub: ein Jahreskalender mit Urlaubsplanung, „Alle Anträge und Urlaube“

Seit 14.12.2026 sind die früheren Menüpunkte **„Kalender“** und **„Urlaubsplanung“** ein Menüpunkt **„Kalender &
Urlaub“** (bei Planenden mit der Zahl offener Anträge, z. B. „Kalender & Urlaub (2)“). Er hat bis zu drei Reiter, jeder
mit eigener Adresse; man sieht nur die, für die man das Recht hat (bei nur einem Reiter keine Reiterleiste), und das
gewählte Jahr bleibt beim Wechseln stehen:

1. **„Kalender“** (`/admin/calendar`, für wer den Kalender bearbeiten darf oder die Urlaubsübersicht hat): **ein**
   Jahreskalender für alles – Termine, Schließzeiten, Feiertage, Urlaub, Krank, Fortbildung, Schule, Wünsche und offene
   Anträge. Jeder Teil erscheint nach seinem Recht, genau wie vorher auf den zwei Seiten:
   - **Kalender bearbeiten** (Recht „Jahreskalender und Termine bearbeiten“): der Kalender mit Termin-Zeile, Eintragen
     per Klick (Urlaub/Krank/… und Termine), Terminliste und Drucken; Leitung, Träger und Planende sehen darin die
     offenen Anträge schraffiert (siehe unten).
   - **Urlaub planen** (Recht „Urlaub planen und genehmigen“, solange Urlaubsanträge an sind): oben die **„Offenen
     Anträge“** mit Genehmigen/Ablehnen, daneben **„Abwesenheit eintragen“** (nur mit dem Recht, den Dienstplan zu
     bearbeiten) und die **„Höchstzahl gleichzeitig im Urlaub“**; im Kalender die Zeile **„im Urlaub“** mit der Zahl
     der Personen je Tag (genehmigter Urlaub, ÜF und offene Anträge dafür), lila über der Höchstzahl (sie ersetzt dann
     die Zeile „über Höchstzahl“). Wer Urlaub plant, ohne den Kalender bearbeiten zu dürfen, sieht den Kalender wie
     früher in der Urlaubsplanung: Urlaub und Wünsche („Urlaubswunsch (offen)“), keine Termine, kein Eintragen per
     Klick, kein Drucken – und einen Link zu „Mein Kalender“ für die eigenen Termine.
   - **Urlaubsübersicht** (Leitung, Träger): ganz unten der **„Hinweis auf Resturlaub ‹Jahr›“** (siehe oben) – wer nur
     dieses Recht hat, sieht im Reiter nur diese Liste.
   - Wer den Kalender sehen darf, sieht weiter alle Abwesenheiten wie vorher; Mutterschutz/Beschäftigungsverbot und
     Langzeitkrank nur mit dem Recht dazu (sonst „abwesend“).
2. **„Alle Anträge und Urlaube“** (`/admin/calendar/leave`, nur wer Urlaub plant): die Liste unten.
3. **„Schließzeiten“** (`/admin/calendar/closures`, Recht „Schließzeiten“) wie bisher.

Beim seitlichen Scrollen des Jahreskalenders (Handy und Computer) bleibt die Spalte mit den Namen links stehen (siehe
„Kalender auf dem Handy“).

Alte Lesezeichen führen weiter: `/admin/leave-planning` zum Reiter „Kalender“, `/admin/leave-planning?tab=all` zu „Alle
Anträge und Urlaube“ (das Jahr in der Adresse bleibt), `/admin/closures` zu „Schließzeiten“. „Offen für dich“ führt
mit **„Urlaubsanträge entscheiden“** direkt zu den offenen Anträgen oben im Reiter „Kalender“. „Mein Urlaub“ und „Mein
Kalender“ der Mitarbeitenden bleiben, wie sie sind.

Im Reiter **„Alle Anträge und Urlaube“** stehen oben die Filter Jahr, Mitarbeiter, Art
(Urlaub, Sonderurlaub, ÜF, Fortbildung, Schule – die letzten beiden zeigen nur Anträge, keine Urlaubstage) und Status (offen, genehmigt, abgelehnt, zurückgezogen, direkt eingetragen); gefiltert wird
auf dem Server, die Druckansicht (A4 quer) zeigt dasselbe.

- **Anträge**: jeder Antrag des Jahres (auch über den Jahreswechsel) mit Zeitraum, Tagen, Art, gestellt am, Status,
  entschieden von/am und Ablehnungsgrund. Offene Anträge lassen sich hier genauso genehmigen oder ablehnen wie oben im
  Reiter „Kalender“ (den eigenen Antrag entscheidet jemand anderes, der Träger auch seinen eigenen).
- **Urlaubstage**: je Person die Zeiträume des Jahres mit Tagen und Herkunft und darüber die Zeile Anspruch / genommen /
  verplant / frei verfügbar aus dem Urlaubskonto. Die Herkunft richtet sich **nach dem Datum**: Ein Urlaubstag
  (bzw. ÜF-Tag) innerhalb eines genehmigten Antrags derselben Art heißt **„Antrag genehmigt am …“**, auch wenn er
  später von Hand neu eingetragen wurde – das Programm merkt sich nicht, wer einen einzelnen Tag geschrieben hat.
  Überschneiden sich zwei genehmigte Anträge derselben Art, gehört ein Tag dem später gestellten Antrag, der ihn
  enthält; die übrigen Tage dem früheren. Alle anderen Tage heißen **„direkt eingetragen“**, Urlaub aus Schließzeiten
  **„Schließzeit ‹Bezeichnung›“** (nur die Tage im gewählten Jahr). Sonderurlaub ist immer „direkt eingetragen“.
- Mit dem Status „offen“, „abgelehnt“ oder „zurückgezogen“ gibt es keine Urlaubstage; „genehmigt“ zeigt nur Zeiträume
  aus Anträgen, „direkt eingetragen“ nur die übrigen. Schließzeiten erscheinen nur ohne Status-Filter.

Im **Jahreskalender** (Kalender & Urlaub → „Kalender“, wer ihn bearbeiten darf) sehen Leitung, Träger und wer Urlaub plant die **offenen Anträge** schraffiert
und heller als genehmigten Urlaub (grün Urlaub, türkis ÜF, hellblau Fortbildung/Schule), mit dem Text „beantragt: …“ (Zeitraum, Tage, beantragt
am) als Tooltip und beim Anklicken des Tages. Genehmigte Anträge sind normaler Urlaub, abgelehnte und zurückgezogene
erscheinen nicht. Der Schalter **„Anträge zeigen“** (voreingestellt an) merkt sich jedes Gerät. Ist eine Höchstzahl
eingestellt, markiert die Zeile **„über Höchstzahl“** die Tage, an denen eingetragener Urlaub und offene Anträge
zusammen darüber liegen (Symbol und Zahl) – wer Urlaub plant, sieht stattdessen die Zeile „im Urlaub“ mit allen
Zahlen. Den Link **„Alle Anträge und Urlaube“** sieht nur, wer Urlaub plant.
Mitarbeiter sehen in ihrem Kalender keine Anträge anderer.

### Zugang (Benutzerkonto der Person)

- Im Reiter **Zugang** richtest du für eine Person ohne Konto mit **„Zugang einrichten“** ein Benutzerkonto ein: Der
  Benutzername ist aus dem Namen vorgeschlagen (klein, ohne Leerzeichen, ä/ö/ü/ß als ae/oe/ue/ss) und lässt sich
  ändern. Dazu ein Startpasswort (mindestens 12 Zeichen) und die Rolle **Mitarbeiter**, **Gruppenleitung** oder
  **Leitung**. Das Konto ist
  gleich mit der Person verknüpft; sie muss das Passwort bei der ersten Anmeldung ändern.
- **Passwort ändern** (am Ende des Menüs, für jedes eigene Konto): aktuelles Passwort, dann das neue zweimal. Ein
  **falsches aktuelles Passwort** zählt wie eine falsche Anmeldung: Nach 5 falschen Versuchen (Anmeldung, „Passwort
  ändern“ und „Meine Tablet-PIN“ zusammen) ist das Konto 15 Minuten gesperrt – auch für die Anmeldung („Zu viele
  Fehlversuche. Das Konto ist für 15 Minuten gesperrt.“). Erst wenn das aktuelle Passwort stimmt, prüft die App das neue
  (mindestens 12 Zeichen) – so verrät die Antwort nie, ob ein geratenes Passwort richtig war.
- Hat die Person schon ein Konto, siehst du dort Benutzername, Rolle und „aktiv“ und kannst das **Passwort
  zurücksetzen**. Es gelten dieselben Rechte wie unter *Benutzer*: Ein Träger-Konto kann nur ein Träger ändern. Dort
  steht auch, ob der **zweite Anmeldeschritt** eingerichtet ist oder fehlt; der Träger kann ihn mit „Zweiten
  Anmeldeschritt zurücksetzen“ zurücksetzen (Abschnitt 35). Zurücksetzen des Passworts und Deaktivieren melden die
  Person auf allen Geräten ab.
- Darunter stehen die **Rechte der Person** (Abschnitt 28): beim Träger alle Schalter mit Ausnahmen, bei der Leitung für
  Mitarbeiter nur „Kinder: eintragen und Akten ändern“ (früher „darf Kinderakten pflegen“). Bei einer Gruppenleitung
  sieht die Leitung statt der Rechte den Hinweis „Die Rechte der Gruppenleitung stellt der Träger ein.“
- Ganz unten steht – auch bei einer Person **ohne** Konto – das Häkchen **„Nur Kinderzahlen (keine Namen, keine
  Akten)“**: Die Person sieht dann keine Kinder mehr und am Tablet nur „Kinder heute“ (Abschnitt 11, „Nur
  Kinderzahlen“). Es wird beim Antippen gleich gespeichert. Die Leitung setzt es für Mitarbeiter und Personen ohne Konto,
  bei einer Gruppenleitung nur der Träger; bei aktiven Leitungs- und Träger-Konten gibt es das Häkchen nicht. Zur
  Sicherheit fallen damit auch das Führen von Hospitationen und Bewerbungen, die Unfallanzeigen der Mitarbeiter und das
  Verwalten der Bogen-Vorlagen weg (der Hinweis unter dem Häkchen sagt es unter **Mehr erfahren**).

### Die Seite *Benutzer*

Unter *Benutzer* stehen weiterhin **alle Konten**. Dort legst du vor allem Konten an, die zu keinem Mitarbeiter
gehören (Stempel-Tablet; der Träger auch Träger-Konten), und kannst die Konten ändern (Träger-Konten nur der Träger).
Die Rollen sind **Träger**, **Leitung**, **Gruppenleitung**, **Mitarbeiter** und **Stempel-Tablet**; Gruppenleitung und
Mitarbeiter brauchen einen verknüpften Mitarbeiter und arbeiten in dessen Einrichtung. Die Spalte **Rechte** öffnet die Rechte der
Person (wie im Reiter *Zugang*); bei einer Gruppenleitung steht dort für die Leitung „stellt der Träger ein“. Beim Träger führt oben ein Link zu
*Rechte und Rollen*; die Übersicht, was die Rollen gerade dürfen, ist zugeklappt: **„Rechte der Rollen anzeigen“** klappt
sie auf. Auf dem Handy lässt sich die Tabelle der Konten seitlich wischen.

### Stempel-PIN

- Mit der PIN stempelt jeder Mitarbeiter am Kita-Tablet und schließt dort die Kinder auf. Die PIN hat **genau
  6 Ziffern**. Leitung und Träger setzen sie unter *Mitarbeitende → Name → Zeiten & Urlaub* (nur für die Mitarbeiter der
  Einrichtung, in der sie gerade arbeiten).
- **Nach dem Update auf die 6-stellige PIN sind alle bisherigen 4-stelligen PINs gelöscht.** Bitte für jeden
  Mitarbeiter eine neue PIN setzen. In der Mitarbeiterliste steht bei allen ohne PIN **„PIN fehlt“**; wer keine PIN
  hat, steht auch nicht auf dem Tablet.
- **Sperre nach falschen Eingaben** (Stempeln und Aufschließen zählen zusammen):
  - Nach 5 falschen Eingaben ist die PIN **15 Minuten** gesperrt („PIN für 15 Minuten gesperrt.“).
  - Nach den nächsten 5 falschen Eingaben **30 Minuten** („PIN für 30 Minuten gesperrt.“).
  - Nach weiteren 5 falschen Eingaben bleibt sie gesperrt, bis die Leitung oder der Träger sie freischaltet („PIN
    gesperrt. Bitte die Leitung oder den Träger um Freischaltung.“).
  - Wer es während einer Sperre erneut versucht, sieht am Tablet, bis wann die PIN gesperrt ist („PIN gesperrt bis
    14:35.“).
  - Eine **richtige Eingabe** setzt alles zurück: Die nächste Sperre dauert wieder 15 Minuten.
- **Freischalten:** Auf der Seite des Mitarbeiters steht bei einer gesperrten PIN „PIN gesperrt bis 14:35.“ bzw.
  „PIN dauerhaft gesperrt – Freischaltung durch die Leitung oder den Träger nötig.“. Auch wenn eine Sperre schon
  abgelaufen ist, steht dort, wie viele Sperren es seit der letzten richtigen Eingabe gab und was die nächste bedeutet
  (z. B. „2 Sperren seit der letzten richtigen Eingabe – die nächste ist dauerhaft.“). Solange es mindestens eine
  Sperre gab, haben Leitung und Träger den Knopf **„PIN freischalten“**: Danach geht die PIN sofort wieder und die
  nächste Sperre dauert wieder 15 Minuten. Eine neue PIN setzen schaltet ebenfalls frei.
- **PIN entfernen:** Leitung und Träger löschen eine PIN auf derselben Seite mit **„PIN entfernen“**. Die Person steht
  dann nicht mehr auf dem Tablet, in der Mitarbeiterliste steht „PIN fehlt“, eine Sperre ist aufgehoben, und was am
  Tablet noch mit dieser PIN offen ist (Kinder, „Dienstplan bearbeiten“, Unterschreiben), endet sofort – wie bei einer
  neuen PIN.
- **Die eigene PIN selbst setzen oder zurücksetzen:** Wer ein eigenes Konto hat, das mit einem Mitarbeiter verknüpft
  ist (Mitarbeiter, Gruppenleitung, Leitung, auch der Träger mit eigenem Mitarbeiter-Eintrag), findet unter **Passwort
  ändern** den Abschnitt **„Meine Tablet-PIN“**. Oben steht nur, ob eine PIN gesetzt ist („PIN ist gesetzt“ bzw. „Noch
  keine PIN“) – sonst nichts, auch keine Sperre. Nur mit dem eigenen Konto, **nie am Tablet**, und erst nach dem
  ersten eigenen Passwort.
  - **„PIN speichern“:** eigenes Passwort, dann die neue PIN zweimal. So setzt man auch die erste eigene PIN.
  - Dabei gehen **keine leicht zu erratenden PINs**: nicht 6 gleiche Ziffern (111111) und keine Reihe auf- oder
    abwärts (123456, 654321, 012345) – „Diese PIN ist zu leicht zu erraten …“. Leitung und Träger können im Büro
    weiterhin jede 6-stellige PIN setzen (für sie ändert sich nichts).
  - **„PIN zurücksetzen“** (nur solange eine PIN gesetzt ist): eigenes Passwort eingeben, Knopf drücken und die Frage
    „Danach kannst du am Tablet nicht stempeln, bis du eine neue PIN setzt.“ bestätigen. Das wirkt genau wie „PIN
    entfernen“ im Büro (siehe oben): nicht mehr auf dem Tablet, „PIN fehlt“ in der Liste, Sperre aufgehoben, und was am
    Tablet noch mit der alten PIN offen ist, endet sofort.
  - Ein **falsches Passwort** zählt bei beiden Knöpfen wie eine falsche Anmeldung: Nach 5 falschen Versuchen
    (Anmeldung, „Passwort ändern“ und PIN-Abschnitt zusammen) ist das Konto 15 Minuten gesperrt – auch für die
    Anmeldung.
  - Die beiden PIN-Felder sind für den Browser **keine Passwort-Felder** (die Ziffern erscheinen trotzdem als Punkte):
    So bietet der Browser oder ein Passwort-Manager nicht an, die PIN als neues Anmelde-Passwort zu speichern.
  - Ob jemand anderes dieselbe PIN hat, wird **nicht** geprüft und nie gemeldet – sonst würde die App verraten, dass
    eine andere Person diese PIN benutzt. Am Tablet wählt jede Person zuerst ihren Namen, gleiche PINs stören also nicht.
  - Die neue PIN wirkt wie eine neue PIN aus dem Büro: Eine Sperre der PIN ist aufgehoben, und was am Tablet noch mit
    der alten PIN offen ist (Kinder, „Dienstplan bearbeiten“, Unterschreiben), endet sofort. Die PIN selbst wird nirgends
    angezeigt oder protokolliert (ein Protokoll für PIN-Änderungen gibt es auch im Büro nicht).
  - Wer kein eigenes Konto hat, bekommt die PIN weiter von Leitung oder Träger; die können jede PIN auch weiterhin
    setzen, löschen und freischalten.
- **Aushilfen:** Wer sich als Aushilfe am Tablet einer anderen Einrichtung sperrt, wird von der **eigenen
  (Stamm-)Einrichtung** freigeschaltet – dort wird auch die PIN vergeben.

## 16. Erinnerungen

Auf der Seite **Kinder** steht oben im Bereich **„Heute“** (über der Anwesenheit; im Bereich „Wochenübersicht“ nicht)
der Kasten **„Erinnerungen“**: am Tablet, sobald es
aufgeschlossen ist, bei Leitung und Träger auf jedem Gerät. Mit dem eigenen Konto (Handy, privater PC) sehen
Mitarbeiter keine Erinnerungen – auch nicht die Geburtstage der Kollegen (die stehen aber als automatisches
Ereignis im Dienstplan und Jahreskalender, Abschnitt 17). Der Kasten lässt sich zuklappen; das
Gerät merkt sich, ob er zu- oder aufgeklappt ist. Gibt es nichts zu erinnern, ist er gar nicht da.

Die Einträge stehen in dieser Reihenfolge: überfällig, heute, dann nach Datum.

- **Entwicklungsdokumentation**: „Entwicklungsdoku für Lena Muster fällig am 12.11.“, am Tag selbst „… heute
  fällig“, danach rot „… überfällig seit 12.11.“, bis jemand **„Erledigt“** antippt. Liegt der Tag nicht im
  laufenden Jahr, steht das Jahr dabei („überfällig seit 03.04.2024“).
- **Elterngespräche**: nur am Tag des Gesprächs, den ganzen Tag: „Elterngespräch Lena Muster heute 14:00
  (Entwicklungsgespräch)“ – ohne „Erledigt“; am nächsten Tag ist der Eintrag weg (Abschnitt 8, „Elterngespräche“).
  Auch für Kinder, die noch nicht angefangen haben (Vertragskinder vor dem Eintritt, Vormerkungen): Mitarbeiter
  sehen sie nur für die zugesagte bzw. gewünschte Gruppe und nur, wenn das Tablet diese Kinder zeigt (Einstellung für
  Vormerkungen bzw. künftige Verträge); Leitung und Träger sehen alle. Ausgetretene Kinder nicht. Alle anderen
  Erinnerungen (Doku, Geburtstag, Abschied) gibt es nur für Kinder, die schon da sind.
- **Geburtstage der Kinder**: „Lena Muster wird am 12.11. 5 Jahre“, am Tag „Lena Muster hat heute Geburtstag (5)“.
- **Geburtstage der Mitarbeiter**: „Anna hat am 12.11. Geburtstag“, am Tag „Anna hat heute Geburtstag“ – ohne
  Jahr und ohne Alter. Ausgeschiedene Mitarbeiter stehen nicht da.
- **Abschied**: „Lena Muster verlässt uns am 31.07.“ – für Kinder mit eingetragenem Austritt und, wenn die
  automatische Abmeldung der Schulkinder eingeschaltet ist, für die Kinder, die sie abmelden wird. Ein Wechsel in
  eine andere Einrichtung gibt keine solche Erinnerung (ein geplanter, der nicht klappt oder aufgehoben wird, steht beim
  Träger, siehe Abschnitt „Kind in andere Einrichtung verschieben“).
- **Jetzt löschbar** (nur der Träger, nicht am Tablet): „3 Einträge dürfen gelöscht werden“, solange auf der Seite
  **Mehr → Datenschutz & Löschen** etwas aus irgendeiner Einrichtung löschbar ist; der Text führt dorthin (Abschnitt 15).
- **BEM anbieten** (wer das Recht für die Krankheitstage hat, also Leitung und Träger; nicht am Tablet, nie über sich
  selbst): „BEM anbieten: ‹Name› war in den letzten 12 Monaten ‹n› Arbeitstage krank (mehr als 6 Wochen, § 167 SGB IX)“
  mit „zum BEM“, solange kein BEM läuft; dazu „BEM-Einladung für ‹Name› noch nicht verschickt“ und „BEM ‹Name›:
  Antwortfrist abgelaufen – Antwort eintragen“, solange ein BEM wartet (Abschnitt 21, „BEM“).
- **Probezeit** (wer die Vertragsangaben sieht: der Träger, die Leitung mit „Vertragsangaben ansehen“; nicht am
  Tablet): „Probezeit von ‹Name› endet am ‹TT.MM.JJJJ›“ mit „zum Vertrag“, ab 4 Wochen vor dem letzten Tag der Probezeit
  bis einschließlich zu diesem Tag (Abschnitt 15, „Probezeit und Entgeltgruppe“).
- **Rückkehr aus längerer Abwesenheit** (Leitung und Träger mit dem Recht für die Krankheitstage; nicht am Tablet, nie
  über sich selbst): „‹Name› kommt am ‹TT.MM.JJJJ› zurück (längere Abwesenheit) – Rückkehr planen“ mit „zur Person“, ab
  2 Wochen vor dem ersten Arbeitstag nach einem bekannten Ende bis zu diesem Tag, ohne Grund (Abschnitt 15, „Längere
  Abwesenheit“).

Ist die aufschließende Person als Bezugserzieher des Kindes eingetragen, steht beim Eintrag **„dein Kind“**. Der
Name eines Kindes führt zu seiner Akte.

### Wer welche Kinder sieht

- Mitarbeiter mit Gruppe: die Kinder der **eigenen** Gruppe – nicht die Kinder einer Gruppe, die für sie nur zum
  Lesen freigeschaltet ist.
- **Kinder ohne Gruppe** sehen alle (wie im Gruppenbuch).
- Mitarbeiter ohne Gruppe, Aushilfen, Leitung und Träger: alle Kinder.
- Es zählen nur aktive Kinder (keine Vormerkungen, keine Ausgetretenen).

### Erledigt und Rückgängig

„Erledigt“ speichert das Datum und die Person (am Tablet die aufschließende Person, auch ohne eigenes Konto). Der
Eintrag verschwindet dann bis zur nächsten Fälligkeit. Pro Kind und Tag gibt es nur ein „Erledigt“: Tippt jemand
zweimal (oder tippen zwei Personen am selben Tag), bleibt es bei dem ersten Eintrag.

Erledigen dürfen:

- Mitarbeiter mit Gruppe: die Kinder der **eigenen** Gruppe und die Kinder ohne Gruppe – nicht die Kinder einer
  Gruppe, die für sie nur zum Lesen freigeschaltet ist (wie Eintragen in der Wochenübersicht),
- Mitarbeiter ohne Gruppe und Aushilfen: alle Kinder,
- Leitung und Träger: alle Kinder.

In der Kinderakte steht unter **„Entwicklungsdokumentation“**, wann und von wem sie zuletzt erledigt wurde und wann
sie als Nächstes fällig ist (rot erst nach dem Fälligkeitstag); dort gibt es ebenfalls „Erledigt“ und
**„Rückgängig“**. Zurücknehmen lässt sich nur das **letzte** „Erledigt“ eines Kindes. Mitarbeiter brauchen dafür
dieselbe Berechtigung wie zum Erledigen (das Kind in der eigenen Gruppe, ohne Gruppe oder als Aushilfe) und können
es nur **am selben Tag** zurücknehmen (falls aus Versehen getippt); Leitung und Träger jederzeit. Danach gilt wieder
das vorherige „Erledigt“. Bei einem ausgetretenen Kind lässt sich nichts mehr ändern.

### Einstellungen

Unter *Einstellungen → Kinder → Erinnerungen* legen Leitung und Träger für die Einrichtung fest (die
Entwicklungsdokumentation einer Gruppe steht auf der Seite der Gruppe: *Einstellungen → Gruppen → ‹Gruppe› →
Entwicklungsdokumentation*):

- **Geburtstage der Kinder**: wie viele Tage vorher erinnert wird (0 bis 30, voreingestellt 7),
- **Geburtstage der Mitarbeiter**: ebenso (0 bis 30, voreingestellt 7),
- **Abschied**: wie viele Wochen vorher (0 bis 12, voreingestellt 4),
- die **Entwicklungsdokumentation** je Gruppe und für die Kinder ohne Gruppe (voreingestellt jeweils „aus“):
  - **alle X Monate** (1 bis 24): fällig X Monate nach dem letzten „Erledigt“; ohne „Erledigt“ X Monate nach dem
    Eintritt (sonst nach dem geplanten Eintritt), frühestens X Monate nach dem **„Beginn“** (siehe unten),
  - **um den Geburtstag**: fällig am Geburtstag des Kindes; ohne „Erledigt“ am ersten Geburtstag ab dem Eintritt,
    frühestens ab „gilt seit“. Wer innerhalb der Vorlaufzeit vor dem Geburtstag „Erledigt“ antippt, hat die Doku
    für diesen Geburtstag erledigt,
  - dazu **„erinnern Wochen vorher“** (0 bis 12, voreingestellt 2).

  **„Beginn“ und „gilt seit“**: Die App merkt sich je Gruppe (und für die Kinder ohne Gruppe) einen Starttag. Ohne
  „Erledigt“ zählt die App erst ab diesem Tag.
  - Bei **„alle X Monate“** steht er als Datumsfeld **„Beginn“** neben der Auswahl. Beim Umstellen auf „alle X Monate“ ist
    heute eingetragen; ihr könnt aber jedes Datum der Jahre 2000 bis 2100 wählen, auch in der Vergangenheit oder Zukunft – zum Beispiel den
    01.09.2026 als Start des Kitajahres. Nach „Speichern“ gilt der neue Beginn sofort für alle Kinder der Gruppe, die
    noch kein „Erledigt“ haben. Beispiel: Beginn 01.09.2026 und „alle 12 Monate“ → fällig am 01.09.2027. Liegt der
    Beginn so weit zurück, dass X Monate schon vorbei sind, ist die Erinnerung **sofort rot (überfällig)** – das ist
    so gewollt. Ein Beginn in der Zukunft zeigt bis dahin keine Erinnerung.
  - Bei **„um den Geburtstag“** setzt die App den Tag selbst (der Tag, an dem die Erinnerung eingeschaltet oder die
    Art gewechselt wurde); er steht als „gilt seit ‹Datum›“ unter der Auswahl.

  So gibt es beim Einschalten **keine Flut alter Erinnerungen** für Kinder, die schon lange da sind: Bei „alle 12
  Monate“ mit Beginn heute ist die Doku für sie erst 12 Monate später fällig, bei „um den Geburtstag“ am nächsten
  Geburtstag. Ein Kind, das nach dem Beginn eintritt, zählt ab seinem Eintritt. Ändert ihr nur die Monate oder die
  Wochen vorher, bleibt der Tag gleich; beim Ausschalten wird er gelöscht, beim nächsten Einschalten neu gesetzt
  (heute). Bei Gruppen, die vor dem Update mit „gilt seit“ schon eingeschaltet waren, gilt der Tag jenes Updates.
  Ein „Erledigt“ geht immer vor: Danach zählt die App ab dem letzten „Erledigt“, der Beginn spielt keine Rolle mehr.

  Ein verpasster Termin bleibt in beiden Fällen **rot als überfällig stehen, bis jemand „Erledigt“ tippt** – auch
  wenn der Geburtstag schon lange vorbei ist.

  Es gilt die Einstellung der Gruppe, in der das Kind **heute** ist. Wechselt ein Kind die Gruppe oder ändert sich
  die Einstellung, gilt das sofort.

Den **Geburtstag eines Mitarbeiters** (Tag und Monat, ohne Jahr) tragen Leitung und Träger freiwillig in den
Stammdaten unter *Mitarbeitende* ein. Wer am 29. Februar Geburtstag hat, wird in Nicht-Schaltjahren am 28. Februar
erinnert (bei Kindern ebenso).

## 17. Termine und automatische Ereignisse im Dienstplan und Jahreskalender

### Eingetragene Termine

Ein Termin (Elternabend, Teamtag, Fortbildungstage …) steht **an einer Stelle eingetragen und an beiden zu sehen**: im
**Jahreskalender** (Zeile „Termine“ und Terminliste) und im **Dienstplan** an seinem Tag bzw. seinen Tagen (Spalte
„Info 1“, unter dem eigenen Text von Info 1 und vor den automatischen Ereignissen, gelb mit Kalender-Symbol, z. B.
„Elternabend 19:00–21:00“), ebenso in „Mein Dienstplan“, „Mein Kalender“, am Tablet und in den Ausdrucken von
Dienstplan und Jahreskalender. Die Spalte „Info 2“ enthält nur ihren eigenen Text (so entschieden am 30.11.2026).

- **Eintragen und ändern** (wer den Kalender bearbeiten darf, also Leitung und Träger und wem das Recht „Termine und
  Schließzeiten bearbeiten“ gegeben wurde): im Jahreskalender auf die Tageszahl in der Kopfzeile klicken, im Dienstplan
  auf das Datum klicken und im Tagesüberblick **„Termin eintragen“** wählen. Ein Klick auf einen Termin (im Kalender
  oder im Dienstplan) öffnet ihn zum Ändern oder Löschen – beides im selben Fenster. Am Tablet werden Termine nur
  angezeigt, nicht bearbeitet.
- **Mehrere Tage**: Das Feld **„bis einschließlich“** ist freiwillig. Leer bleibt der Termin ein Tag; mit einem
  Datum steht er an **jedem Tag** dieses Zeitraums (im Kalender als durchgehender Balken, auch über Wochenenden, im
  Dienstplan an jedem Tag des Monats). Die Uhrzeit „von“ gilt dann am ersten Tag, „bis“ am letzten. Angezeigt wird
  z. B. „Fortbildungstage 10.–12.3.“, am ersten Tag mit „ab 9:00“, am letzten mit „bis 16:00“; in der Terminliste
  steht „Beginn 9:00 · Ende 16:00“. Höchstens 366 Tage.
- **„Wer sieht den Termin?“** muss bei jedem Termin beantwortet werden:
  - **Alle** – alle Mitarbeitenden der Einrichtung, das Tablet und die Ausdrucke.
  - **Bestimmte Gruppen** – nur Mitarbeitende, deren **Stammgruppe** eine der gewählten Gruppen ist (Gruppen, die
    jemand nur lesen darf, zählen nicht; ein Gruppenwechsel gilt sofort).
  - **Bestimmte Personen** – nur die gewählten Mitarbeitenden.
  - **Nur Leitung und Träger** – sonst niemand.

  **Leitung, Träger und wer den Kalender bearbeiten darf, sehen immer alle Termine** ihrer Einrichtung. Alle anderen
  sehen nur, was für sie bestimmt ist – überall gleich: Kalender, Dienstplan, „Mein Dienstplan“, „Mein Kalender“ und
  Tablet. Gefiltert wird auf dem Server; von anderen Terminen kommt nichts beim Handy an, auch keine Anzahl. Wer außer
  einem selbst noch eingeladen ist, sehen Mitarbeitende nicht – außer bei „Für alle sichtbar“ (nächster Punkt).
- **„Für alle sichtbar“** (Häkchen, nur bei *Bestimmte Personen*, aus, wenn der Termin neu angelegt wird): Mit Häkchen
  sehen **alle Mitarbeitenden der Einrichtung** den Termin genau wie einen Termin für „Alle“ – in den Zeilen der
  gewählten Personen, in der Zeile „Termine“, in der Terminliste, im Dienstplan (Info 1), in „Mein Dienstplan“ und „Mein
  Kalender“, am Tablet und in den Ausdrucken (auch ohne „Interne Termine mitdrucken“). Er **gehört aber weiter nur zu den
  gewählten Personen**: Nur in deren Zeilen steht die gelbe Markierung, und bei einem Pflichttermin bleiben nur sie die
  Teilnehmenden. Ohne Häkchen bleibt alles wie oben: Andere Mitarbeitende bekommen von dem Termin nichts mit – keine
  Markierung, keine Anzahl. Das Häkchen gibt es auch beim Pflichttermin (*Für wen gilt er?* → *Bestimmte Personen*): Es
  sagt nur, wer den Termin **sieht**; für wen er gilt, ändert es nicht. In der Terminliste steht dann z. B.
  „Bestimmte Personen: Anna · für alle sichtbar“. Wählt man eine andere Antwort als *Bestimmte Personen*, fällt das
  Häkchen weg (die App speichert es dann nicht). Fällt die letzte Person aus der Liste (gelöscht, Wechsel der
  Einrichtung), wird der Termin wie immer „Nur Leitung und Träger“, und das Häkchen geht mit aus. Termine, die es schon
  gab, haben das Häkchen nicht – niemand sieht mehr als vorher. Beim Pflichttermin einer Schließzeit steht das Häkchen
  nicht im Schließzeit-Fenster; es bleibt, wie es ist.
- **„Auch am Tablet“** (Häkchen, an, wenn der Termin neu angelegt wird): Es steht nur bei Terminen, die das Tablet
  überhaupt zeigt – für **„Alle“** oder mit **„Für alle sichtbar“**. Nimmst du es weg, zeigt das **Kita-Tablet** den
  Termin nicht mehr (Dienstplan und Kalender am Tablet, auch nach dem PIN); alle anderen sehen ihn weiter wie gewählt –
  Mitarbeitende mit eigenem Konto, Leitung und Träger. **Ausdrucke bleiben unverändert**: Sie zeigen den Termin weiter
  (auch ein Ausdruck, der am Tablet gemacht wird). Beim Update (Migration 0158) bekamen alle bestehenden Termine das
  Häkchen – das Tablet zeigt also genau das, was es vorher zeigte.
- **Ausdrucke** (Dienstplan und Jahreskalender, auch als PDF) hängen oft aus: Sie zeigen **für jeden nur Termine für
  „Alle“** und solche mit **„Für alle sichtbar“** – im Plan, in der Zeile „Termine“ und in der Terminliste. Leitung, Träger und wer den Kalender bearbeiten
  darf, sehen auf der Druckseite das Häkchen **„Interne Termine mitdrucken“** (aus, wenn die Seite geöffnet wird; es
  wird nicht gemerkt). Mit Häkchen stehen alle Termine im Ausdruck, und die Überschrift sagt „enthält interne Termine“.
- **Tablet**: Ohne Entsperren – auch in der Kachel „Dienstplan“ nach dem PIN – zeigt das Tablet nur Termine für
  **Alle** (und solche mit „Für alle sichtbar“), und davon nur die mit **„Auch am Tablet“**. Nur während jemand nach dem PIN den Dienstplan am Tablet bearbeitet („Dienstplan bearbeiten“), sieht er die
  Termine so, wie er sie mit seinem eigenen Konto sieht.
- **Gruppe oder Person gelöscht**: Sie fällt aus der Liste des Termins. Wird die Liste dadurch leer, gilt der Termin
  ab dann als **„Nur Leitung und Träger“** – er wird nie für mehr Leute sichtbar. Wer ausscheidet und endgültig
  gelöscht wird (Abschnitt 15, „Sofort“-Daten), verschwindet ebenso aus den Listen; wer in eine andere Einrichtung
  wechselt, fällt beim Wechsel aus den Listen der alten Einrichtung (und sieht ihre Termine nicht mehr).
- **Ausgeschiedene beim Ändern eines Termins**: Steht jemand auf der Liste, der schon ausgeschieden ist, zeigt das
  Fenster ihn ausgegraut als „(ausgeschieden)“ mit einem Hinweis; beim Speichern wird er aus der Liste entfernt. Bleibt
  dann niemand übrig, wird der Termin „Nur Leitung und Träger“.
- **Nicht Teil der Freigabe**: Termine werden wie die automatischen Ereignisse immer so gezeigt, wie sie gerade
  eingetragen sind, auch in einem schon freigegebenen Monat. Ein neuer oder geänderter Termin macht den Monat nicht
  „geändert“, löst keine Benachrichtigung aus und braucht kein erneutes Freigeben (anders als die Info-Texte, die zum
  Plan gehören).
- **Aus der früheren Ja/Nein-Frage**: Termine, die „auch für Mitarbeitende sichtbar“ waren, gelten als **Alle**, die
  übrigen als **Nur Leitung und Träger** – niemand sieht mehr als vorher.

### Termine in der Zeile einer Person (Jahreskalender)

- **Eintragen**: Im Jahreskalender den **Tag der Person anklicken** – im Fenster mit Urlaub, Krank, ÜF … steht für alle,
  die den Kalender bearbeiten dürfen, der Knopf **„Termin eintragen“**. Er öffnet das gewohnte Termin-Fenster mit diesem
  Tag, *Bestimmte Personen* ist gewählt und diese Person angehakt; weitere Personen können dazu, „Für alle sichtbar“ ist
  aus. Wer den Kalender nicht bearbeiten darf, sieht den Knopf nicht (und die App lehnt es ab). Bei jemandem, der
  schon ausgeschieden ist (seine Zeile steht für das Jahr noch da), ist der Knopf ausgegraut mit dem Hinweis, dass sich
  Termine nur für Mitarbeitende eintragen lassen, die noch da sind – wie das Termin-Fenster Ausgeschiedene beim
  Speichern aus der Liste nimmt.
- **Anzeige**: Ein Termin für *Bestimmte Personen* steht zusätzlich **in der Zeile jeder gewählten Person** als
  schmaler gelber Streifen am unteren Rand des Tages – über mehrere Tage an jedem Tag (auch über Urlaub oder Krank
  hinweg; die Farbe des Tages bleibt). Das gilt auch für Termine, die schon vorher so eingetragen waren. Der Tooltip
  nennt Tag, Uhrzeit und Titel („Termin: 14.10. 9:00–10:00 Gespräch“). Die Legende nennt „Termin einer Person“, sobald
  ein solcher Streifen zu sehen ist (wer den Kalender nicht bearbeiten darf und nur Urlaub plant, sieht keine Termine, also auch keine Streifen).
- **Klicken**: Wer den Kalender bearbeiten darf, öffnet den Termin mit einem Klick auf den Streifen zum Ändern (am
  Handy oder Tablet ist der Streifen halb so hoch wie der Tag, damit er sich gut antippen lässt); das
  Fenster nach einem Klick auf den Tag der Person listet die Termine dieses Tages ebenfalls („Termine an diesem Tag“).
  In „Mein Kalender“ öffnet ein Tippen auf einen Tag mit Streifen (oder auf einen Termin in der Zeile „Termine“) den
  Termin nur zum Ansehen: Titel, Tag und Uhrzeit.
- **Wer sieht die Streifen?** Leitung, Träger und wer den Kalender bearbeiten darf, sehen alle. Alle anderen sehen
  einen Termin ohne „Für alle sichtbar“ nur in ihrer **eigenen** Zeile (wer außer ihnen noch dabei ist, bleibt
  verborgen); einen Termin mit „Für alle sichtbar“ in den Zeilen aller gewählten Personen. Im Ausdruck des
  Jahreskalenders stehen die Streifen der Termine, die der Ausdruck zeigt (also „Für alle sichtbar“, mit „Interne
  Termine mitdrucken“ alle).
- (Technisch: Spalte `calendar_events.visible_to_all`, die eine Regel für alle Anzeigen ist `eventVisibleTo` in
  `shared/domain/calendarEvents.ts`; welche Personen eines Termins jemand gezeigt bekommt, entscheidet
  `shownEmployeeIds`. `POST`/`PUT /api/calendar-events` nehmen `visibleToAll`; fehlt es beim Ändern, bleibt es, wie es
  war; bei einer anderen Antwort als *Bestimmte Personen* wird es still übergangen, nicht abgelehnt.)

### Pflichttermine als Termine (Teilnahme bestätigen)

Ein Termin kann zugleich ein **Pflichttermin** sein (Erste-Hilfe-Kurs, Belehrung Infektionsschutz, Betriebsarzt im
Haus …, die Arten aus *Einstellungen → Mitarbeitende → Pflichttermine*).

- **Wer darf das?** Einen Termin zum Pflichttermin machen, einen Pflichttermin ändern oder löschen: wer Pflichttermine
  eintragen darf (Rechte-Seite: Mitarbeiter „pflegen“) **und** Termine bearbeiten darf („Termine und Schließzeiten
  bearbeiten“) – im Normalfall Leitung und Träger. **Die Teilnahme bestätigen** darf, wer Pflichttermine eintragen darf
  (Mitarbeiter „pflegen“); der Knopf steht im Jahreskalender und im Termin-Fenster des Dienstplans. Wer nur den Kalender
  bearbeiten darf, sieht den Pflichttermin im Fenster, kann ihn aber nicht ändern oder löschen – auch in der Terminliste
  hat ein Pflichttermin für ihn keinen Löschen-Knopf.
- **Welche Arten?** Alle Pflichttermine der Einrichtung außer **Erweitertes Führungszeugnis** und den Untersuchungen nach
  dem **JArbSchG** (Erst- und Nachuntersuchung). Sie belegen etwas für eine einzelne Person (Einsicht ins
  Führungszeugnis nach § 72a SGB VIII mit eigener Löschfrist, die Untersuchung beim Arzt) – ein Haken für eine ganze
  Gruppe würde Nachweise eintragen, die niemand gesehen hat. Sie stehen nicht in der Auswahl, und die App lehnt sie ab;
  eingetragen werden sie weiter bei der Person.
- **Eintragen**: Im Termin-Fenster das Häkchen **„Pflichttermin“** setzen und die Art wählen. Statt „Wer sieht den
  Termin?“ heißt die Frage dann **„Für wen gilt er?“**: *Alle Mitarbeitenden*, *Bestimmte Gruppen* (nach Stammgruppe)
  oder *Bestimmte Personen*. Wer teilnehmen soll, sieht den Termin auch – „Nur Leitung und Träger“ gibt es hier nicht.
- **Vorher – „geplant am …“**: Bis zum letzten Tag des Termins steht bei jeder Person, für die er gilt, an dieser Art
  „geplant am 14.10.2026“ (über mehrere Tage „geplant vom … bis …“): in der Liste *Mitarbeitende* (Spalte
  „Pflichttermine“, auch wenn die Art gerade nicht fällig ist) und bei der Person unter *Pflichttermine und
  Fortbildungen*. Gibt es mehrere, zählt der früheste.
- **Danach – „Teilnahme bestätigen“**: Ab dem (letzten) Tag des Termins steht im Termin-Fenster (Jahreskalender und
  Dienstplan) und in der Terminliste der Knopf **„Teilnahme bestätigen“**. Er zeigt alle, für die der Termin gilt, wie
  sie **heute** in der App stehen: bei Gruppen alle mit dieser Stammgruppe (die App merkt sich frühere Stammgruppen
  nicht), ohne die, die vor dem ersten Tag ausgeschieden sind oder erst nach dem letzten Tag anfangen. Wer an **jedem**
  Tag des Termins in einer längeren Abwesenheit ist (Langzeitkrank, Kur/Reha, Sonstiges, eingetragener Mutterschutz,
  volle Elternzeit), steht nicht zur Auswahl: Eine Zeile unter der Liste nennt sie als „abwesend“ (ohne Grund), und für
  sie wird nichts eingetragen oder entfernt – außer eine frühere Bestätigung oder ein Eintrag von Hand an dem Tag nennt
  sie schon (dann stehen sie in der Liste, mit Haken). Die Fortbildung aus dem Termin im Dienstplan allein reicht dafür
  nicht: Sie stammt dann von vor der Abwesenheit und steht bei der Abwesenheit als „bitte entfernen“. Beim ersten Mal
  haben alle einen Haken; wer nicht da war, bekommt den Haken weggenommen. Beim Speichern bekommt jede Person mit Haken
  den Pflichttermin mit dem **letzten Tag des Termins** eingetragen – genau wie von Hand, also mit denselben Regeln
  (z. B. kein Tag in der Zukunft), und die Fälligkeit rechnet sich neu. Wer keinen Haken hat, bleibt „fällig“ oder
  „überfällig“. Ist der Pflichttermin an diesem Tag schon von Hand eingetragen, zählt dieser Eintrag: Es kommt keiner
  dazu, und er bleibt ein Eintrag von Hand. **Zwei gleiche Einträge an einem Tag gibt es nie**: Trägt jemand denselben
  Tag später von Hand ein, ersetzt dieser Eintrag den aus dem Termin.
- **Noch einmal bestätigen**: Das Fenster zeigt dann die gespeicherten Haken. Geändert oder entfernt werden **nur die
  Einträge, die aus diesem Termin stammen**; von Hand eingetragene bleiben immer. Wer schon eingetragen war und
  inzwischen in einer anderen Gruppe ist, steht weiter in der Liste (zum Entfernen). Wer ausgeschieden ist und dessen
  Löschfrist für Pflichttermine abgelaufen ist („Beurteilungen und Zeugnisse“, Abschnitt 15), steht **nicht** mehr in
  der Liste: Die App trägt für diese Personen nichts mehr ein und nimmt nichts weg, damit schon gelöschte Einträge nicht
  zurückkommen. Das Fenster sagt, wie viele das sind.
- **„Offen für dich“**: Pflichttermine, deren letzter Tag erreicht ist und deren Teilnahme noch nicht bestätigt ist,
  stehen bei Leitung und Träger (mit beiden Rechten) unter „Offen für dich“ als „… Pflichttermine: Teilnahme
  bestätigen“, mit einem Link, der das Fenster des frühesten öffnet – auch für Konten ohne eigene Mitarbeiter-Akte.
- **Wer sieht die Teilnahme?** **Wer** teilgenommen hat, sieht nur, wer die Teilnahme bestätigen darf (im Fenster
  „Teilnahme bestätigen“), und wer die Pflichttermine der Person sehen darf (dort steht der Eintrag). **Dass und wann**
  bestätigt wurde („Teilnahme bestätigt am …“ in der Terminliste), sehen alle, die alle Termine sehen (Leitung, Träger
  und wer Termine bearbeiten darf). Mitarbeitende sehen den Termin (als Teilnehmende), aber weder ob noch wer bestätigt
  wurde.
- **Ändern nach dem Bestätigen**: Ein anderes Datum verschiebt die Einträge aus diesem Termin auf den neuen letzten
  Tag, eine andere Art verschiebt sie zu dieser Art. Steht dort (Tag und Art) schon ein Eintrag von Hand, zählt dieser,
  und der aus dem Termin entfällt. In die Zukunft lässt sich ein bestätigter Termin nicht verlegen
  (die Einträge lägen sonst in der Zukunft). Wird das Häkchen „Pflichttermin“ weggenommen, bleiben die Einträge bei
  den Personen, als wären sie von Hand eingetragen.
- **Löschen**: Die App fragt vorher („Bestätigte Teilnahmen bleiben bei den Personen eingetragen“). Die Einträge
  bleiben, nur die Verbindung zum Termin fällt weg. Wird eine eigene Art gelöscht, wird der Termin ein normaler Termin
  (ihre Einträge gehen wie bisher mit der Art).
- **Wechsel in eine andere Einrichtung**: Die Einträge gehen mit (wie alle Pflichttermine) und gelten dort als von Hand
  eingetragen.
- **Löschfristen**: Die Einträge sind ganz normale Pflichttermine und folgen deren Löschfrist (Abschnitt 15).

### Pflichttermin als Fortbildung im Dienstplan

Ist ein Pflichttermin eine Fortbildung (z. B. ein Erste-Hilfe-Kurs außer Haus), kann die App sie allen Teilnehmenden in
den Dienstplan schreiben.

- **Eintragen**: Mit dem Häkchen „Pflichttermin“ erscheinen zwei weitere: **„Ist eine Fortbildung – im Dienstplan
  eintragen“** und **„Ganze Dauer als Arbeitszeit anrechnen“** (wird mit dem ersten gleich angehakt, lässt sich
  wegnehmen). Der Termin braucht dann eine **Uhrzeit von–bis** (Ende nach Beginn); sonst sagt das Fenster, was fehlt.
  Bei mehreren Tagen gilt die Uhrzeit an jedem Tag, **auch am Samstag und Sonntag** (ein Kurs am Samstag ist
  Arbeitszeit). Freiwillig lässt sich eine **Pause von–bis** angeben; sie muss in der Uhrzeit liegen und mindestens so
  lang sein wie gesetzlich vorgeschrieben (über 6 Stunden 30 Minuten, über 9 Stunden 45 Minuten). Mit „Ganze Dauer“
  zeigt das Fenster, was je Tag angerechnet wird („Angerechnet je Tag: 7:30 Std. (30 Min. Pause)“).
- **Was passiert beim Speichern**: Jede Person, für die der Termin gilt („Für wen gilt er?“), bekommt an jedem Tag einen
  Eintrag **„Fortbildung“** mit der Uhrzeit (und der Pause, falls angegeben). Der Titel des Termins steht **nicht** im
  Dienstplan (den sehen alle; den Termin nur die, für die er gilt). Das ist eine ganz normale Änderung des Dienstplans:
  im Entwurf als Änderung bis zur nächsten Freigabe, in einem freigegebenen Monat mit „geändert“ und im
  Änderungsprotokoll mit der Person, die gespeichert hat. Die App merkt sich, welche Einträge aus dem Termin stammen und
  an welchen Tagen sie welche Fortbildung eingetragen hat.
- **Wer nichts bekommt**: wer an dem Tag noch nicht oder nicht mehr beschäftigt ist, in einer anderen Einrichtung
  aushilft, Feiertag hat, eine **eigene** Schließzeit im Modus „Urlaub“ gebucht hat (wer in einer Schließzeit arbeitet,
  z. B. an einem pädagogischen Tag, bekommt die Fortbildung; zu Schließzeiten im Modus „Schließtag“ siehe „Am
  Schließtag“ unten), Urlaub hat, abwesend ist (Krank, Mutterschutz, Elternzeit,
  längere Abwesenheit, Schule …) oder schon eine Fortbildung eingetragen hat. Eine längere Abwesenheit gilt dabei an
  **jedem** Tag ihres Zeitraums, auch am Wochenende – ein im Dienstplan eingetragener Mutterschutz auch an einem Samstag,
  an dem der Mutterschutz selbst nicht im Plan steht. Steht an dem Tag ein Eintrag **in der Zeit
  des Termins** (ein Dienst, VZ, Büro …), bleibt dieser stehen, und die Fortbildung kommt **nicht** dazu
  (Überschneidung). Einträge außerhalb der Zeit (z. B. Frühdienst bis 9:00, Kurs ab 9:00) bleiben, die Fortbildung kommt
  daneben. Nach dem Speichern listet ein Fenster **jeden** Tag ohne Fortbildung mit dem Grund (Überschneidungen zuerst).
  Krank, Mutterschutz und Elternzeit nennt es nur, wer Krankheitstage sehen darf; alle anderen lesen „abwesend“. Das
  Fenster nennt außerdem die Tage, an denen die Person **kein Tagessoll** hat (freier Tag in Teilzeit, Wochenende): ohne
  „Ganze Dauer als Arbeitszeit anrechnen“ gibt es dafür keine Stunden. Ohne solche Tage sagt nur eine kurze Meldung, wie
  viele Tage eingetragen wurden. Überschneidungen ab heute stehen außerdem als Warnung im Dienstplan („Anna: Fortbildung
  (Pflichttermin) 9:00–17:00 nicht eingetragen – ein Eintrag liegt in dieser Zeit …“; ohne den Titel, weil auch
  Dienstplaner ihn sehen, für die der Termin nicht gilt), bis der Tag eine Fortbildung hat oder der Eintrag aus der Zeit
  ist. Dann den Eintrag verschieben und den Termin noch einmal speichern, oder die Fortbildung von Hand eintragen.
- **Am Schließtag** (so entschieden am 2.12.2026): Liegt der Termin auf einem Tag, an dem die Person eine
  Schließzeit im Modus **„Schließtag“** gebucht hat (z. B. ein Teamtag oder Fortbildungstag, an dem die Kita zu ist),
  bekommt sie die Fortbildung **trotzdem** – mit Uhrzeit und Pause aus dem Termin. Der Schließtag bleibt **im
  Hintergrund** bestehen (er wird weder gelöscht noch ersetzt). Im Dienstplan steht in der Zelle **nur die Uhrzeit**,
  z. B. „9:00–16:00“ – weder „Fortbildung“ noch „Schließtag“; die Zelle hat die Farbe des Schließtags, beim Zeigen mit
  der Maus steht „Fortbildung an einem Schließtag“. Der **Titel** des Termins steht wie immer in der Spalte „Info 1“,
  für alle, die den Termin sehen dürfen (siehe „Eingetragene Termine“). So auch im Ausdruck/PDF, am Tablet und in
  „Mein Dienstplan“; im Jahreskalender steht der Tag als Fortbildung. Das Fenster nach dem Speichern listet diese
  Tage nicht als „nicht eingetragen“.
  - **Stunden** zählen nie doppelt: ohne „Ganze Dauer als Arbeitszeit anrechnen“ zählt der Tag wie ein Schließtag
    (Tagessoll), die Fortbildung bringt nichts dazu; **mit** dem Häkchen zählt die ganze Zeit des Kurses (abzüglich
    Pause) **statt** des Tagessolls des Schließtags. Das gilt überall gleich: Stundenkonto, Soll/Ist, Wochen- und
    Monatssummen, Zeiterfassung – und **unabhängig von der Anrechnung** der Codes „Schließtag“ und „Fortbildung“
    unter *Einstellungen → Dienstplan → Codes* (so entschieden am 14.12.2026: das Häkchen gilt immer). Beispiel:
    32 Stunden/Woche, Mo–Do 7:00–13:15, Fr Schließtag mit Kurs 8:00–16:00 (Pause 12:00–12:30, Häkchen), Sa Homeoffice
    8:00–8:30 → 25:00 + 7:30 + 0:30 = 33:00, die Woche steht bei **+1:00**; bei 39 Stunden mit 31:15 an Mo–Do
    bringt der Kurs 7:30 statt 7:48 (**−0:15**). In der Zelle steht unter der Uhrzeit klein **„(volle Dauer)“**, beim
    Zeigen mit der Maus „Fortbildung an einem Schließtag (volle Dauer)“.
  - Die Person ist beim Kurs, nicht im Haus: Sie zählt nicht als anwesend (Gruppe, Tagesüberblick,
    Personalschlüssel, Besetzungsregeln), und es gibt kein „Eintrag fehlt“.
  - Eine Schließzeit im Modus **„Urlaub“** hält den Tag weiter frei (das Fenster nennt ihn wie bisher mit „Urlaub“),
    ebenso Krank, Urlaub, längere Abwesenheit usw. Wer **„Urlaub nur an Schließtagen“** hat, arbeitet am Schließtag
    ohnehin und bekommt die Fortbildung ganz normal.
  - Ändern oder Löschen des Termins passt nur seine eigenen Einträge an; der Schließtag bleibt immer. Wird die
    Schließzeit gelöscht (oder der Tag aus ihr herausgenommen), bleibt die Fortbildung als normale „Fortbildung 9:00–16:00“
    stehen. Wird eine Schließzeit im Modus „Schließtag“ **nach** dem Termin angelegt oder über einen solchen Tag
    verlängert, bucht die App den Schließtag **neben** die Fortbildung aus dem Termin (ebenso neben eine von Hand
    eingetragene Fortbildung mit Uhrzeit, samt ihrer „2. Pause“) – das Ergebnis ist dasselbe, wie wenn der Termin danach
    gekommen wäre (andere Einträge des Tages ersetzt die Schließzeit wie bisher). Eine Schließzeit
    im Modus „Urlaub“ ersetzt die Fortbildung wie bisher; wird eine Schließzeit von „Schließtag“ auf „Urlaub“
    umgestellt, entfernt die App die Fortbildung aus dem Termin an diesen Tagen ebenso (Urlaub hält den Tag frei). Steht
    dort dagegen eine **von Hand** eingetragene Fortbildung mit Uhrzeit, bleibt sie, und die App nimmt an diesem Tag
    (ab heute) stattdessen den Schließtag weg – kein Urlaub neben dem Kurs, es wird kein Urlaubstag verbraucht (wie vor
    dem 14.12.2026, als die Fortbildung den Schließtag ersetzte).
  - **Fortbildung von Hand am Schließtag** (so entschieden am 14.12.2026): Wer im Dienstplan eine Fortbildung **mit
    Uhrzeit** in eine Zelle mit Schließtag einträgt (Eintrag-Fenster „Fortbildung…“, auch über mehrere Zellen und am
    Tablet nach „Dienstplan bearbeiten“), ersetzt den Schließtag **nicht** mehr: Er bleibt im Hintergrund, genau wie bei
    der Fortbildung aus einem Pflichttermin – die Zelle zeigt nur die Uhrzeit auf der Farbe des Schließtags, mit
    „(volle Dauer)“, wenn das Häkchen gesetzt ist; die Stunden zählen wie oben (Tagessoll oder mit „volle Dauer
    anrechnen“ die Kurszeit, nie beides). Schließzeit, Personalakte („Zeiten & Urlaub“) und Jahreskalender zeigen den
    Tag weiter als Schließtag. Fehlte der Schließtag in der Zelle (z. B. vorher mit „Leeren“ gelöscht), bucht die App
    ihn dabei wieder dazu – auch beim Ändern der Uhrzeit der Fortbildung über ihren Eintrag –, nur wo die Schließzeit
    die Person an dem Tag bucht (Arbeitstag, nicht „Urlaub nur an Schließtagen“, keine längere Abwesenheit, schon in
    der Einrichtung) und nur in eine Zelle, in der sonst nichts außer Fortbildungen und Pausen steht. Das gilt nur für Schließzeiten im Modus „Schließtag“; eine im Modus „Urlaub“ wird wie bisher ersetzt.
  - **Wieder entfernen**: Löscht man die Fortbildung (× am Eintrag, „Leeren“) oder trägt eine andere Fortbildung mit
    Uhrzeit ein, bleibt der Schließtag – der Tag ist wieder ein ganz normaler Schließtag (kein Minus). Erst ein
    weiteres „Leeren“ löscht den Schließtag selbst. „Nur Dienste löschen“ lässt beides stehen.
  - **Alles andere wie bisher**: Ein Dienst, Sonderdienst, Urlaub, Krank oder eine Fortbildung **ohne** Uhrzeit ersetzt
    den Schließtag wie bisher.
  - **Fortbildung von Hand und Pflichttermin**: Steht an einem Schließtag schon eine von Hand eingetragene Fortbildung
    und kommt die Person (wieder) zum Termin dazu, macht die App beim Speichern des Termins **diese** Fortbildung zur
    Fortbildung aus dem Termin – es entsteht keine zweite, im Fenster danach zählt der Tag als eingetragen:
    - beim **Pflichttermin der Schließzeit** an einem ihrer Schließtage, wenn die Fortbildung **dieselbe Uhrzeit
      von–bis** hat wie der Termin (so entschieden am 14.12.2026). Pause und „volle Dauer“ kommen dann aus dem Termin
      (wie bei allen Teilnehmenden), eine **Notiz** an der Fortbildung bleibt stehen, auch wenn der Termin später erneut
      gespeichert wird. Ändert sich dabei Pause oder „volle Dauer“, ist das eine normale Änderung des Dienstplans (im
      freigegebenen Monat „geändert“);
    - bei einem **anderen** Pflichttermin nur, wenn sie **genau** wie dessen Fortbildung ist (gleiche Uhrzeit, Pause,
      „volle Dauer“, keine Notiz); die Zelle bleibt dann, wie sie ist.
    Nie übernommen wird eine Fortbildung, die schon zu einem Termin gehört, und nie an einem Tag, an dem die Fortbildung
    aus dem Termin **von Hand entfernt** wurde (dann gilt „wieder eintragen“, siehe unten). Sonst bleibt sie von Hand
    eingetragen, und das Fenster nennt den Tag wie bisher mit „Fortbildung schon eingetragen“.
  - **Update 0168 (einmalig beim Start nach dem Update)**: Tage **ab heute**, an denen eine von Hand eingetragene
    Fortbildung mit Uhrzeit den Schließtag früher ersetzt hatte, bekommen ihn zurück (nach denselben Regeln wie oben:
    nur wo die Schließzeit die Person bucht und nur, wenn in der Zelle außer Fortbildungen und Pausen nichts steht).
    Würde ein Pflichttermin, für den die Person eingetragen ist, die Fortbildung beim Speichern übernehmen (siehe
    oben), wird sie dabei zur Fortbildung aus dem Termin. Vergangene Tage bleiben, wie sie sind (sie zählten schon
    richtig). In einem **freigegebenen** Monat zeigt der Dienstplan die geänderten Zellen als „geändert“, bis der Monat
    erneut freigegeben wird (die Änderung stammt von der App, nicht von einer Person). Das Server-Protokoll meldet beim
    Start, wie viele Tage es waren. Schlägt die Heilung fehl, startet die App trotzdem: Der Fehler steht im
    Server-Protokoll, nichts wurde geändert, und sie wird beim nächsten Start erneut versucht.
- **Ändern**: Speichern mit anderer Uhrzeit, Pause, anderen Tagen oder anderen Teilnehmenden passt **nur die Einträge
  aus dem Termin** an (neu, geändert, verschoben, entfernt) – und **nur ab heute**. Tage vor heute bleiben, wie sie sind:
  Was dort steht, ist der Nachweis, wer da war, auch wenn sich die Gruppen inzwischen geändert haben (das Fenster sagt es
  bei einem Termin, der schon begonnen hat). Beim **Anlegen** eines Termins in der Vergangenheit trägt die App die
  Fortbildung auch an den vergangenen Tagen ein – ebenso, wenn bei einem schon gespeicherten Pflichttermin „Ist eine
  Fortbildung – im Dienstplan eintragen“ **zum ersten Mal** angehakt wird (z. B. erst die Teilnahme erfasst, die
  Stunden später gewünscht). Es gelten dieselben Regeln (wer abwesend war, bekommt keine; Überschneidungen stehen im
  Fenster danach), das Termin-Fenster sagt es vorher. Liegen solche Tage in einem schon **freigegebenen** Monat, fragt
  die App vor dem Speichern: „Im freigegebenen Monat Oktober 2026 werden 4 Einträge geändert – der Monat muss danach
  erneut freigegeben werden“. Von Hand eingetragene Einträge bleiben immer. Ein Eintrag aus dem
  Termin, den jemand im Dienstplan von Hand ändert (Uhrzeit, „volle Dauer“), gilt ab dann als von Hand eingetragen. Wird
  „Im Dienstplan eintragen“ oder „Pflichttermin“ weggenommen, entfernt das Speichern die Einträge aus dem Termin ab heute
  (das Fenster sagt es vorher).
- **Von Hand entfernt**: Löscht jemand eine Fortbildung aus dem Termin im Dienstplan, kommt sie beim nächsten Speichern
  des Termins **nicht wieder**. Das Termin-Fenster listet solche Tage ab heute unter „Von Hand entfernt“; mit **„wieder
  eintragen“** und Speichern kommt die Fortbildung dort zurück.
- **Löschen**: Die App fragt vorher und sagt, dass die Fortbildungen aus diesem Termin ab heute aus dem Dienstplan
  entfernt werden; Tage vor heute und von Hand eingetragene bleiben.
- **Teilnahme bestätigen**: Aufgelistet sind auch alle, die die Fortbildung im Dienstplan haben – außer wer an jedem Tag
  des Termins in einer längeren Abwesenheit ist (steht unter „abwesend“, ohne Haken, siehe oben). Wurde jemandem die
  Fortbildung im Dienstplan von Hand entfernt (an allen Tagen), steht die Person ohne Haken da, mit dem Hinweis „im
  Dienstplan von Hand entfernt“. Wer keinen Haken bekommt,
  verliert die Fortbildungen aus diesem Termin – auch an vergangenen Tagen und in einem freigegebenen Monat, in einem
  Schritt mit der Bestätigung. Das Fenster sagt es vorher („Bei 2 Personen wird die Fortbildung im Dienstplan entfernt –
  das ändert ihr Stundenkonto“, dazu welcher freigegebene Monat als „geändert“ markiert wird). Neu eingetragen wird
  dabei keine Fortbildung, auch nicht für später Angehakte. Nach der Bestätigung gelten für spätere Änderungen des
  Termins nur noch die, die teilgenommen haben.
- **Wer darf das?** Zusätzlich zu den Rechten für Pflichttermine (Termine bearbeiten und Mitarbeiter „pflegen“) braucht
  es das Recht, den **Dienstplan zu bearbeiten**. Ohne dieses Recht ist das Häkchen ausgegraut (mit dem Grund), und einen
  Termin, dessen Fortbildung im Dienstplan steht, kann man dann weder ändern noch löschen; auch eine Bestätigung, die
  Fortbildungen entfernen würde, geht nicht (das Fenster sagt es, „Teilnahme bestätigen“ ist dann ausgegraut). Die App
  prüft das auf dem Server.
- **Stundenkonto**: Mit „Ganze Dauer als Arbeitszeit anrechnen“ zählt die ganze Zeit der Fortbildung abzüglich der
  Pause statt des Tagessolls (siehe Abschnitt 21, „Fortbildung: volle Dauer anrechnen“); ohne das Häkchen wie bisher das
  Tagessoll.
- **Wechsel in eine andere Einrichtung**: Die Fortbildungen bleiben im Dienstplan und gelten ab dann als von Hand
  eingetragen.
- **Art gelöscht**: Wird die Art des Pflichttermins gelöscht, wird der Termin ein normaler Termin; seine Fortbildungen
  bleiben im Dienstplan und gelten ab dann als von Hand eingetragen.

### Schließtag als Pflichttermin (Schließzeiten)

Ist ein Schließtag zugleich ein Pflichttermin (z. B. ein Erste-Hilfe-Kurs am Teamtag), lässt sich das direkt bei der
Schließzeit eintragen (so entschieden am 2.12.2026): **Kalender & Urlaub → Schließzeiten**, beim Anlegen oder Ändern.

- **Nur bei „Schließtag“**: Steht „Eintragen als“ auf **„Schließtag“**, erscheint das Häkchen **„Ist ein
  Pflichttermin“** (bei „Urlaub“ nicht; die App lehnt es dort auch ab). Angehakt kommen dieselben Felder wie beim
  Pflichttermin im Termin-Fenster: **welcher Pflichttermin** (dieselbe Auswahl, ohne Führungszeugnis und
  JArbSchG-Untersuchungen), **Titel** (zuerst der Name der Schließzeit, änderbar), **Uhrzeit von–bis** (Pflicht, Ende
  nach Beginn), freiwillig eine **Pause** (in der Uhrzeit, mindestens die gesetzliche), **„Ganze Dauer als Arbeitszeit
  anrechnen“** (angehakt, lässt sich wegnehmen) und **„Für wen gilt er?“** (Alle / Bestimmte Gruppen / Bestimmte
  Personen). „Ist eine Fortbildung – im Dienstplan eintragen“ ist dabei immer an.
- **Was passiert**: Beim Speichern legt die App **einen** Pflichttermin über die Tage der Schließzeit an, in einem
  Schritt mit der Schließzeit (ist etwas am Pflichttermin falsch, wird auch die Schließzeit nicht gespeichert). Er
  steht im Kalender, in der Terminliste und in Info 1 wie jeder andere Termin, mit „Teilnahme bestätigen“ und unter
  „Offen für dich“; im Dienstplan bekommen die Teilnehmenden die Fortbildung mit der Uhrzeit, und der Schließtag bleibt
  im Hintergrund (siehe „Am Schließtag“ oben: in der Zelle nur die Uhrzeit, Stunden nie doppelt). In der Liste der
  Schließzeiten steht unter dem Namen „Pflichttermin: …“. Danach zeigt die Seite wie das Termin-Fenster, was im
  Dienstplan eingetragen wurde – mit einem Fenster, wenn Tage ohne Fortbildung blieben (mit Grund) oder die
  Fortbildung auf einen Tag ohne Tagessoll fiel.
- **Mehrere Tage**: Die Uhrzeit gilt an jedem Tag der Schließzeit. **Samstag und Sonntag** innerhalb der Schließzeit
  bekommen keine Fortbildung (die Schließzeit bucht dort auch nichts); Feiertage wie bei jedem Pflichttermin nicht.
- **Ändern**: Neue Tage der Schließzeit verschieben den Pflichttermin mit (es gelten die Regeln für Pflichttermine:
  Einträge im Dienstplan werden ab heute angepasst, Tage vor heute bleiben als Nachweis). Uhrzeit, Pause, Titel, Art und
  Teilnehmende ändert man im Fenster „Schließzeit ändern“. Im Kalender lässt sich der Termin nur ansehen („Gehört zur
  Schließzeit ‚…‘ – bitte dort ändern“), **„Teilnahme bestätigen“ geht dort wie immer**. Die App lehnt Ändern und
  Löschen des Termins außerhalb der Schließzeit auch auf dem Server ab. Tage, an denen jemand die Fortbildung im
  Dienstplan **von Hand entfernt** hat, stehen im Fenster „Schließzeit ändern“ unter „Von Hand entfernt“ – mit
  **„wieder eintragen“** und Speichern kommt die Fortbildung zurück (wie im Termin-Fenster).
- **Entfernen**: Häkchen wegnehmen, „Eintragen als“ auf „Urlaub“ stellen oder die Schließzeit löschen – die App fragt
  vorher: „Der Pflichttermin ‚…‘ wird entfernt. Bestätigte Teilnahmen bleiben bei den Personen eingetragen.“ Dann wird
  der Termin gelöscht wie jeder Pflichttermin (Fortbildungen aus ihm ab heute aus dem Dienstplan, Tage vor heute
  bleiben – auch beim Umstellen auf „Urlaub“: dort steht an vergangenen Tagen dann Urlaub neben der Fortbildung, gezählt
  wird wie an jedem Urlaubstag das Tagessoll).
- **Kein Pflichttermin mehr**: Wird die **Art** des Pflichttermins gelöscht (Einstellungen) oder sind alle seine
  Teilnehmenden weg (z. B. die gewählte Gruppe gelöscht, der Termin steht dann auf „Nur Leitung und Träger“), gehört der
  Termin nicht mehr zur Schließzeit: Er ist ein normaler Termin, im Kalender änderbar, und wird mit der Schließzeit
  weder verschoben noch gelöscht. Bei der Schließzeit ist das Häkchen dann leer; neu angehakt legt es einen neuen
  Pflichttermin an.
- **Wer darf das?** Neben dem Recht für Schließzeiten braucht es das Recht, Pflichttermine einzutragen (Mitarbeiter
  „pflegen“), und das Recht, den Dienstplan zu bearbeiten – wie beim Termin selbst. Ohne diese Rechte ist das Häkchen
  nicht da; bei einer Schließzeit mit Pflichttermin steht er nur zum Lesen da, der **Name** lässt sich ändern, die
  **Tage**, die **Art** („Urlaub“/„Schließtag“) und das **Löschen** lehnt die App mit einem Hinweis ab (sonst würde der
  Termin ohne die Rechte verschoben oder entfernt). Das Recht, den Kalender zu bearbeiten, braucht es dafür nicht (die
  Auswahl der Gruppen und Personen kommt über die Schließzeiten).
- **Nicht kopiert**: Eine Schließzeit wird nirgends automatisch ins nächste Jahr übernommen; eine neu angelegte
  Schließzeit hat keinen Pflichttermin, bis man das Häkchen setzt.

### Info-Spalten: zwei Zeilen, der ganze Text auf Klick

Die Info-Texte im Dienstplan (Info 1 und Info 2, bis 200 Zeichen) zeigen im Plan **höchstens zwei Zeilen**; geht der
Text weiter, steht am Ende „…“, und beim Zeigen mit der Maus erscheint der ganze Text. So werden lange Texte die Zeilen
nicht hoch. **Beim Bearbeiten** öffnet ein Klick in das Feld (oder Tab dorthin) den ganzen Text, das Feld wächst beim
Tippen mit; nach dem Verlassen ist es wieder zwei Zeilen hoch. Gespeichert wird beim Verlassen des Feldes; **Enter**
speichert ebenfalls (ein Info-Text hat keine Zeilenumbrüche; während eine Eingabehilfe ein Wort zusammensetzt, gehört
Enter noch zu ihr), **Esc** stellt den gespeicherten Text wieder her. Was getippt wird, bleibt beim Tippen und
Speichern stehen; klappt das Speichern nicht (z. B. keine Verbindung), bleibt der getippte Text im Feld, rot umrandet
mit dem Hinweis **„Nicht gespeichert“** – ins Feld klicken und Enter versucht es noch einmal, Esc verwirft die Änderung.
**Ohne Bearbeiten** (Mitarbeitende, Kachel
„Dienstplan“ am Tablet) gilt dasselbe: zwei Zeilen, ein Klick oder Antippen zeigt den ganzen Text, ein zweiter Klick
macht ihn wieder kurz. **Ganz** stehen die Texte weiter im **Ausdruck** und im PDF und in **„Mein Dienstplan“** (dort
steht nur ein Tag pro Zeile, die Zeilen werden nicht zu hoch). Die Termine und automatischen Ereignisse unter dem Text
von Info 1 bleiben immer ganz sichtbar; nur der eigene Text wird gekürzt.

**„Info-Spalten ausblenden“** (Knopf oben rechts beim Dienstplan, auf schmaleren Bildschirmen nur das Symbol) blendet
beide Info-Spalten aus und gibt den Diensten den Platz; die Wahl merkt sich das Gerät (der Browser), bis sie wieder
zurückgestellt wird. Tage mit Info-Text, Termin oder automatischem Ereignis haben dann ein kleines **Sprechblasen-Symbol
am Datum** (beim Zeigen mit der Maus steht der Inhalt als Tooltip da, in der Reihenfolge der Spalten: Info 1, Termine,
automatische Ereignisse, Info 2). Ein Klick darauf (wie auf das Datum) öffnet die **Tagesübersicht** des Tages; sie
zeigt dann auch die Info-Texte und automatischen Ereignisse in derselben Reihenfolge, und die Termine öffnen sich dort
mit einem Klick (wer den Kalender bearbeiten darf). Im Ausdruck stehen die Info-Spalten immer.

**„Dienste als Kürzel“** (Knopf daneben, nur für alle, die den Dienstplan bearbeiten dürfen – alle anderen und das
Tablet ohne Planbearbeitung sehen immer die Zeiten; gilt auch für die Tagesliste am Handy): Statt
„7:00–15:00“ steht bei einem Dienst sein Kürzel (z. B. „F“) – nach denselben Regeln wie beim Häkchen im Ausdruck (siehe
„Ausdruck und PDF auf A4 quer“): nur solange Beginn und Ende die des Dienstes sind und seine Pause nicht entfernt wurde;
eine andere Pause steht darunter. Wird eine Zeit geändert (z. B. per Doppelklick), steht sofort wieder die Zeit da;
ebenso bei Diensten ohne oder mit doppeltem Kürzel und bei von Hand eingetragenen Zeiten. Solange der Knopf an ist,
steht unter der Tabelle bzw. der Tagesliste eine **Legende** („F = Frühdienst 7:00–15:00, Pause 12:00–12:30“) – auch
am Handy und Tablet, wo es kein Darüberfahren gibt, und auch wenn man die Seite selbst mit Strg+P druckt. Am Computer
zeigt das Kürzel beim Darüberfahren zusätzlich Zeiten und Pause, ein Bildschirmleser liest sie mit vor. Bearbeiten
(Klick, Doppelklick, Menüs) geht wie sonst. Das Gerät merkt sich die Wahl; mit dem Häkchen im Ausdruck ist sie nicht
verbunden.

### Automatische Ereignisse

Der Dienstplan (Spalte „Info 1“, unter dem eigenen Text und den Terminen; in „Mein Dienstplan“ auf dem Handy in der
Karte des Tages unter Info 1 und den Terminen, vor Info 2) und der Jahreskalender (Zeile „Termine“, nach den eigenen
Terminen) zeigen von selbst, was an einem Tag in der Einrichtung los ist:

| Ereignis | Text | Wann |
|---|---|---|
| Eingewöhnung | „Eingewöhnung (Bären)“ | am Eintrittstag eines Kindes (nicht der geplante Eintritt, keine Vormerkungen) |
| Elterngespräch | „Elterngespräch 14:00 (Bären)“ | am Tag eines Gesprächs, geplant oder schon geführt |
| Kindergeburtstag | „Kindergeburtstag (Bären)“ | am Geburtstag eines Kindes, das an dem Tag da ist |
| Geburtstag Mitarbeiter | „Geburtstag Anna“ | am Geburtstag (Tag und Monat) eines Mitarbeiters, der noch nicht ausgeschieden ist |

- **Keine Kindernamen**: bei Kindern stehen nur das Ereignis und die Gruppe, in der das Kind **an dem Tag** ist (ohne
  Gruppe ohne Klammer). Notizen der Elterngespräche erscheinen nie.
- **Zusammengefasst**: mehrere gleiche Ereignisse am Tag und in derselben Gruppe stehen in einer Zeile,
  z. B. „2× Kindergeburtstag (Bären)“; Elterngespräche je Uhrzeit („2× Elterngespräch 14:00 (Bären)“).
- **Reihenfolge**: im Dienstplan zuerst der eigene Text von Info 1, dann die Termine, im Jahreskalender zuerst die
  eigenen Termine; danach Eingewöhnung, Elterngespräche (nach Uhrzeit), Kindergeburtstage, Geburtstage der
  Mitarbeiter (nach Name). Info 2 steht für sich daneben und enthält nur ihren eigenen Text.
- **Überall sichtbar**, wo Dienstplan und Jahreskalender zu sehen sind: bei Leitung und Träger, am Tablet und bei
  den Mitarbeitern auf dem Handy („Mein Dienstplan“, „Mein Kalender“) – auch die **Geburtstage der Kollegen mit
  Namen** (so mit dem Träger entschieden am 20.10.2026). Im Kasten „Erinnerungen“ (Abschnitt 16) bleibt es wie bisher.
- **Ausdruck**: Der gedruckte Dienstplan und der gedruckte Jahreskalender zeigen die Ereignisse ebenso. Die
  Terminliste am Ende des Jahreskalenders enthält nur die eingetragenen Termine.
- **Nicht bearbeitbar**: Die Ereignisse stehen klein, grau und schräg mit einem kleinen Stern-Symbol da und lassen
  sich nicht anklicken oder ändern. Sie kommen aus den Kinderakten (Eintritt, Geburtstag, Gruppe, Elterngespräche) und
  den Mitarbeiter-Stammdaten (Geburtstag) – wer dort etwas ändert, sieht es sofort im Plan.
- **Nicht Teil der Freigabe**: Die Ereignisse werden jedes Mal neu berechnet, auch für einen schon freigegebenen
  Monat. Sie zählen nicht als Änderung, lösen keine Benachrichtigung aus und machen kein erneutes Freigeben nötig.

## 18. Zeiterfassung: Übersicht, zu spät und früher gegangen

In der **Zeiterfassung** (und auf dem gedruckten Stundenzettel) markiert die App, wer später gekommen oder früher
gegangen ist, als es im Dienstplan steht:

- **Zu spät (rot)**: Das erste Einstempeln des Tages liegt mehr als die Kulanz nach dem Beginn des ersten geplanten
  Dienstes. Die Ankunftszeit steht dann rot da, darunter klein z. B. „10 Min. zu spät“.
- **Früher gegangen (blau)**: Das letzte Ausstempeln liegt mehr als die Kulanz vor dem Ende des letzten geplanten
  Dienstes, z. B. „30 Min. früher gegangen“.
- **Geteilte Dienste, mehrere Zeiträume**: verglichen werden nur das erste Kommen mit dem ersten Dienstbeginn und das
  letzte Gehen mit dem letzten Dienstende. Als Dienst zählen Schichten, Sonderdienste und Zeiten wie VZ oder Büro,
  auch Aushilfen in einer anderen Einrichtung – wie bei den übrigen Hinweisen der Zeiterfassung.
- **Keine Markierung** an Tagen ohne geplanten Dienst, bei Urlaub, Krank, Fortbildung, Schule, Feiertag oder
  Schließtag, solange jemand noch eingestempelt ist, und für „früher gegangen“ an Tagen mit „Im Dienst erkrankt“.
- **Heute**: „zu spät“ erscheint gleich nach dem Einstempeln, „früher gegangen“ erst nach dem geplanten Dienstende
  (vorher könnte die Person nur in der Pause sein).
- **Frühere Schließung**: Hat die Einrichtung an dem Tag früher geschlossen, endet der Dienst für „früher gegangen“
  spätestens mit der Schließzeit (bei einer Aushilfe zählt die Schließung der Einrichtung, in der der letzte Dienst
  des Tages liegt). Wer zur Schließzeit geht (abzüglich Kulanz), wird nicht markiert.
- **Korrekturen zählen**: Ändert die Leitung eine Stempelzeit, gilt sofort die geänderte Zeit.
- **Monatssumme** unter der Tabelle: „2× zu spät, zusammen 25 Min.“ und „1× früher gegangen, zusammen 30 Min.“.

**Einstellungen → Zeiterfassung → Zeiterfassung** (Leitung und Träger, je Einrichtung):

- **Kulanz bei zu spät / früher gehen (Minuten)**: ganze Minuten von 0 bis 60, voreingestellt 5. Markiert wird erst,
  was **mehr** als die Kulanz ist (bei 5 Minuten also ab 6 Minuten).
- **Früher gehen markieren**: an (voreingestellt) oder aus. Aus = nur „zu spät“ wird markiert.

Die Einstellungen gelten sofort für alle angezeigten Monate, auch für frühere. **Nur Leitung und Träger** sehen die
Markierungen. Mitarbeiter sehen sie in der App nirgends, auch nicht unter „Meine Zeit“ – nur auf einem Stundenzettel,
den die Leitung ausdruckt und ihnen gibt, stehen sie mit drauf.

### Übersicht oben in der Zeiterfassung

Über „Offene Zeiträume“ steht für die gewählte Person und den gewählten Monat ein Kasten **„Übersicht“** (am Handy
brechen die Kacheln um):

- **Stundenkonto aktuell**: derselbe Stand wie „Stundenkonto heute“ in der Mitarbeiterliste – mit Zeiterfassung bis
  gestern, sonst nach Plan bis heute; Buchungen wie Auszahlungen zählen mit. Er hängt nicht vom gewählten Monat ab.
  Darunter steht **„mit heute: ‹±h:mm› h“** = dieser Stand plus Ist minus Soll von heute (die heutigen Stempelzeiten und
  Homeoffice wie ein fertiger Tag gezählt, Pause nach der Pausenregel der Person; Urlaub, Krank usw. zählen wie immer das
  Soll). Die Zeile erscheint nur mit aktiver Zeiterfassung, wenn die Person heute beschäftigt ist, heute schon im
  Stundenkonto zählt (ab „Stundenkonto ab“), heute schon etwas erfasst ist und **kein Zeitraum mehr offen** ist (auch
  kein Homeoffice, Arzt oder voll angerechnete Fortbildung mehr bevorsteht) – egal welcher Monat gewählt ist. Das
  Stundenkonto selbst zählt heute erst ab morgen.
- **Dieser Monat** (bei einem anderen Monat dessen Name): Ist minus Soll vom 1. bis zum selben Tag wie das
  Stundenkonto (laufender Monat) bzw. bis Monatsende (vergangener Monat), z. B. „+1:19 h aufgebaut“ oder „−2:10 h
  abgebaut“. Es zählen die Tage ab „Stundenkonto ab“, ohne Buchungen; ein Monat in der Zukunft oder vor „Stundenkonto
  ab“ zeigt „noch keine Zeiten“. Für einen ganzen Monat ist das genau die „Differenz“ auf dem gedruckten
  Stundenzettel. Zeigt die Spalte „Differenz“ Werte, steht darunter ihre Summe (genau die Werte der Spalte bis
  gestern; der Wert von heute zählt dort nicht mit, wie bei der Kachel): Die
  Spalte vergleicht nur die Stempelzeiten mit dem Plan des Tages, der Rest kommt daher, dass der Plan selbst vom Soll
  abweicht (z. B. ein 9-Stunden-Dienst bei 7:48 Soll). Der Hinweistext unter den Kacheln passt sich dem Monat an.
- **Die Zeile von heute** in der Tabelle: In der Spalte **„Ist“** steht die heute schon erfasste Zeit, genauso gezählt
  wie an den anderen Tagen (Stempelzeiten und Homeoffice, nichts abgezogen). Ist die Person noch eingestempelt, zählt
  der offene Zeitraum bis jetzt, dabei steht klein „läuft noch“. Ebenso zählen Homeoffice, Arzt und eine voll
  angerechnete Fortbildung heute nur bis jetzt (Homeoffice 14–18 Uhr ist um 15 Uhr 1:00 h, „läuft noch“). Solange
  etwas läuft, bleibt „Differenz“ leer und „mit heute“ fehlt; erst nach dem Ausstempeln bzw. nach dem Ende des
  Homeoffice (Arzt, Fortbildung) steht dort die Abweichung vom Plan. Am Handy steht in der Karte statt „heute und
  später – zählt nach Plan“ dann „heute – kommt erst morgen ins Stundenkonto“. Summen, Stundenkonto, „Dieser Monat“
  und der gedruckte Stundenzettel zählen heute weiter nicht mit (bis gestern). Tage in der Zukunft und vor
  „Zeiterfassung ab“ bleiben wie bisher.
- **Urlaub** für das Jahr des Monats, wie im Urlaubskonto: **Urlaub gesamt** („30 Tage + 2 Übertrag“, dazu Zusatztage;
  bei „Urlaub nur an Schließtagen“ mit der Aufteilung Schließzeit/außerhalb), **Im ‹Monat› genommen** (klein
  „+ 2 verplant“ für spätere Tage des Monats) und **Noch verfügbar** (= „frei verfügbar“).
- Plus ist grün, Minus rot. Die Seite öffnet nur, wer „Alle Stempelzeiten ansehen …“ darf; die Urlaubszahlen sieht
  davon nur, wer auch die Urlaubsübersicht sehen darf – sonst nur bei sich selbst. Der Server schickt sie anderen gar
  nicht erst mit.

### Flexible Arbeitszeit (Leitung, Büro, Homeoffice)

Bei jeder Person steht im Reiter **„Zeiten & Urlaub“** unter „Stempeln und Pausen“ der Schalter **„Flexible
Arbeitszeit“** (voreingestellt aus). Ändern darf ihn, wer die Stempel-Einstellungen ändern darf (Mitarbeitende
bearbeiten); den eigenen Schalter ändert nur der Träger. Jede Änderung steht im Zugriffsprotokoll („Flexible
Arbeitszeit an/aus“). Der Schalter gilt für **alle Tage ab „Zeiterfassung ab“, auch rückwirkend**: Einschalten ändert
sofort das Stundenkonto früherer Monate (freie Tage mit Stempeln zählen dazu) und nimmt dort „zu spät“/„früher
gegangen“ weg, auch auf schon gedruckten Monaten; Ausschalten nimmt das wieder zurück. Nur wenn er an ist, gilt für die
Person:

- **Freie Tage zählen zusätzlich:** Stempelt sie an einem freien Tag – Urlaub, Überstundenfrei, Schließtag, Feiertag,
  Wochenende oder ein Tag ohne Dienst –, bleibt das Tagessoll angerechnet und die gestempelte Zeit kommt dazu. In der
  Zeiterfassung und auf dem gedruckten Stundenzettel steht am Tag „zusätzlich gearbeitet: 3:15“. Nicht bei Krank, Kind
  krank, Mutterschutz, Beschäftigungsverbot, Sonderurlaub, Langzeitkrank, Kur/Reha und Elternzeit: Dort bleibt es beim
  Tagessoll. Es zählen nur Tage ab „Zeiterfassung ab“ bis gestern (heute erst ab morgen, wie immer). Wochenende,
  Feiertage ohne Eintrag und Tage ohne Dienst zählten schon bisher für alle mit.
- **Der Dienstplan bleibt, wie er ist**: Es wird nichts eingetragen und nichts muss neu freigegeben werden.
- **Keine Markierung „zu spät“ / „früher gegangen“** – weder in der Zeiterfassung noch auf dem Stundenzettel, und die
  Monatssumme zählt diese Tage nicht.
- **Keine Hinweise „gestempelt ohne Dienst“**, und an freien Tagen (Urlaub, ÜF, Schließtag, Feiertag) kein
  „gestempelt trotz Abwesenheit“ (im Plan und in der Zeiterfassung). An **Krank, Kind krank, Mutterschutz,
  Beschäftigungsverbot und Sonderurlaub** bleibt „gestempelt trotz Abwesenheit“ wie bei allen: Dort zählt die
  Stempelzeit nicht, der Hinweis zeigt sie. An Tagen einer **längeren Abwesenheit** (Langzeitkrank, Kur/Reha,
  Sonstiges) und einer **vollen Elternzeit** – sie stehen nicht als Eintrag im Plan – bleibt „gestempelt ohne Dienst“
  wie bei allen (Elternzeit mit Teilzeit gilt als Arbeit). Ein noch offener Zeitraum wird weiter genannt. „Keine Stempelzeit“ gibt es an Homeoffice-Tagen ohnehin nicht.
- **Pausen und Arbeitszeitgesetz** werden mit derselben Zeit geprüft, die das Stundenkonto zählt: Ein gestempelter
  freier Tag bekommt „gesetzliche Pause nicht eingehalten“ und „mehr als 10 Stunden“ wie ein Arbeitstag; an einem
  gestempelten Homeoffice-Tag zählen nur die Stempelzeiten (das geplante Homeoffice nicht zusätzlich).
- **Homeoffice-Tag:** Hat sie an dem Tag gestempelt (ein abgeschlossener Zeitraum), zählen die Stempelzeiten statt des
  Plans; ohne Stempel – auch wenn nur ein Zeitraum noch offen ist – zählt der Plan wie bisher. Wer am selben Tag
  Homeoffice und Kita hat, stempelt auch das Homeoffice (mit „nur Kita-Tablet“ geht das nicht – dann bleibt der
  Schalter für diese Person besser aus). Ein ganzer **Bürotag** ohne Uhrzeit zählt weiter das Tagessoll.
- Stundenkonto, Zeiterfassung, „Meine Zeit“ und der Stundenzettel rechnen dabei alle gleich (eine gemeinsame
  Berechnung). Werden alte Stempelzeiten nach der Löschfrist gelöscht, bleibt genau diese Gutschrift je Tag stehen;
  so gelöschte alte Tage bleiben, wie sie waren, auch wenn der Schalter danach geändert wird.

### An einem Urlaubstag gestempelt: zurückgeben oder zur Kenntnis nehmen

Für **alle** Mitarbeitenden (mit oder ohne flexible Arbeitszeit): Hat jemand an einem Urlaubstag gestempelt (ein
abgeschlossener Zeitraum an einem Tag ab „Zeiterfassung ab“ bis gestern mit „Urlaub“ im Plan, der als Urlaubstag
zählt), steht in der Zeiterfassung am
Tag **„An einem Urlaubstag gestempelt (3:15)“**. Leitung und Träger finden jeden solchen Tag einzeln unter **„Offen für
dich“** („An einem Urlaubstag gestempelt: Anna, 08.12.2026 (3:15)“, der Link öffnet den Tag in der Zeiterfassung), bis
er erledigt ist:

- **„Urlaubstag zurückgeben“** (wer Mitarbeitende bearbeiten darf): Der Tag zählt nicht mehr als Urlaub. Das
  Urlaubskonto bekommt ihn zurück (+1, an einem halben Urlaubstag wie 24./31.12. +0,5) – überall, wo Urlaub gezählt wird
  (Urlaubskonto, „Mein Urlaub“, Urlaubsplanung, Jahresliste, Schließzeiten, Verfall). Im Stundenkonto zählt nur die
  gestempelte Zeit statt des Tagessolls. Der Eintrag im Dienstplan bleibt, er zeigt klein **„Urlaub (zurückgegeben)“**
  (Dienstplan, Ausdrucke, Mein Dienstplan); nichts muss neu freigegeben werden. In einem freigegebenen Monat steht die
  Änderung zusätzlich im Änderungsprotokoll (Datenauskunft). Mit **„Rückgabe zurücknehmen“** zählt der Tag wieder als
  Urlaub.
- **„Zur Kenntnis genommen“** (wer die Zeiterfassung sieht): Der Tag verschwindet aus „Offen für dich“; der Hinweis in
  der Zeiterfassung bleibt mit Name und Zeitpunkt. Zurückgeben geht danach weiterhin.
- **„Zählt nicht als Überstunden: „Flexible Arbeitszeit“ ist bei dieser Person aus.“** steht unter dem Hinweis, solange der
  Tag nicht zurückgegeben ist und die Zeit mit dem Schalter zusätzlich zählen würde. Wer den Schalter ändern darf, hat
  daneben den Link „Zum Schalter (Zeiten & Urlaub)“.
- Den eigenen Tag kann nur der Träger erledigen. Zurückgeben, Zurücknehmen und Zur-Kenntnis-Nehmen stehen im
  Zugriffsprotokoll, mit Tag, wem und wann.
- Geht nur an einem Tag mit abgeschlossenen Stempelzeiten und Urlaub im Plan; sonst sagt die App „An diesem Tag ist
  kein Urlaub mit gestempelter Zeit“. Und nur für Tage ab „Zeiterfassung ab“ bis gestern (heute erst ab morgen); sonst
  „… geht nur für Tage ab „Zeiterfassung ab“ bis gestern“.
- **Stempelzeit später gelöscht:** Werden alle abgeschlossenen Stempelzeiten des Tages gelöscht (oder ist nur noch ein
  Zeitraum offen), zählt die Rückgabe nicht mehr – genau wie bei entferntem Urlaub: Der Urlaubstag ist wieder
  verbraucht, das Stundenkonto zählt wieder das Tagessoll, im Plan fehlt „(zurückgegeben)“. Die Zeiterfassung zeigt den
  Tag weiter mit „Urlaubstag zurückgegeben – zählt nicht: keine Stempelzeit mehr“ und dem Knopf „Rückgabe
  zurücknehmen“. Wird wieder gestempelt, zählt die Rückgabe wieder. Dasselbe gilt, wenn „Zeiterfassung ab“ später hinter
  den Tag verschoben oder die Zeiterfassung ausgeschaltet wird; dann steht dort „zählt nicht: der Tag liegt nicht mehr
  in der Zeiterfassung“. Nach der Löschfrist gelöschte alte Stempelzeiten zählen weiter (die Tagesgutschrift bleibt,
  wenn sie mehr als 0 Minuten hat), die Rückgabe also auch.
- **Kein Urlaubsarbeitstag mehr:** Wird der Tag nach der Rückgabe zu einem Tag ohne Arbeitspflicht (z. B. rückwirkend
  geänderter Vertrag, „Längere Abwesenheit: Sonstiges“), zählt die Stempelzeit weiter; der Hinweis bleibt mit „Rückgabe
  zurücknehmen“ stehen.
- **Mitarbeitende** sehen den Hinweis selbst nicht; nach der Rückgabe steht in „Mein Dienstplan“ klein „Urlaub
  (zurückgegeben)“, und „Mein Urlaub“ zählt den Tag wieder als frei (Anleitung für Mitarbeitende, „Urlaub beantragen“).
- **Urlaub später entfernt:** Wird der Urlaub des Tages im Plan geändert oder gelöscht, wird die Rückgabe überall
  ignoriert (sie gilt nur für einen Urlaubseintrag). Sie bleibt gespeichert: Kommt der Urlaub wieder, gilt sie wieder.
- In der Datenauskunft steht das unter „Urlaubstage mit Stempelzeiten“; gelöscht wird es mit den Zeit- und Urlaubsdaten
  der Person.

### Stempeln ohne Netz am Tablet

Fällt das Internet oder der Server aus, kann am **Kita-Tablet** (Konto „Tablet“) trotzdem gestempelt werden:

- **Voraussetzung:** Die Seite *Stempeln* wurde auf dem Tablet **einmal mit Netz** geöffnet (nach jedem Update der App
  einmal neu). Dann merkt sich das Tablet die Seite und die Namensliste. Ohne Netz öffnet sich die Seite trotzdem,
  auch nach einem Neustart des Browsers. Andere Seiten der App gehen ohne Netz nicht; die Kinder und das Stempeln mit
  dem eigenen Handy gibt es nur mit Netz.
- **Gelber Balken:** „Offline – Stempel werden gespeichert und später übertragen“, solange der Server nicht erreichbar
  ist, und „3 Stempel noch nicht übertragen“, solange noch Stempel auf dem Tablet warten.
- **So wird gestempelt:** Name antippen, PIN eingeben, **Einstempeln** oder **Ausstempeln** (ohne Netz weiß das Tablet
  nicht, wer eingestempelt ist, darum stehen beide Knöpfe da). Das Tablet zeigt „Gespeichert (offline) – Anna Kommt
  07:58“. Gespeichert wird die **Uhrzeit des Tablets**. Die PIN wird dabei noch nicht geprüft.
- **Was das Tablet speichert:** nur Namen und Nummern der Mitarbeiter für die Liste und die wartenden Stempel. Die PIN
  liegt **verschlüsselt** auf dem Tablet und wird gelöscht, sobald der Server den Stempel beantwortet hat. Das schützt
  davor, dass jemand die PINs einfach ablesen kann; wer das entsperrte Tablet selbst bedient oder untersucht, kommt
  aber grundsätzlich an die wartenden Stempel heran – das Tablet also wie bisher nicht unbeaufsichtigt entsperrt
  liegen lassen. Kinderdaten speichert das Tablet nicht. Meldet sich das Tablet-Konto ab, vergisst das Tablet die
  Namensliste.
- **Übertragen:** Sobald der Server wieder erreichbar ist, schickt das Tablet die Stempel von selbst in der Reihenfolge,
  in der gestempelt wurde (beim Öffnen der Seite, wenn das Netz zurück ist, und sonst etwa jede Minute einen neuen
  Versuch). Ein Stempel, der doppelt ankommt, wird nur einmal gezählt. Antwortet der Server zwar, lehnt das Übertragen
  aber ab (z. B. ein Fehler auf dem Server), steht rot „2 Stempel konnten nicht übertragen werden – bitte Leitung
  informieren“; das Tablet versucht es weiter, neue Stempel gehen dann normal mit Netz.
- **Was der Server prüft (in dieser Reihenfolge):** dass der Stempel höchstens 5 Minuten in der Zukunft und höchstens
  7 Tage zurück liegt, dass die Person zur Einrichtung gehört (oder an dem Tag hier als Aushilfe eingeplant ist), an
  dem Tag beschäftigt ist und Zeiterfassung hat, dann die PIN **wie beim Stempeln mit Netz** – und zuletzt, dass der
  Stempel zu den Zeiten des Tages passt (ein „Kommt“ nur, wenn die Person nicht schon eingestempelt ist und nichts
  Späteres erfasst ist; ein „Geht“ nur zu einem offenen „Kommt“). Passt alles, steht der Stempel in der Zeiterfassung
  mit dem Zeichen **„offline erfasst“** (das sieht auch die Person selbst unter „Meine Zeit“ bzw. im eigenen
  Dienstplan). Eine Zeit, die ein paar Minuten nach der Uhr des Servers liegt, wird als „jetzt“ eingetragen.
- **Uhr des Tablets:** Weicht die Uhr des Tablets beim Übertragen um mehr als 5 Minuten von der Uhr des Servers ab,
  steht bei diesen Stempeln zusätzlich **„Uhrzeit des Tablets wich ab (12 Min.)“** – nur für Leitung und Träger. Die
  Zeit wird nicht von selbst verschoben; bitte prüfen und bei Bedarf korrigieren und die Uhr des Tablets stellen. Geht
  die Uhr des Tablets vor, werden die letzten Stempel deswegen nicht als „in der Zukunft“ abgelehnt (bis 60 Minuten).
- **Was nicht übernommen wird – „Offline-Stempel – bitte prüfen“:** Stempel mit falscher PIN („Offline-Stempel mit
  falscher PIN – bitte prüfen: Anna, 19.11.2026 07:58“), bei gesperrter PIN, ohne hinterlegte PIN, mit Uhrzeit in der
  Zukunft, älter als 7 Tage oder die nicht zu den erfassten Zeiten passen („Offline-Stempel „Geht“ ohne „Kommt“ …“)
  werden **nicht** als Zeit eingetragen. Sie stehen für Leitung und Träger in der **Zeiterfassung** oben in der Liste
  „Offline-Stempel – bitte prüfen“ und in den **Erinnerungen**. Ein Tipp auf den Eintrag öffnet Person und Tag; die
  Zeit dann bei Bedarf selbst eintragen und **„Geprüft“** antippen – dann verschwindet der Hinweis. Je Person stehen
  höchstens 20 Hinweise in der Liste.
- **Falsche PINs zählen zur Sperre:** Eine falsche PIN aus der Offline-Liste zählt wie eine falsche Eingabe am Tablet
  (nach 5 falschen Eingaben ist die PIN 15 Minuten gesperrt usw., siehe *Stempel-PIN*); dieselbe falsche PIN einer
  Person zählt pro Übertragung nur einmal. Ist die PIN gesperrt, wird sie bei Offline-Stempeln gar nicht geprüft
  („Offline-Stempel bei gesperrter PIN“). „Geprüft“ hebt keine Sperre auf – das geht nur mit „PIN freischalten“. Das
  Tablet erfährt beim Übertragen nur „erledigt“ oder „abgelehnt“, nicht den Grund. Das erschwert das Ausprobieren von
  PINs über das Tablet.
- **Doppelt gestempelt:** Ging ein Stempel mit Netz durch, aber die Antwort kam nicht mehr an, speichert das Tablet ihn
  offline noch einmal. Liegt beim Übertragen schon ein Kommen bzw. Gehen derselben Person zur selben Minute (±1 Minute)
  vor, wird er ohne Hinweis als erledigt gezählt; sonst kann er als „passt nicht zu den erfassten Zeiten“ in der Liste
  landen.
- **Nicht übernommen und ohne Hinweis** werden Stempel für Personen, die das Tablet an dem Tag nicht kennt (z. B. eine
  Aushilfe an einem Tag ohne Einsatz hier), die an dem Tag nicht mehr beschäftigt sind, oder an Tagen ohne
  Zeiterfassung.
- **Wenn sich ein anderes Konto am Tablet anmeldet** (z. B. die Leitung), vergisst das Tablet die gemerkte Seite; die
  wartenden Stempel bleiben und werden übertragen, sobald das Tablet-Konto wieder angemeldet ist.
- **Ohne Speicher:** Kann der Browser des Tablets nichts speichern (z. B. privates Fenster), steht ohne Netz „Offline –
  Stempeln ist auf diesem Gerät gerade nicht möglich“.
- **Technisch:** Das Tablet braucht dafür eine sichere Verbindung (https) und einen aktuellen Browser. Die gemerkte
  Seite gehört zur jeweiligen App-Version; nach einem Update wird die alte gelöscht und die neue beim nächsten Öffnen
  mit Netz gemerkt. Das Übertragen ist begrenzt (höchstens 50 Stempel und 10 PIN-Prüfungen je Übertragung, höchstens
  10 Übertragungen pro Minute); der Rest folgt von selbst mit der nächsten.
- **Hinweis zum Update (Datenbank):** Die Änderung bringt die Datenbank-Änderung 0090 (Offline-Stempel) mit. Eine
  Datenbank, die schon mit einem Entwicklungsstand mit der Änderung 0091, aber ohne 0090 gelaufen ist, würde 0090
  überspringen; der Betrieb (vor diesem Update auf Stand 0082) ist davon nicht betroffen. Nach dem Update sollte die
  Zeiterfassung wie gewohnt öffnen – wenn nicht, bitte melden.

## 19. Dokumente: Vorlagen (Bögen und PDF-Formulare)

Im Menü gibt es **Dokumente** (Leitung und Träger in der oberen Zeile, Mitarbeiter unter **Meins**). Die Seite hat zwei
Reiter: **Vorlagen** – „Bögen zum Ausfüllen im Programm und PDF-Formulare“ – und **Wissen** (siehe Abschnitt 30);
**Unterschriften** ist ein Reiter von **Mitarbeitende** (siehe Abschnitt 15). Die kurze Zeile steht auf Computer und
Tablet im Reiter selbst, auf dem Handy unter den Reitern. Jeder sieht nur die Reiter, die er nutzen darf.
**Mitarbeiter und Gruppenleitung** (wer keine Bögen pflegt) landen beim Öffnen von **Dokumente** gleich im Reiter
**Wissen**, Leitung, Träger und das Tablet im Reiter **Vorlagen**. Alte
Lesezeichen und Links (auf die früheren Reiter **Bögen** und **Zum Ausdrucken**, die frühere Seite „Vorlagen“ oder den
früheren Reiter „Unterschriften“) führen automatisch zum passenden Reiter.

**Vorlagen** fasst seit dem Update „Ein Reiter Vorlagen“ die früheren Reiter **Bögen** und **Zum Ausdrucken** zusammen.
Beide Arten liegen nebeneinander in **denselben Kategorien und Unterkategorien** der Einrichtung:

- **Bogen – im Programm ausfüllen**: Vorlagen für Bögen, die in der App ausgefüllt werden (Mitarbeitergespräche,
  Beobachtungsbögen, Teamsitzungen, Unfallberichte, Infogespräche, Hospitationen; siehe Abschnitt 27). Jede trägt
  außerdem ihr **„Wofür“** (z. B. „für Kinder“). Knöpfe wie bisher: **Bearbeiten**, **Leer drucken**, **Kopieren**,
  **Verschieben**, **Stilllegen**, **Löschen**; stillgelegte stehen eingeklappt unter dem Reiter.
- **PDF – ausdrucken oder ausfüllen**: leere PDF-Formulare, die man immer wieder ausdruckt oder in der App ausfüllt –
  z. B. Elternbriefe, Einverständniserklärungen, ein Formular für Medikamente oder einen Urlaubsantrag. Knöpfe wie
  bisher: **Öffnen**, **Ausfüllen**, **Zum Unterschreiben senden**, **Bearbeiten**, **Löschen**.

Jeder sieht und ändert von jeder Art nur, was er mit seinen Rechten schon bisher durfte: die Bögen, wer „Bogen-Vorlagen
und die Kategorien unter ‚Vorlagen‘ verwalten“ darf (Leitung und Träger), die PDF-Formulare, wer „PDF-Vorlagen ansehen“
darf (alle Konten und das Tablet; ändern mit „PDF-Vorlagen der Einrichtung und die Kategorien unter ‚Vorlagen‘
verwalten“). Mitarbeiter und das Tablet sehen deshalb unter **Vorlagen** nur die PDF-Formulare. Auf der Seite **Rechte
und Rollen** heißen die Rechte jetzt so (vorher „Vorlagen (Bögen) verwalten“, „Druckvorlagen ansehen“ und
„Druckvorlagen der Einrichtung verwalten“; der Bereich „Zum Ausdrucken“ heißt „Vorlagen (PDF-Formulare)“).

**Kategorien verwalten** darf, wer **eine der beiden Arten** verwalten darf: anlegen, umbenennen, die Reihenfolge ändern
und eine leere Kategorie löschen. Damit niemand über Vorlagen bestimmt, die er nicht ändern darf, gilt: **„Wer sieht
sie?“ ändern** und eine Kategorie **verschieben** kann nur, wer jede Art verwalten darf, die darin liegt (auch in ihren
Unterkategorien; bei den PDFs auch die des Trägers, die dort nach dem Namen stehen). Sonst sind Auswahl und Pfeile
gesperrt, mit dem Hinweis „Hier liegen auch Vorlagen, die du nicht verwalten darfst …“, und die App lehnt es ab.
Umbenennen geht trotzdem. Bei den Standardrechten (Leitung und Träger haben beide Rechte) ändert sich nichts; betroffen
sind nur Konten mit genau einem der beiden Rechte, z. B. eine Mitarbeiterin mit „Bögen: verwalten“ – sie legt wie bisher
Kategorien und Unterkategorien an.

- **Neue Vorlage** fragt zuerst **Bogen** oder **PDF hochladen** (wer nur eine Art anlegen darf, kommt gleich dorthin)
  und öffnet dann das bisherige Fenster der Art. Bei einem Bogen ist in einer Beispielkategorie wie „Unfälle“ das
  **Wofür** schon passend vorgewählt; Kategorie und Unterkategorie sind die des offenen Reiters.
- **Suchen** und **Reihenfolge** gelten für beide Arten zusammen: Die Suche findet Bögen (Name, Kategorie) und PDFs
  (Titel, Kategorie, Unterkategorie) in allen Kategorien, auch stillgelegte Bögen. Nach **Reihenfolge ändern** schieben
  die Pfeile **Nach oben / Nach unten** Bögen und PDFs in **einer** Reihenfolge je Liste (die Vorlagen direkt in einer
  Kategorie oder die einer Unterkategorie). Wer nur eine Art bearbeiten darf, sieht die Pfeile nur bei dieser Art; die
  anderen Vorlagen behalten beim Schieben ihren Platz (ebenso stillgelegte Bögen). Neue, kopierte und verschobene
  Vorlagen beider Arten kommen ans Ende ihrer Liste.
- **„Wer sieht sie?“** einer Kategorie (und Unterkategorie) gilt für **beide Arten** (die Kästchen Leitung,
  Gruppenleitung, Mitarbeitende, Tablet, siehe Abschnitt 28 „Wer sieht das?“): Einen Bogen in einer Kategorie nur mit
  „Leitung“ bieten auch die Auswahllisten (Kinderakte, Mitarbeitergespräch, Teamsitzung, Unfall, Infogespräch,
  Hospitation) nur Leitung und Träger an. Am Tablet zählt dafür bei Bögen in der Kinderakte (Beobachtungen, Unfälle) die
  Person, die es entsperrt hat; bei Teamsitzungen zählt das Tablet selbst, es sieht also nur Bögen aus Kategorien mit
  „Tablet“. Die Einstellung „Wer sieht sie?“ an einem einzelnen PDF gilt zusätzlich (sehen kann es nur, wer in beiden
  angehakt ist). Nimmt der Träger bei einer Kategorie mit Vorlagen „Leitung“ weg, nennt die Rückfrage Bögen und PDFs
  zusammen.
- **Rückfrage, bevor Bögen verschwinden:** Würden Bögen danach für Leute unsichtbar, die sie bisher ausfüllen konnten,
  fragt die App vorher und nennt die Bögen und wer sie verliert, z. B. „‚Unfälle‘: Mitarbeitende, Gruppenleitungen und das
  Tablet sehen den Bogen ‚Unfallbericht Kind‘ dann nicht mehr – auch nicht beim Anlegen (Kinderakte, Unfälle,
  Teamsitzungen …). Trotzdem speichern?“. Das gilt, wenn bei einer Kategorie oder Unterkategorie mit Bögen ein Kästchen
  wegfällt, und wenn ein Bogen neu in eine Kategorie gelegt oder dorthin verschoben wird, die weniger Kästchen hat. Im
  Fenster des Bogens steht bei solchen Kategorien dazu, wer sie sieht, z. B. „(Leitung · Gruppenleitung)“ oder „(nur
  Träger)“. Ohne Bestätigung speichert die App nicht – auch nicht über einen anderen Weg.
- **Kategorien verwalten** zeigt bei jeder Kategorie, wie viele Bögen und PDF-Vorlagen darin liegen. Löschen geht nur,
  solange weder ein Bogen (auch kein stillgelegter) noch eine PDF-Vorlage darin liegt.
- **Gilt für** (Einrichtungen und Gruppen) und das **Anlegen einer Kategorie in anderen Einrichtungen** gibt es wie
  bisher nur für PDF-Formulare. Bögen gehören weiter genau ihrer Einrichtung und gelten für alle Gruppen; daran hat sich
  nichts geändert.
- **In der Kinderakte, der Personalakte und den anderen Auswahllisten** funktioniert das Ausfüllen wie bisher; die Bögen
  stehen dort nach den gemeinsamen Kategorien gruppiert („Kategorie › Unterkategorie“).
- **Beim Update** (Migration 0133) wurden die Kategorien der Bögen in die der Einrichtung übernommen, je Einrichtung:
  - Gibt es auf derselben Ebene schon eine Kategorie mit **demselben Namen** (Leerzeichen am Rand, Groß-/
    Kleinschreibung – auch bei Umlauten – und ß/ss zählen nicht, wie überall in der App), wird daraus **eine**
    Kategorie; die Unterkategorien darunter ebenso.
  - **Ausnahme, damit niemand Vorlagen verliert oder mehr sieht als vorher:** Bögen hatten bisher kein „Wer sieht
    sie?“ – wer sie ausfüllen durfte, bekam sie angeboten. Ist die gleichnamige Kategorie der PDFs auf „Nur Leitung und
    Träger“ oder „Nur Träger“ gestellt, würden die Bögen darin für Mitarbeitende verschwinden; die PDFs für alle zu
    öffnen, wäre umgekehrt mehr als bisher. Deshalb bleiben die Bögen dann in einer **eigenen Kategorie „‹Name›
    (Bögen)“** für **Alle**. Wäre dieser Name schon vergeben (oder würden zwei lange Namen gleich gekürzt), heißt sie
    „‹Name› (Bögen ‹Nummer›)“, zuletzt „Bögen ‹Nummer›“. Ist selbst das vergeben, entsteht die Kategorie nicht, und ihre
    Bögen stehen unter **Ohne Kategorie** – das Update bricht nie ab. Das gilt genauso für eine Unterkategorie.
  - Alle anderen Kategorien der Bögen kommen **für Alle** dazu, und zwar **nach** den bisherigen Kategorien von „Zum
    Ausdrucken“ in der Reihenfolge, die sie bei den Bögen hatten (Unterkategorien nach den bisherigen Unterkategorien).
  - Keine Vorlage ging verloren: jeder Bogen liegt danach in der Kategorie, die aus seiner geworden ist; Bögen ohne
    Kategorie stehen im Reiter **Ohne Kategorie**.
  - **PDFs des Trägers für alle (oder mehrere) Einrichtungen** stehen nach dem Namen ihrer Kategorie. Bekam eine
    Einrichtung durch das Update eine Kategorie dieses Namens (z. B. „Team“ oder „Unfälle“ aus den Bögen), steht ein
    solches PDF jetzt dort statt unter **„Vom Träger“**. Sichtbarer wird es dadurch nicht: es gilt weiter sein eigenes
    „Wer sieht sie?“.
  - Reihenfolge in einer zusammengelegten Liste: zuerst die PDFs wie bisher, dann die Bögen in ihrer bisherigen
    Reihenfolge – bis jemand die Reihenfolge ändert oder eine neue Vorlage dazukommt.
  - Die **Beispielkategorien** der Bögen (Kinder, Fachkräfte, Team, Unfälle, Infogespräche, Hospitationen) sind damit
    normale Kategorien. Neue Einrichtungen bekommen sie nach ihren Kategorien „Eingewöhnungsmappe“ … „Personal“. Gibt es
    eine gleichnamige Kategorie, die nicht alle sehen, entsteht „‹Name› (Bögen)“; eine gelöschte Beispielkategorie kommt
    nicht wieder. Spätere Startvorlagen landen in der Beispielkategorie ihrer Art, die **alle sehen** (sonst unter
    „Ohne Kategorie“).

Für die PDF-Formulare gilt im Einzelnen:

- **Kategorien**: Jede Kategorie ist ein eigener Unterreiter, in der Reihenfolge der Kategorien. Das Gerät merkt sich den
  zuletzt geöffneten Unterreiter. Die Kategorien gehören **jeder Einrichtung selbst**: Leitung und Träger pflegen die
  Kategorien der oben gewählten Einrichtung mit **Kategorien verwalten**: anlegen, umbenennen, mit den Pfeilen
  **nach oben / nach unten** schieben, **„Wer sieht sie?“** ändern und löschen. Löschen geht nur bei einer **leeren**
  Kategorie – liegen noch Vorlagen der Einrichtung darin, verschieb oder lösch sie zuerst. Jeder Name kommt in einer
  Einrichtung nur einmal vor (Groß- und Kleinschreibung zählt nicht); andere Einrichtungen sind davon nicht betroffen.
- **Unterkategorien** (eine Ebene): In **Kategorien verwalten** legt **Unterkategorie anlegen** (Ordner-Knopf bei einer
  Kategorie) eine Unterkategorie an. Sie steht eingerückt unter ihrer Kategorie und lässt sich umbenennen, mit den Pfeilen
  innerhalb ihrer Kategorie verschieben und löschen, solange keine Vorlagen der Einrichtung darin liegen. In eine andere
  Kategorie verschieben lässt sie sich nicht, und eine Unterkategorie hat keine eigenen Unterkategorien. Eine Kategorie
  mit Unterkategorien lässt sich erst löschen, wenn ihre Unterkategorien gelöscht sind. Unter einer Kategorie kommt jeder
  Name nur einmal vor; derselbe Name darf in einer anderen Kategorie stehen. **„Wer sieht sie?“** einer Unterkategorie
  gilt zusätzlich zu dem ihrer Kategorie – sehen kann sie nur, wer in beiden angehakt ist (eine Unterkategorie für
  **alle** in einer Kategorie nur mit „Leitung“ sehen also auch nur Leitung und Träger). Neue Einrichtungen beginnen ohne
  Unterkategorien; beim Update auf die Version mit Unterkategorien blieben alle Kategorien und Vorlagen, wie sie waren.
- **Unterkategorien-Leiste**: Hat eine Kategorie Unterkategorien, steht direkt unter den Kategorien eine hellblau
  hinterlegte Leiste „Unterkategorien von ‹Kategorie›:“ mit kleinen Reitern samt Anzahl: **Alle (5)** (alle Vorlagen der
  Kategorie), **Allgemein (1)** (die Vorlagen direkt in der Kategorie – nur, wenn es welche gibt) und die Unterkategorien
  in ihrer Reihenfolge, z. B. **Bund (3)**. Gezählt wird, was du sehen darfst. Auf dem Handy (schmaler als 640 Pixel)
  wischt man die kleinen Reiter innerhalb der Leiste zur Seite; ein ausgeblendeter Rand zeigt, dass weitere folgen. Das
  Gerät merkt sich je Kategorie die letzte Wahl.
- **Abschnitte unter „Alle“**: Jede Unterkategorie steht in einem eigenen umrandeten Abschnitt mit Kopfzeile (Ordner,
  Name, „· 3 Vorlagen“), zuerst **Allgemein** (die Vorlagen direkt in der Kategorie), dann die Unterkategorien; leere
  Abschnitte fehlen. Ein Klick auf die Kopfzeile klappt den Abschnitt zu oder auf (die Anzahl bleibt sichtbar); das Gerät
  merkt sich je Kategorie, welche Abschnitte zugeklappt sind.
- **Hochladen und Bearbeiten** mit Unterkategorien: Nach der Kategorie gibt es die Auswahl **Unterkategorie** (nur wenn
  die gewählte Kategorie welche hat; „Allgemein (keine Unterkategorie)“ legt die Vorlage direkt in die Kategorie). Beim
  Hochladen ist die Unterkategorie des geöffneten kleinen Reiters vorausgewählt.
- **Neue Einrichtungen** beginnen mit den Kategorien „Eingewöhnungsmappe“, „Mitarbeitermappe“, „Eltern“, „Gesundheit“
  und „Personal“ (für **Alle**), als eigene Kopien zum Ändern oder Löschen.
- **Wer sieht sie?** Jede Kategorie hat die Kästchen **Leitung**, **Gruppenleitung**, **Mitarbeitende** (am Handy oder
  eigenen Computer) und **Tablet**; der **Träger** sieht immer alles (Abschnitt 28 „Wer sieht das?“). Beispiele: alle
  vier für Elternbriefe, nur „Leitung“ für Formulare der Verwaltung, „Leitung · Tablet“ für Aushänge am Kita-Tablet.
  Ohne „Leitung“ (das kann nur der Träger) sieht nur der Träger die Kategorie; nur er kann sie dann ändern oder löschen,
  die Leitung sieht sie gar nicht. Nimmt der Träger bei einer Kategorie mit Vorlagen „Leitung“ weg, fragt die App vorher
  nach und nennt, wie viele Vorlagen die Leitung dann nicht mehr sieht.

  Die Vorlagen in einer Kategorie sieht nur, wer die Kategorie sieht; Unterreiter für Kategorien, die man nicht sieht,
  erscheinen gar nicht. Kategorien, die nicht alle sehen, sind markiert (z. B. „Leitung · Tablet“ oder „nur Träger“).
- **Hochladen**: Leitung und Träger öffnen **Dokumente** → **Vorlagen**, tippen auf **Neue Vorlage** und dann **PDF hochladen**. Erlaubt
  sind nur **PDF-Dateien bis 30 MB** (wie bei den Dokumenten der Kinder; die App prüft, ob es wirklich ein PDF ist). Der
  **Titel** wird aus dem Dateinamen vorgeschlagen und lässt sich ändern. Die **Kategorie** ist die des geöffneten
  Unterreiters und lässt sich in der Liste ändern; gibt es noch keine, leg zuerst unter **Kategorien verwalten** eine an.
- **Gilt für** (beim Hochladen und später mit **Bearbeiten**):
  - **Einrichtungen**: Die **Leitung** lädt Vorlagen für die **eigene Einrichtung** hoch. Der **Träger** wählt „nur
    ‹Einrichtung›“ (die oben gewählte), **„alle Einrichtungen (auch neue)“** oder **„ausgewählte Einrichtungen“**
    (Häkchen). Vorlagen des Trägers für alle Einrichtungen sind mit **„alle Einrichtungen“** markiert, die für
    ausgewählte Einrichtungen mit **„vom Träger“**; für Leitung und Träger steht dort dazu „nur Kita A, Kita B“.
  - Gibt es keine der gewählten Einrichtungen mehr, sieht nur noch der Träger die Vorlage, in jeder Einrichtung unter
    „Vom Träger“ mit dem Hinweis **„Keine Einrichtung gewählt“**. Er kann ihr dort wieder Einrichtungen geben oder sie
    löschen. Beim Bearbeiten ist „Gilt für“ dann markiert; Speichern ohne Einrichtung meldet „Bitte unter ‚Gilt für‘
    mindestens eine Einrichtung wählen.“ (Gleiches gilt für „Wissen“ und Kontakte.)
  - **Gruppen**: je Einrichtung **„alle Gruppen“** oder **„nur bestimmte Gruppen“** (Häkchen). Die Leitung darf das für
    Vorlagen ihrer Einrichtung einstellen. Mitarbeitende sehen eine solche Vorlage nur, wenn ihre **Stammgruppe**
    (die Gruppe im Dienstplan) gewählt ist. Leitung und Träger sehen sie immer, mit dem Hinweis „nur Bären, Füchse“. Das
    **Tablet** zeigt sie nur, solange es von jemandem aus diesen Gruppen entsperrt ist (gesperrt: nur Vorlagen für alle
    Gruppen); die Liste lädt neu, sobald jemand anderes entsperrt oder das Tablet sperrt (die App fragt dazu jede Minute
    nach, ob es noch entsperrt ist). Aushilfen aus anderen Einrichtungen und Personen ohne Stammgruppe sehen nur Vorlagen
    für alle Gruppen. Eine **Gruppenleitung** zählt dabei wie Mitarbeitende: nur ihre Stammgruppe.
  - Beim Bearbeiten wartet **Speichern**, bis die Auswahl geladen ist (klappt das nicht: „Noch einmal laden“). Wer „Gilt
    für“ nicht anfasst, lässt es, wie es ist.
  - Wird eine gewählte Gruppe gelöscht, fällt sie aus der Auswahl. Ist danach keine Gruppe mehr gewählt, sehen nur
    noch Leitung und Träger die Vorlage („keine Gruppe mehr gewählt“). Beim Bearbeiten ist „Gilt für“ dann markiert;
    Speichern meldet „Bitte unter ‚Gilt für‘ mindestens eine Gruppe wählen (oder ‚alle Gruppen‘).“ – die App macht
    daraus nie von selbst „alle Gruppen“. (Gleiches gilt für „Wissen“ und Kontakte.)
  - **Ändern**: Der Träger kann eine Vorlage nachträglich anderen Einrichtungen zuordnen. Für mehrere Einrichtungen wird
    sie nach dem Namen ihrer Kategorie einsortiert (vorbelegt mit der bisherigen); „nur ‹Einrichtung›“ macht sie wieder
    zur Vorlage der oben gewählten Einrichtung (Kategorie auswählen). Ist sie danach in Einrichtungen nicht mehr zu
    sehen, fragt die App vorher nach. Wo sie neu dazukommt, steht sie am Ende; Einrichtungen, die sie verlieren, vergessen
    ihren Platz.
  - **Wer sieht sie?** lässt sich jetzt bei jeder Vorlage einstellen, auch bei den eigenen der Einrichtung; es gilt
    zusätzlich das der Kategorie (sehen kann sie nur, wer in beiden angehakt ist).
  - **Beim Update** auf diese Version blieb alles, wie es war: eigene Vorlagen gelten für ihre Einrichtung, die des
    Trägers für alle Einrichtungen, jeweils für alle Gruppen.
- **Suchen**: Über den Unterreitern sucht ein Suchfeld in Titel, Kategorie und Unterkategorie aller Vorlagen, die du
  sehen darfst (Groß-/Kleinschreibung egal, „ä“ findet auch „ae“, „ß“ auch „ss“). Solange etwas eingetippt ist, stehen
  statt der Unterreiter die Treffer da, nach „Kategorie › Unterkategorie“ in Abschnitten gruppiert („Vom Träger“
  zuletzt), mit **Öffnen**, **Ausfüllen** und **Bearbeiten**. Leert man das Feld, ist wieder der vorherige Unterreiter
  offen. Dieselbe Suche findet auch die Bögen (siehe oben).
- **Vorlagen für alle Einrichtungen** (nur der Träger): Statt einer Kategorie gibt der Träger den **Namen** einer
  Kategorie an – aus der Liste der Namen, die die Einrichtungen verwenden, oder frei getippt – und wählt, **wer sie
  sieht**. Jede Einrichtung zeigt die Vorlage in ihrer Kategorie mit diesem Namen (Groß- und Kleinschreibung zählt
  nicht). Hat eine Einrichtung keine solche Kategorie (oder löscht sie sie), steht die Vorlage dort im Unterreiter
  **„Vom Träger“**; den gibt es nur, wenn es solche Vorlagen gibt. Sieht die Kategorie der Einrichtung weniger Leute als
  die Vorlage, gilt die Kategorie (sehen kann sie nur, wer in beiden angehakt ist). Freiwillig gibt der Träger auch den Namen einer
  **Unterkategorie** an: Hat die Kategorie der Einrichtung eine Unterkategorie mit diesem Namen, steht die Vorlage dort
  (sehen kann sie dann nur, wer bei Vorlage, Kategorie und Unterkategorie angehakt ist), sonst direkt in der Kategorie unter
  „Allgemein“, sonst unter „Vom Träger“ (dort mit „Kategorie › Unterkategorie“ beschriftet).
- **Kategorie in den anderen Einrichtungen anlegen**: Speichert der Träger eine Vorlage für mehrere oder alle
  Einrichtungen (beim Hochladen und beim Bearbeiten) und fehlt die Kategorie – oder die Unterkategorie – in einigen
  davon, fragt die App, z. B. „Die Kategorie ‚Elternbriefe › Herbst‘ gibt es in Kita A, Kita B noch nicht. Soll sie dort
  angelegt werden?“
  - **Ja, dort anlegen**: Die Kategorie (und die Unterkategorie darunter) entsteht in diesen Einrichtungen am Ende ihrer
    Kategorien (Unterkategorien), mit demselben „Wer sieht sie?“ wie die gleichnamige in der oben gewählten Einrichtung
    (gibt es dort keine: „Alle“). Die Vorlage steht dann dort am Ende.
  - **Nein, dort unter ‚Vom Träger‘ zeigen**: gespeichert wie bisher. **Abbrechen** speichert nichts.
  - Bei „alle Einrichtungen“ zählen die Einrichtungen, die es jetzt gibt (spätere nicht). Ein Name, der sich nur in
    Groß-/Kleinschreibung unterscheidet, gilt als vorhanden. Für eine einzelne Einrichtung und für die Leitung fragt die
    App nicht. Gleiches gilt für „Wissen“ und für Kontakte (dort ohne Unterkategorie).
- **Ändern**: Mit **Bearbeiten** lassen sich Titel und Kategorie ändern und die Datei durch eine neue ersetzen;
  **Löschen** fragt vorher nach. Die Vorlagen für alle Einrichtungen kann **nur der Träger** ändern oder löschen.
- **Knöpfe auf dem Handy**: Auf einem schmalen Bildschirm (unter 640 Pixel) zeigt jede Zeile nur **Öffnen** und daneben
  einen Knopf **„⋯“**; darin stehen die übrigen Knöpfe (Ausfüllen, Zum Unterschreiben senden, Bearbeiten, Löschen). Auf
  Tablet und Computer stehen alle Knöpfe wie bisher nebeneinander. Genauso bei den Bögen (erster Knopf „Bearbeiten“
  bzw. „Wieder aktivieren“), **Wissen** („Bearbeiten“) und **Kontakte** („Bearbeiten“).
- **Reihenfolge**: Wer Vorlagen bearbeiten darf, tippt auf **Reihenfolge ändern** (oben neben „Kategorien verwalten“);
  erst dann erscheinen in jeder Zeile die Pfeile **Nach oben / Nach unten**, und **Fertig** blendet sie wieder aus (wie in
  der Liste der Mitarbeiter; ebenso bei **Wissen**, den Bezugspersonen und in den Einstellungen bei Gruppen,
  Einwilligungen, den Reitern der Übersicht und den Pflichtdokumenten). Die Pfeile schieben eine Vorlage innerhalb ihres
  Unterreiters, zusammen mit den Bögen dort (siehe oben). Die Reihenfolge gilt für die **oben gewählte Einrichtung** und für alle,
  die dort die Vorlagen ansehen (Mitarbeiter und Tablet sehen dieselbe Reihenfolge, aber keine Pfeile). Auch die
  Vorlagen für alle Einrichtungen lassen sich so schieben – das ändert nur die Reihenfolge in dieser Einrichtung; jede
  Einrichtung hat ihre eigene. Eine **neu hochgeladene** Vorlage kommt ans **Ende** ihrer Kategorie (eine für alle
  Einrichtungen in jeder Einrichtung); ebenso eine, die in eine **andere Kategorie** verschoben wird. Nur den Titel oder
  die Datei zu ändern lässt den Platz, wie er ist. Vorlagen, die jemand nicht sieht (z. B. eine Vorlage des Trägers „Nur
  Träger“), behalten beim Schieben ihren Platz. Mit Unterkategorien hat jede Unterkategorie ihre eigene Reihenfolge,
  ebenso „Allgemein“ (die Vorlagen direkt in der Kategorie). Unter **Alle** schieben die Pfeile innerhalb der jeweiligen
  Gruppe – das ist dieselbe Reihenfolge wie im kleinen Reiter der Unterkategorie. Eine Vorlage, die in eine andere
  Unterkategorie (oder aus einer heraus) kommt, steht dort am Ende.
- **Beim Update** auf die Version mit der Reihenfolge stehen die Vorlagen wie bisher alphabetisch, bis jemand sie
  verschiebt oder eine neue hochlädt; von da an zählt in diesem Unterreiter die gespeicherte Reihenfolge.
- **Drucken**: **Öffnen** zeigt das PDF in einem neuen Tab; dort druckst du es mit der Druckfunktion des Browsers.
- **Am Tablet**: Auf der Startseite des Tablets gibt es die Kachel **Dokumente**; sie öffnet **Dokumente** mit den Reitern
  **Vorlagen** (dort nur die PDF-Formulare) und **Wissen**.
  Dort lassen sich die Vorlagen der Kategorien mit **„Tablet“** öffnen und drucken – **ohne PIN**, weil darin keine Daten
  von Kindern stehen. Hochladen und ändern geht am Tablet nicht.
- **Mitarbeiter** finden die Vorlagen mit ihrem eigenen Konto (Handy, privater PC) unter **Meins** → **Dokumente**: nur
  die Kategorien mit **„Mitarbeitende“**, nur zum Öffnen und Drucken – hochladen, ändern und die Kategorien verwalten können sie
  nicht.
- **Beim Update** auf die Version mit den Kategorien je Einrichtung bekommt jede Einrichtung eine eigene Kopie jeder
  bisherigen Kategorie (gleicher Name, gleiche Reihenfolge, gleiches „Wer sieht sie?“), und ihre Vorlagen liegen danach
  in ihrer Kopie. Dazu kommen vorne „Eingewöhnungsmappe“ und „Mitarbeitermappe“ (für **Alle**), wenn es eine Kategorie
  mit diesem Namen noch nicht gibt. Die Vorlagen für alle Einrichtungen behalten den Namen und das „Wer sieht sie?“ ihrer
  bisherigen Kategorie.
- **Beim Update** auf die erste Version mit Kategorien machte die App aus jeder bisher eingetippten Kategorie eine
  Kategorie (für **Alle**, nach Namen sortiert, Umlaute wie ihr Grundbuchstabe) und ordnete jede Vorlage ihr zu;
  „eltern“ und „Eltern“ (ebenso „übungen“ und „Übungen“, „Straße“ und „STRASSE“) wurden dabei eine Kategorie, Vorlagen
  ohne Kategorie kamen unter „Sonstiges“. Gab es noch keine Vorlagen, begann die App mit „Eltern“, „Gesundheit“ und
  „Personal“.

### Formulare in der App ausfüllen

Jede PDF-Vorlage lässt sich in der App ausfüllen: neben **Öffnen** steht der Knopf **Ausfüllen**. Hat die Vorlage
**Formularfelder** (Textfelder, Kästchen zum Ankreuzen, Auswahllisten – z. B. eine Einverständniserklärung oder die
Unfallanzeige der Unfallkasse), füllst du diese aus. Auf jede Vorlage, auch ein eingescanntes Blatt ohne Felder, kannst
du außerdem überall **Text**, ein **Häkchen**, ein **Kreuz** und eine **Unterschrift** setzen.

- **Für wen**: Nach **Ausfüllen** wählst du **für ein Kind** oder **für eine Person aus dem Team** und suchst das Kind
  bzw. die Person in der Liste (Name eintippen). Angeboten wird nur, wohin du auch Dokumente hochladen darfst: Kinder,
  deren Akte du ändern darfst (wie beim Hochladen eines Dokuments), und Personen, deren Personalakte du siehst und in
  deren Fächer du Dokumente ablegen darfst. Wer beides nicht darf, sieht den Knopf **Ausfüllen** nicht.
- **Ansicht**: Die Vorlage erscheint groß auf dem Bildschirm, die Seiten untereinander. Oben wechselst du die
  **Seite** (Pfeile) und machst die Ansicht **größer oder kleiner** (Lupen; die Prozentzahl stellt wieder auf die
  volle Breite). Am Handy und am Tablet geht das auch mit zwei Fingern (auseinanderziehen bzw. zusammenschieben).
- **Werkzeuge** (Leiste über der Seite; der grüne Knopf ist das gewählte Werkzeug, darunter steht ein kurzer Hinweis):
  - **Felder** (nur bei Vorlagen mit Formularfeldern): Felder antippen und ausfüllen.
  - **Text**: Auf die Stelle tippen, an die der Text soll. Es öffnet sich ein Feld zum Schreiben (am Handy geht dabei
    die Tastatur auf). Text schreiben – auch mehrere Zeilen: eine neue Zeile beginnt mit Enter, lange Zeilen werden
    nicht von selbst umgebrochen – und **Einfügen** tippen: Der Text steht dann an der angetippten Stelle
    (**Abbrechen** fügt nichts ein; am Computer geht auch Strg+Enter bzw. Esc). Die **Schriftgröße** (klein, normal,
    groß) gilt für neue Texte und für den gerade ausgewählten Text. Direkt auf der Seite tippt man nicht – auch am
    Computer nicht –, damit es auf jedem Gerät gleich geht und die Handy-Tastatur zuverlässig aufgeht. Mit **Text**
    öffnet auch ein Tipp neben etwas Ausgewähltes das Feld für einen neuen Text; die Auswahl hebt dort das ✕ in der
    Leiste auf.
  - **Häkchen** und **Kreuz**: Auf die Stelle tippen – das Zeichen erscheint dort. So kannst du mehrere setzen.
  - **Unterschrift**: Es öffnet sich ein weißes Feld. Darin mit dem Finger, einem Stift oder der Maus unterschreiben
    (**Neu anfangen** wischt es leer) und **Einfügen** tippen. Die Unterschrift erscheint in der Mitte der Seite; bring
    sie wie unten beschrieben an ihren Platz.
  - **Auswählen**: wählt aus, ohne etwas Neues einzufügen (ein Tipp auf die freie Seite hebt die Auswahl auf).
  - **Verschieben, Größe, Ändern**: Mit jedem Werkzeug außer **Felder** wählt ein Tipp (oder Klick) auf etwas
    Eingefügtes es aus – das Werkzeug bleibt dabei. Es bekommt einen farbigen Rahmen, und unter der Seite erscheint eine
    Leiste.
    - **Ziehen**: Mit der Maus gleich ziehen; mit dem Finger erst antippen, dann ziehen. Ein kleines Häkchen, Kreuz
      oder ein kurzer Text bekommt dafür einen runden Griff darunter (oder darüber), groß genug für den Finger.
      Solange du ziehst, bewegt sich die Seite nicht – nur am Rand des sichtbaren Bereichs rollt die Ansicht mit, so
      weit es auf der Seite weitergeht; über den Rand der Seite geht es nicht hinaus. Was nicht ausgewählt ist, lässt
      die Seite mit einem Finger weiter wischen; mit zwei Fingern zoomst du wie sonst. Läge das Ausgewählte unter der
      eingeblendeten Leiste, rückt die Ansicht es ins Bild.
    - Die **Leiste unter der Seite**: die **Pfeile** schieben in kleinen Schritten (gedrückt halten schiebt weiter, nach
      einer Weile schneller), **Kleiner** und **Größer** ändern die Größe (bei einem Text die Schriftgröße),
      **Bearbeiten** (nur bei Text) öffnet das Feld mit dem Text – **Übernehmen** ändert ihn, ein leeres Feld löscht den
      Text –, **Löschen** entfernt es, das ✕ hebt die Auswahl auf. Die Anfasser an den Ecken (Maus) und das
      Auseinanderziehen mit zwei Fingern auf dem Ausgewählten ändern die Größe ebenfalls.
    - **Am Computer**: Pfeiltasten schieben (mit Umschalt in großen Schritten), Enter oder ein Doppelklick auf einen
      Text öffnet ihn zum Ändern, Entf löscht.
  - **Löschen** entfernt, was gerade ausgewählt ist, **Rückgängig** nimmt den
    letzten Schritt beim Einfügen, Ändern, Verschieben, bei der Größe oder beim Löschen zurück.
- **Drucken** druckt die Seiten mit allen Eingaben, **ohne** etwas zu speichern.
- **Speichern** legt die ausgefüllte Vorlage als neues Dokument ab:
  - **bei einem Kind** in der Kinderakte unter **Dokumente**. Du wählst die **Art** (vorgeschlagen: die Art mit dem
    Namen der Vorlage, sonst „Sonstiges“), das **Datum** (heute) und die **Bezeichnung** (vorgeschlagen: Titel der
    Vorlage und Datum, z. B. „Einverständnis Ausflug 20.11.2026“). **Vertraulich** ist es, wenn die Art das so vorsieht;
    das lässt sich ändern.
  - **bei einer Person** in der Personalakte (Reiter **Nachweise** → **Personalakte**) in einem **Fach**, das du nutzen
    darfst, mit Datum und Bezeichnung wie oben.
  Text, Häkchen, Kreuz und Unterschrift werden als normale PDF-Anmerkungen gespeichert, die jedes PDF-Programm anzeigt
  und druckt. Wäre die Datei größer als **30 MB**, sagt die App das und speichert nicht.
- **Schließen** mit noch nicht gespeicherten Eingaben fragt vorher nach; ebenso, wenn du die Seite verlässt.
- **Die Vorlage selbst ändert sich nie.** Die Eingaben bleiben nur auf dem Gerät, bis du speicherst.
- **Bearbeiten**: Jedes gespeicherte PDF in der Kinderakte bzw. Personalakte hat den Knopf **Bearbeiten**. Es öffnet
  sich mit den bisherigen Eingaben; was mit der App eingefügt wurde (Text, Häkchen, Kreuz, Unterschrift), lässt sich
  antippen und wieder verschieben, ändern oder löschen (siehe oben „Verschieben, Größe, Ändern“). **Speichern** ersetzt dann die Datei dieses
  Dokuments. Art, Bezeichnung, das Datum des Dokuments (und das Fach) bleiben, „hochgeladen von … am …“ zeigt danach,
  wer zuletzt gespeichert hat und wann. Das Speichern zählt wie ein neues Hochladen: Muss nach einem Gruppenwechsel
  oder für einen Vertrag ein Dokument dieser Art neu eingereicht werden, gilt es damit als eingereicht. Das darf, wer
  das Dokument auch ändern darf.
- **Aus Vorlage ausfüllen**: In der Kinderakte (Dokumente) und in der Personalakte (Reiter „Nachweise“) gibt es
  außerdem den Knopf **Aus Vorlage ausfüllen**. Er zeigt die Vorlagen der Einrichtung, die du sehen darfst; Kind bzw.
  Person sind schon gewählt.
- **Als Beobachtung**: In der Kinderakte lässt sich eine PDF-Vorlage auch unter **Beobachtungen** ausfüllen („Bogen
  anlegen“ → „PDF-Vorlage“) und beim Elterngespräch („Bogen ausfüllen“ → „PDF-Vorlage“) – mit den Rechten der
  Beobachtungsbögen statt denen der Dokumente; das PDF steht dann unter „Beobachtungen“, nicht unter „Dokumente“
  (siehe Abschnitt 27 „Beobachtungsbögen“). Am aufgeschlossenen Tablet lässt es sich dort drucken (Abschnitt 27).
- **Am Tablet** geht das nur bei Kindern und nur, wenn das Tablet mit einer PIN entsperrt ist, deren Person Dokumente in
  Kinderakten hochladen darf (in der Kinderakte: **Aus Vorlage ausfüllen** und **Bearbeiten**). Personalakten gibt es
  am Tablet nicht. Unter **Dokumente → Vorlagen** von der Startseite aus (ohne PIN) gibt es deshalb kein **Ausfüllen**.
- Es gelten dieselben Regeln wie beim Hochladen: nur PDF, höchstens **30 MB**, nur in der eigenen Einrichtung.
- **Unterschrift**: Eine so gezeichnete Unterschrift ist eine **einfache elektronische Signatur** – keine
  qualifizierte elektronische Signatur. Wo das Gesetz die Schriftform verlangt (z. B. Kündigung eines
  Arbeitsverhältnisses, Befristung eines Arbeitsvertrags, Arbeitszeugnis), reicht sie nicht; dann bitte auf Papier
  unterschreiben.
  Die Unterschrift steckt nur in dem gespeicherten PDF in der Akte. Die App speichert sie nirgends sonst (auch nicht auf
  dem Gerät) und bietet sie nicht zum Wiederverwenden an; das Unterschriftenfeld wird nach dem Einfügen geleert.
- Felder mit Rechenformeln oder Prüfungen (Skripte im PDF) rechnet die App nicht aus; solche Felder füllst du von Hand.
  Ist ein PDF verschlüsselt oder sehr ungewöhnlich aufgebaut, erkennt die App die Felder unter Umständen nicht; Text,
  Häkchen, Kreuz und Unterschrift gehen trotzdem. Ob eine Datei Felder hat, prüft die App einmal beim Hochladen bzw.
  Ersetzen.
- Bilder lassen sich nicht ins PDF einfügen (kein Einfügen aus der Zwischenablage, kein Hineinziehen von Dateien);
  eingefügt werden nur Text, Häkchen, Kreuz und die gezeichnete Unterschrift.
- Erscheint oben **„Zusatzwerkzeuge nicht verfügbar – Felder ausfüllen geht weiter“**, konnten Text, Häkchen, Kreuz und
  Unterschrift auf diesem Gerät nicht starten (z. B. ein sehr alter Browser). Felder ausfüllen, Drucken und Speichern
  gehen weiter. Bitte der Person melden, die die App betreut.
- **Für die Betreuung der App**: Die Ansicht nutzt Teile von pdf.js (Paket `pdfjs-dist`), die nicht zur offiziellen
  Schnittstelle gehören. Darum ist die Version fest eingetragen (derzeit **6.5.438**, seit 24.11.2026 – in der CI mit
  allen Tests inkl. `pdfjsContract` geprüft; `package.json` und `package-lock.json`), und Renovate legt für pdf.js
  einen eigenen PR an, der nie automatisch gemergt wird. Vor dem
  Mergen: `npm test` (der Test `pdfjsContract` prüft die genutzten Teile) und die Ansicht von Hand ausprobieren
  (Vorlage ausfüllen mit Feldern, Text, Häkchen, Unterschrift, Speichern, danach **Bearbeiten** und Drucken; dazu
  ein eingescanntes PDF ansehen; am Handy – auch Android –: Text eintippen (die Tastatur muss offen bleiben), etwas
  mit dem Finger ziehen, auch bis an den Rand der Ansicht, Pfeile, Größer/Kleiner; nach **Bearbeiten** nur
  **Größer** bei einem Häkchen, speichern, wieder öffnen). Das Ziehen, die Leiste unter der Seite und das Textfeld
  nutzen weitere solche Teile (`EDITOR_MOVE_METHODS` in `app/utils/pdfAnnotate.ts`, dazu `translateInPage`, damit
  eine nur vergrößerte Unterschrift aus der Datei wieder gespeichert wird; ebenfalls in `pdfjsContract` geprüft);
  fehlen sie in einer neuen pdf.js-Version, bleibt das Ziehen von pdf.js selbst und die Leiste fehlt.

### Zum Unterschreiben senden

Die Leitung (und der Träger) kann Mitarbeitenden ein PDF **zum Unterschreiben in der App** schicken – z. B. eine
Belehrung, eine Datenschutz- oder Schweigepflichterklärung. Die Mitarbeitenden unterschreiben am eigenen Gerät oder am
Tablet; die unterschriebene Kopie kommt in ihre Personalakte.

- **Senden**: unter **Dokumente → Vorlagen** bei einem PDF-Formular, oder in der Personalakte (Reiter „Nachweise“) bei
  einem PDF, jeweils mit **Zum Unterschreiben senden**. Ein PDF aus der Personalakte geht nur an diese Person. Im Fenster
  wählst du die **Bezeichnung**, **an wen** (Mitarbeitende der Einrichtung, die nicht ausgeschieden sind), die
  **Ablage** der unterschriebenen Kopie (ein Fach der Personalakte, das du nutzen darfst; wer das Fach sehen darf, sieht
  später auch die Kopie), freiwillig ein Datum **bis wann** und eine **Nachricht**. Unter **Als Pflichtdokument
  ablegen** stehen alle aktiven Pflichtdokumente mit Datei, deren Fach du nutzen darfst (nicht die „nur Einsicht
  vermerken“); wählst du eines, springt die Ablage auf dessen Fach, und jede unterschriebene Kopie ist nach dem
  Unterschreiben **von selbst** diesem Pflichtdokument zugeordnet (siehe *Pflichtdokumente*) – von Hand zuordnen musst du
  sie dann nicht mehr. Stellst du danach die Ablage auf ein anderes Fach, steht dort wieder „keins“. Stellst du
  „keins“ selbst ein, nachdem ein Pflichtdokument die Ablage umgestellt hatte, springt die Ablage zurück auf das Fach,
  mit dem das Fenster geöffnet wurde (ein selbst gewähltes Fach bleibt). Heißt die Bezeichnung genau wie ein
  Pflichtdokument oder beginnt mit dessen Namen als eigenem Wort (danach ein Leerzeichen oder Zeichen, z. B. „Belehrung
  Datenschutz 2026“ bei „Belehrung Datenschutz“, aber nicht „Hygieneplan“ bei „Hygiene“; Groß-/Kleinschreibung egal),
  ist es schon vorgewählt – nur wenn genau eines passt und solange du weder Pflichtdokument noch Ablage selbst gewählt
  hast. Aus dem Kasten Pflichtdokumente ist es immer vorgewählt.
  - **Senden** schickt das PDF, wie es ist. **Vorher ausfüllen** öffnet es zuerst in der Ausfüll-Ansicht (Felder, Text
    usw.); genau dieses ausgefüllte PDF geht dann an alle. Die App merkt sich das PDF so, wie es gesendet wurde: Alle
    unterschreiben dieselbe Fassung, auch wenn die Vorlage später geändert wird.
  - Wer vorher ausfüllt, ergänzt das PDF nur (die App prüft, dass das gesendete PDF mit der Vorlage bzw. dem Dokument
    beginnt); ein anderes PDF lässt sich so nicht unterschieben.
  - Klingt die Bezeichnung nach **Kündigung, Aufhebungsvertrag, Befristung, Arbeitsvertrag oder Arbeitszeugnis**, zeigt
    das Fenster einen Hinweis (siehe unten „Rechtliches“). Senden geht trotzdem. Ein Führungs- oder Gesundheitszeugnis
    löst den Hinweis nicht aus.
- **Unterschreiben** (Mitarbeitende): unter **Meins → Zu unterschreiben** (im Menü mit der Zahl der offenen, z. B.
  „Zu unterschreiben (2)“) oder **am Tablet**: auf der Startseite **Zu unterschreiben**, Namen antippen, PIN eingeben –
  das Tablet zeigt dann nur die eigenen Dokumente, und zwar nur die aus der Einrichtung dieses Tablets (wer die
  Einrichtung gewechselt hat, findet ältere Anfragen über das eigene Konto). **Öffnen und unterschreiben** zeigt das PDF.
  Unterschrieben wird **in 2 Schritten**: (1) der große Knopf **Unterschreiben** öffnet das weiße Feld, du unterschreibst
  mit dem Finger und tippst auf **Einfügen** – die App setzt die Unterschrift an die vorgesehene Stelle (das erste
  sichtbare Unterschriftsfeld des PDFs, wenn es eines hat – unsichtbare digitale Signaturfelder zählen nicht –, sonst unten
  rechts auf die letzte Seite, über die Zeile „Elektronisch unterschrieben von …“) und zeigt sie dort; antippen und
  ziehen verschiebt sie, die Leiste unter der Seite hat dafür auch Pfeile und **Größer**/**Kleiner** (siehe
  „Verschieben, Größe, Ändern“ in Abschnitt 19). Lässt sich diese Seite nicht rechtzeitig anzeigen (sehr langes PDF, langsames
  Handy), kommt die Unterschrift auf die Seite, die vorher zu sehen war; klappt auch das nicht, bietet die Meldung
  **Erneut einfügen** an – die gezeichnete Unterschrift bleibt erhalten, neu zeichnen muss man nicht. (2) **Absenden**
  fragt noch einmal: „Ich unterschreibe dieses Dokument mit meiner gezeichneten Unterschrift.“ Ohne gesetzte Unterschrift
  geht es nicht (eine gelöschte oder rückgängig gemachte Unterschrift zählt nicht). **Felder** füllst du direkt aus;
  **Text** (z. B. Ort und Datum), **Häkchen**, **Kreuz** und **Auswählen** liegen unter **Mehr**. Auf dem Handy passt die
  Leiste ohne seitliches Wischen auf den Bildschirm, Titel und Name stehen in einer eigenen Zeile darüber, und
  **Drucken** fehlt dort.
  - Die App schreibt unten auf die letzte Seite „**Elektronisch unterschrieben von ‹Name› am ‹Datum Uhrzeit›**“ und legt
    die Kopie in der Personalakte im gewählten Fach ab, mit der Bezeichnung „‹Titel› – unterschrieben am ‹Datum›“,
    „hochgeladen von“ der Person selbst. Zu jeder Unterschrift merkt sich die App den Zeitpunkt und eine **Prüfsumme**
    (SHA-256) der gespeicherten Datei; so lässt sich später zeigen, dass die Kopie seitdem nicht verändert wurde. Die
    Uhrzeit in der Zeile kommt vom Gerät; maßgeblich ist der Zeitpunkt, den der Server beim Speichern festhält (er steht
    in der Übersicht).
  - Die App nimmt als unterschriebene Kopie nur das gesendete PDF mit angehängten Ergänzungen an (so speichert die
    Ausfüll-Ansicht); eine andere Datei wird abgelehnt („Diese Datei ist nicht das gesendete Dokument“). **Im
    Streitfall** lässt sich das Original belegen: Die ersten Bytes der Kopie – so viele, wie das gesendete PDF groß war –
    sind genau das gesendete PDF; ihre Prüfsumme (SHA-256) ist die, die die App beim Senden festgehalten hat (sie bleibt
    auch, wenn die Anfrage gelöscht wird).
  - **Nicht unterschreiben**: mit einem kurzen Grund (höchstens 300 Zeichen); die Leitung sieht ihn.
  - **Am Tablet** gilt eine eigene, kurze Entsperrung nur zum Unterschreiben: Sie öffnet **keine Kinderakten** (und eine
    Entsperrung für die Kinderakten erlaubt kein Unterschreiben). Nach dem Unterschreiben oder Ablehnen bleibt die Liste
    der Person offen: Das erledigte Dokument verschwindet, das nächste lässt sich gleich ohne neue PIN unterschreiben;
    ist nichts mehr offen, steht dort „Du hast gerade nichts zu unterschreiben.“ Das Tablet sperrt sich mit **Fertig**
    oder **Startseite** (auch beim Verlassen oder Neuladen der Seite), nach **3 Minuten ohne Berührung**
    (Unterschreiben und Ablehnen zählen als Bedienung) und spätestens **10 Minuten** nach der PIN – auch in den Zeiten,
    in denen sich das Tablet für die Kinderakten nicht sperrt –, sobald an diesem Tablet jemand anderes zum
    Unterschreiben die PIN eingibt und sobald die Person nicht mehr in der Liste des Tablets steht (PIN gelöscht,
    ausgeschieden, Aushilfstag vorbei). Danach steht wieder die Startseite da; hat der Server die Entsperrung beendet
    (10 Minuten, andere PIN, nicht mehr in der Liste), mit dem Hinweis „Das Tablet ist wieder gesperrt. Bitte Namen und
    PIN neu eingeben.“
- **Übersicht**: **Mitarbeitende → Unterschriften** (wer senden darf; früher unter „Dokumente“) zeigt oben „Wer muss noch
  unterschreiben?“ je Person (siehe Abschnitt 15) und darunter jede Anfrage mit dem Stand je Person – offen,
  unterschrieben am …, abgelehnt mit Grund, zurückgezogen –, den Link zur unterschriebenen Kopie (wenn du das Fach sehen
  darfst – geprüft wird das Fach, in dem die Kopie jetzt liegt) und das gesendete PDF. Wurde die Kopie in der Personalakte
  später durch eine andere Datei ersetzt, steht dort rot **„nachträglich geändert“**; wurde sie gelöscht, **„Kopie
  gelöscht“**. **Erinnern** setzt bei offenen Personen eine Erinnerung, die sie in ihrer Liste sehen; **Zurückziehen**
  beendet die Anfrage für offene Personen; **Anfrage löschen** entfernt Anfrage und gesendetes PDF (die unterschriebenen
  Kopien und die Nachweise der Unterschriften bleiben, siehe unten). Ist das Datum „bis“ vorbei und jemand noch offen,
  ist die Anfrage als **überfällig** markiert: oben in der Übersicht, im Reiter („Unterschriften (1 überfällig)“) und im Menü bei
  **Mitarbeitende** steht, wie viele es sind; in der Liste der Person ist sie rot hervorgehoben, ebenso im Hinweis
  „‹n› offen“ in der Liste der Mitarbeitenden und im Kasten „Noch zu unterschreiben“ auf der Seite der Person. Wer seit
  deinem letzten Besuch unterschrieben oder abgelehnt hat, ist mit **„neu“** markiert und zählt im Reiter, im Menü und
  unter „Offen für dich“ mit, bis du den Reiter öffnest (je Konto; siehe Abschnitt 15, *Reiter „Unterschriften“*).
- **Wer darf was**: Senden und die Übersicht gehören zum Recht **„Personalakte: zum Unterschreiben senden“** (Rechte und
  Rollen; voreingestellt Leitung, der Träger immer). In der Übersicht sieht man nur Anfragen, deren Fächer man nutzen
  darf: das Fach der unterschriebenen Kopie und – bei einem PDF aus der Personalakte – das Fach, aus dem es kam; bei
  einer Vorlage nur, wenn man die Vorlage sehen darf (wird die Vorlage gelöscht, zählt die Sichtbarkeit, die sie beim
  Senden hatte, z. B. „nur Träger“). Schickt der Träger z. B. einen Vertrag (Fach „Vertrag“), sieht eine
  Leitung ohne dieses Fach die Anfrage nicht. Jede Person sieht nur ihre eigenen Anfragen, am Tablet nur die Person, die
  es mit ihrer PIN entsperrt hat. Die unterschriebenen Kopien folgen den Rechten der Fächer.
- **Aufbewahren und Löschen**: Die App löscht nichts von selbst. Eine erledigte Anfrage (alle haben unterschrieben,
  abgelehnt oder sind zurückgezogen) erscheint **ein Jahr, nachdem die letzte Person fertig war**, unter **Mehr →
  Datenschutz & Löschen → Jetzt löschbar** als „Anfrage zum Unterschreiben“; dort löscht sie der Träger. Gelöscht wird das gesendete PDF; der
  **Nachweis der Unterschrift** (wer, wann, Prüfsumme, Grund einer Ablehnung) bleibt – auch wenn die Leitung die Anfrage
  löscht – und gehört bei einer ausgeschiedenen Person zu „Beurteilungen und Zeugnisse“. Die unterschriebenen Kopien
  bleiben in der Personalakte und folgen deren Löschfristen. Ein PDF, das aus der Personalakte einer Person gesendet
  wurde, geht mit dem Fach, aus dem es kam (z. B. „Vertrag“ mit „ausgezahlte Überstunden, Verträge, Gehalt“), und
  spätestens, wenn die Person endgültig gelöscht wird.
- **Rechtliches**: Eine in der App gezeichnete Unterschrift ist eine **einfache elektronische Signatur** – keine
  qualifizierte. Sie genügt für Bestätigungen und Belehrungen, aber **nicht**, wo das Gesetz die Schriftform verlangt:
  z. B. Kündigung oder Aufhebungsvertrag (§ 623 BGB), Befristung eines Arbeitsvertrags (§ 14 Abs. 4 TzBfG),
  Arbeitszeugnis (§ 109 Abs. 3 GewO). Solche Dokumente bitte auf Papier unterschreiben lassen. Die gezeichnete
  Unterschrift steckt nur in der gespeicherten Kopie; die App speichert sie nirgends sonst (auch nicht auf dem Gerät),
  und das Unterschriftenfeld wird nach dem Einfügen geleert.

## 20. Personalschlüssel

Die App rechnet je Gruppe und für die ganze Einrichtung aus, wie viel pädagogisches Personal nach den Vorgaben des
Bundeslands nötig ist (**Soll**), und vergleicht das mit dem Dienstplan (**Ist**). Sie ist eine **Planungshilfe – keine
rechtliche Prüfung.** Bitte die Vorgaben mit der Heimaufsicht/dem Landesjugendamt abgleichen. Dieser Hinweis steht
auch im Reiter und in den Einstellungen.

### Was vorher eingetragen sein muss

- **Bundesland** der Einrichtung (Einstellungen → Einrichtung → Einrichtungen, Träger). Danach richten sich alle Zahlen.
- **Qualifikation** bei jedem Mitarbeiter (Mitarbeitende → Name → Stammdaten, Leitung oder Träger): Fachkraft,
  Ergänzungs-/Zusatzkraft, Auszubildende/r (1./2./3. Jahr), Studium praxisintegriert/dual (1./2./ab 3. Studienjahr),
  Berufspraktikant/in (Anerkennungsjahr), Haushaltskraft oder **keine pädagogische Kraft (z. B. Aushilfe,
  Werkstudent/in)**. Küche, Hauswirtschaft und Reinigung bitte als „keine pädagogische Kraft“ eintragen, sonst zählen
  sie mit. Praxissemester, Pflichtpraktikum oder Werkstudent/in ohne pädagogischen Abschluss ebenfalls als „keine
  pädagogische Kraft“. Welche Anrechnung das Land für Auszubildende, Studierende und Berufspraktikanten vorgibt (und
  auf welcher Grundlage), steht im Hinweis der Vorgabe unter Einstellungen → Personalschlüssel. Diese Werte gelten ab
  November 2026 (neue Recherche, keine Gesetzesänderung); für frühere Monate bleiben die bisherigen Werte. Hat der
  Träger einen dieser Werte geändert, gilt seine Änderung weiter.
  „Anrechnung in %“ bleibt meist leer: dann gilt die Vorgabe des Landes für die Qualifikation (sie steht grau im
  Feld). Eine eigene Zahl (0 bis 100) gilt nur für diese Person.
- **Sozialpädagogische Assistenz praxisintegriert (1./2./3. Jahr)** (seit 19.11.2026): eigene Qualifikation für die
  praxisintegrierte Ausbildung („PiA“: Ausbildung mit Vertrag und Bezahlung in der Kita, Schule an einzelnen Tagen)
  zur Sozialpädagogischen Assistenz. In **Baden-Württemberg** zählt sie ab November 2026
  im 1. Jahr 0 %, im 2. und 3. Jahr 20 % (KM-FAQ zum KiTaG,
  https://km.baden-wuerttemberg.de/de/fruehe-bildung/kindertageseinrichtungen/faq-kindertagesbetreuungsgesetz, geprüft
  19.11.2026; dieselbe FAQ bestätigt: PiA Erzieher und DHBW-Studierende bis 40 %, Anerkennungspraktikum bis 100 %). In
  den anderen Ländern 0 % (keine Regel für diese Ausbildung hinterlegt; bei Bedarf „Anrechnung in %“). Bekommen sie
  eine eigene Anrechnung, zählen sie in Berlin (höchstens 33 %) und Mecklenburg-Vorpommern (höchstens 25 %) bei der
  Obergrenze für Auszubildende mit. Wie die anderen
  Auszubildenden bekommt sie den Hinweis „Geburtsjahr fehlt“ (Jugendarbeitsschutz). Wer bisher als Auszubildende/r mit
  eigener Anrechnung 20 % eingetragen war, kann auf die neue Qualifikation umgestellt werden.
- **Baden-Württemberg – Kinderpfleger/innen und Sozialpädagogische Assistent/innen sind Fachkräfte** (§ 7 Abs. 2 Nr. 6
  KiTaG). Bitte als **„Fachkraft“** eintragen, nicht als Ergänzungs-/Zusatzkraft – die zählt in Baden-Württemberg 0 %.
  Das steht bei BW-Einrichtungen auch im Hilfetext der Qualifikation.
- **Solange bei keinem Mitarbeiter der Einrichtung eine Qualifikation eingetragen ist, zeigt der Dienstplan keine
  Personalschlüssel-Warnungen.** Der Reiter sagt dann „Bitte bei den Mitarbeitern die Qualifikation eintragen“.
  Mitarbeiter ohne Qualifikation zählen mit ihrer Anrechnung (ohne Angabe 100 %), aber nicht als Fachkraft; der Reiter nennt ihre Namen.
- **Gruppenart** (Einstellungen → Gruppen → ‹Gruppe› → „Gruppenart (Personalschlüssel)“, Leitung oder Träger) – nur in Ländern, die danach
  rechnen (z. B. Baden-Württemberg: Halbtags-, Regel-, VÖ-, Ganztagsgruppe, Krippe). Ohne Gruppenart zählen die Kinder
  der Gruppe nicht für das Soll; der Reiter weist darauf hin.
- **Betreuungsform** mit Zeitfenster und **Tage pro Woche** (Einstellungen → Einrichtung → Karte der Einrichtung →
  „Betreuungsformen und Kosten“, voreingestellt 5) bei jedem Kind. Wochenstunden des Kindes = Zeitfenster × Tage. Kinder ohne Betreuungsform zählen nicht für das Soll
  („Kinder ohne Betreuungsform: 2“).
- Für die Warnungen nach Uhrzeit: **Öffnungszeiten** (Abschnitt 13).

### So wird gerechnet

- **Kinder:** die Kinder mit Vertrag im Monat, wie in der Belegung (wer im Monat die Gruppe wechselt, zählt in beiden
  Gruppen mit; in der Kinderzahl der Einrichtung einmal, bei Verfahren je Kind steht sein Bedarf für diesen Monat aber
  in beiden Gruppen im Soll). Das Alter zählt am Monatsersten: unter 3, 3 bis Schule, Schulkind.
- **Soll** je nach Land, zum Beispiel: Vollzeitkräfte je Gruppe nach Gruppenart (Baden-Württemberg Regelgruppe 1,8;
  angepasst an die Öffnungszeit), Kinder je Vollzeitkraft nach Alter und Betreuungszeit (Berlin, Brandenburg, Sachsen
  …), gewichtete Buchungsstunden (Bayern 1 : 11, unter 3 doppelt) oder Stundenpauschalen je Gruppenform
  (Nordrhein-Westfalen). Dazu kommen Zuschläge des Landes (z. B. Ausfallzeiten); die **Leitungszeit** wird nur
  angezeigt, nicht geprüft.
- **Ist:** die im Dienstplan eingeplante Arbeitszeit des Monats an Betreuungstagen (ohne Wochenenden, Feiertage,
  Schließtage) × Anrechnung der Qualifikation, umgerechnet in Vollzeitkräfte (Vollzeit = Wochenstunden laut Land,
  meist 39). Ein Dienst zählt für seine Gruppe, sonst für die Stammgruppe. Aushilfen zählen dort, wo sie eingeplant
  sind. Urlaub, Krankheit, Fortbildung und Schließtage zählen nicht.
- **Quoten** (z. B. Bayern: mindestens 50 % Fachkräfte) stehen als eigene Zeile mit Soll und Ist.
- Gilt ab einem Datum eine neue Fassung der Vorgabe, nimmt die App für jeden Monat die Fassung, die am Monatsersten
  gilt.

### Reiter „Personalschlüssel“

Unter *Kinder → Planung* hat der Reiter **„Personalschlüssel“** für Leitung und Träger (nicht am Tablet) eine Monatsauswahl.
Je Gruppe stehen Gruppe, Gruppenart, Kinder (davon unter 3), Soll, Ist und Differenz in Vollzeitkräften. **Rot**
heißt: Ist liegt unter Soll („zu wenig“), **grün**: es reicht. Darunter stehen die Zuschläge und Quoten, als letzte
Zeile „Einrichtung gesamt“. Die Hinweise darunter nennen Mitarbeiter ohne Qualifikation, Kinder ohne Betreuungsform,
Kinder ohne passende Vorgabe und den „Stand der Vorgabe“ (Gesetz und Paragraph, gültig ab).
**„Personalschlüssel drucken“** öffnet die Seite zum Drucken (A4 quer, als Ausdruck oder PDF).

In Bremen gibt es keine Monatsrechnung, nur die Mindestbesetzung nach Uhrzeit; der Reiter zeigt dann kein Soll und
Ist.

### Warnungen im Dienstplan

In Ländern mit Mindestbesetzung nach Uhrzeit (z. B. Baden-Württemberg: eine Fachkraft während der ganzen
Öffnungszeit, in VÖ-, Ganztagsgruppe und Krippe in der Hauptbetreuungszeit zwei) prüft die App jede Viertelstunde der
Öffnungszeit: die laut Betreuungsform anwesenden Kinder gegen die eingeplanten Kräfte der Gruppe. Fehlt jemand, steht
beim Tag eine Warnung, zusammengefasst je Zeitraum, z. B. „Bären 7:00–8:00: 1 Fachkraft, nötig 2“. Geprüft werden nur
Betreuungstage mit eingetragenen Öffnungszeiten. Büro- und Vorbereitungszeit zählen nicht als Anwesenheit. Ist bei den
Öffnungszeiten „Betreuung nur bis“ eingetragen (Abschnitt 13), endet die Prüfung an Tagen, an denen es gilt, beim
Betreuungsende statt bei der Schließung.

### Einstellungen → Mitarbeitende → Personalschlüssel

- Leitung und Träger sehen die Zahlen der Vorgabe des Landes, geordnet nach Bedarf (je Altersgruppe oder Gruppenart),
  Mindestbesetzung nach Uhrzeit, Anrechnung je Qualifikation, Zuschlägen, Quoten und Vollzeit-Wochenstunden.
- **Nur der Träger** ändert Zahlen (Dezimalzahlen mit Komma, z. B. 1,8) und speichert. Geänderte Werte sind gelb
  markiert („geändert“, daneben die Vorgabe des Landes). **„zurücksetzen“** nimmt bei einem Wert wieder die Vorgabe,
  **„Alles auf Vorgabe des Landes zurücksetzen“** (mit Rückfrage) bei allen. Die Leitung sieht die Werte nur.
- Ändert das Land später einen Wert, den der Träger geändert hat, gilt ab dann der neue Wert des Landes. Die Änderung
  steht dann unter **„Nicht mehr angewendet (neue Landesvorgabe)“** und lässt sich dort löschen. Ist so eine neue
  Fassung schon bekannt, steht vorher: „Ab ‹Datum› gilt eine neue Landesvorgabe; deine Änderung an … wird dann nicht
  mehr angewendet.“
- Wechselt der Träger das Bundesland der Einrichtung, bleiben nur Änderungen, die im neuen Land dieselbe Vorgabe
  betreffen; Gruppenarten, die es dort nicht gibt, werden entfernt.

### Unsichere Vorgaben

Für einige Länder sind die Zahlen nicht sicher belegt (Hamburg, Saarland, teils Nordrhein-Westfalen, Brandenburg,
Mecklenburg-Vorpommern, Sachsen-Anhalt, Schleswig-Holstein und Thüringen). Dann steht im Reiter und in den
Einstellungen **„Werte des Landes bitte prüfen“**, dazu ein Hinweis, was nicht abgebildet ist. Bitte diese Zahlen mit
dem Landesjugendamt klären und bei Bedarf als Träger anpassen.

**Neue Regeln ab 2027** (Rechtsprüfung vom 19.11.2026; Quellen im Hinweis der jeweiligen Vorgabe):

- **Mecklenburg-Vorpommern ab 01.01.2027:** Krippe **1 : 5** statt 1 : 6 (Fünftes Gesetz zur Änderung des KiföG M-V,
  GVOBl. M-V 2026 S. 758), sonst unverändert. Übergang: Bis längstens 31.07.2029 darf eine Einrichtung nach Anzeige beim
  Jugendamt und Information des Elternrats bei 1 : 6 bleiben – dann trägt der Träger ab 01.01.2027 6 ein. Der Hort-Schritt (1 : 21)
  ist noch nicht übernommen (Datum unklar).
- **Bayern ab 01.01.2027:** neue Fundstellen (Art. 18 BayKiBiG, Gewichte in § 21 AVBayKiBiG; Gesetz vom 28.07.2026,
  GVBl. S. 401), gleiche Werte. Die neu gefasste Anrechnung von Praktikanten und Auszubildenden (§ 16 AVBayKiBiG) ist
  nicht geprüft, deshalb „bitte prüfen“.
- **Brandenburg ab 01.01.2027:** Nach dem Gesetz sinkt der Krippenschlüssel auf 1 : 4; das MBJS hat am 24.08.2026
  mitgeteilt, dass es vorerst bei **1 : 4,25** bleibt. Hinterlegt ist 4,25, mit „bitte prüfen“ (eine Gesetzesänderung
  war bis 19.11.2026 nicht zu finden). Gilt das Gesetz doch, trägt der Träger ab 01.01.2027 4 ein. (Bis zum 19.11.2026 stand ab 2027
  der Wert 4.)
- **Saarland, Nordrhein-Westfalen (ab 01.08.2027), Thüringen:** Die Gesetze ändern sich ab 2027; neue Zahlen waren
  nicht sicher lesbar. Der Hinweis der Vorgabe sagt „Ab 2027 neue Regeln – Werte bitte prüfen“.

## 21. Codes (Urlaub, Krank …)

Die Codes für Abwesenheiten (Urlaub, Krank, Fortbildung …) gelten für **alle Einrichtungen**. Bezeichnung, Farbe und
Anrechnung ändert deshalb **nur der Träger** unter *Einstellungen → Dienstplan → Codes*. Die Leitung sieht die Codes dort nur zum
Lesen (mit dem Hinweis „Codes kann nur der Träger ändern.“).

Vor dem Speichern einer geänderten **Anrechnung** fragt die App nach („gilt auch für alle bereits eingetragenen Tage …
Trotzdem speichern?“). Bei **Schließtag** und **Fortbildung** sagt sie davor, was die Änderung bewirkt (so entschieden am
14.12.2026; eine Warnung, keine Sperre – ein Träger darf z. B. Fortbildungen nach ihrer Zeit zählen):

- **Schließtag**: Mit „Tagessoll“ bringt jeder Schließtag die Sollstunden des Tages. Mit „keine“ fehlen sie an jedem
  Schließtag, mit „tatsächliche Zeit“ steht er als „Schließtag (ganzer Tag)“ im Plan (er zählt dann wie ein ganzer
  Bürotag ebenfalls das Tagessoll). Empfohlen ist „Tagessoll“.
- **Fortbildung**: Mit „Tagessoll“ zählt eine Fortbildung das Tagessoll, mit dem Häkchen „Volle Dauer anrechnen“ ihre
  ganze Zeit. Mit einer anderen Anrechnung zählen alle Fortbildungen **ohne** dieses Häkchen anders: Mit „keine“
  bringt eine ganztägige Fortbildung keine Stunden. Am Schließtag zählt ohne Häkchen weiter dessen Tagessoll.
  Empfohlen ist „Tagessoll“.

Ein Kurs mit „Volle Dauer anrechnen“ zählt bei jeder Anrechnung beider Codes seine ganze Zeit (abzüglich Pause) – am
Schließtag statt dessen Tagessolls (Abschnitt „Fortbildung: volle Dauer anrechnen“).

**Überstundenfrei („ÜF“, violett)** steht direkt hinter Urlaub. Seine Anrechnung ist **„keine“**: ein ganzer Tag ÜF
schreibt nichts gut, das Stundenkonto sinkt also um die Sollstunden des Tages; Urlaubstage werden nicht genommen.
Ganze Tage ÜF trägst du wie Urlaub oder Krank ein: im **Dienstplan**, im **Jahreskalender** (Tag der Person anklicken,
„ÜF“ wählen; dort lässt es sich auch wieder entfernen) und in der **Zeiterfassung** (Menü des Tages). Es ersetzt dabei
wie Urlaub die übrigen Einträge des Tages. Eine Uhrzeit für ÜF gibst du nur im Dienstplan ein.

Für einen **halben Tag ÜF** gehören **der Dienst und die ÜF-Zeit in dieselbe Zelle**, z. B. bei 8 Sollstunden ein
Dienst 8:00–12:00 und dazu ÜF 12:00–16:00 (ÜF mit „Zum bestehenden Eintrag hinzufügen“ eintragen, dann auf den
ÜF-Eintrag klicken und die Zeit eingeben). Das Stundenkonto sinkt um das, was vom Tagessoll nicht gearbeitet ist –
im Beispiel genau die 4 ÜF-Stunden. Steht ÜF mit Uhrzeit allein in der
Zelle, fehlt auch der Rest des Tages: dann sinkt das Stundenkonto um die ganzen Sollstunden. Dienstzeit, die in der
ÜF-Zeit liegt, zählt nicht. In der Zeiterfassung gilt der Beginn bzw. das Ende der ÜF-Zeit als Dienstende bzw.
Dienstbeginn: wer zu Beginn des ÜF geht (oder am Ende eines ÜF am Morgen kommt), gilt nicht als „früher gegangen“ bzw.
„zu spät“. Urlaubsanträge für Überstundenfrei gibt es nur für ganze Tage.

Der Träger kann Bezeichnung, Farbe und Anrechnung wie bei den anderen Codes ändern; der Code selbst bleibt
Überstundenfrei (z. B. für Urlaubsanträge).

### Fortbildung: volle Dauer anrechnen

Eine **Fortbildung** zählt im Stundenkonto das **Tagessoll** – auch mit Uhrzeit. Bei einer **Fortbildung mit Uhrzeit**
gibt es im Fenster (beim Eintragen und beim Anklicken des Eintrags) das Häkchen **„Volle Dauer anrechnen“**: Dann zählt
die **ganze Zeit** der Fortbildung als Arbeitszeit statt des Tagessolls. Was über dem Tagessoll liegt, wird
**Überstunden** (Beispiel: Teilzeit mit 4 Sollstunden am Tag, Kurs 9:00–17:00 → 7:30 Stunden angerechnet, 3:30 Stunden
mehr im Stundenkonto). Die **Pause** wird immer abgezogen, nach derselben Regel wie bei Stempelzeiten (Arbeitszeitgesetz
§ 4): ohne eingetragene Pause die gesetzliche – über 6 Stunden 30 Minuten, über 9 Stunden 45 Minuten –, mit einer
eingetragenen Pause diese, aber mindestens die gesetzliche. Das gilt gleich im Dienstplan, in der Vorschau und in der
Zeiterfassung, ob mit gestempelter oder automatischer Pause: Ein Kurs 9:00–17:00 zählt immer 7:30. Steht am selben Tag
noch ein Dienst, zählen beide (was sich überschneidet, einmal). In der Zeiterfassung zählt die Fortbildung **wie
gestempelt** (wie Arzt und
Homeoffice; Zeile „Fortbildung, volle Dauer (laut Plan) 9:00–17:00“), Stempel desselben Tages zählen dazu und gelten
nicht als „gestempelt an einem Abwesenheitstag“. Die Hinweise zum Arbeitszeitgesetz ändern sich nicht (Fortbildung mit
Uhrzeit zählt dort immer als Arbeit, Abschnitt 22). Im Dienstplan steht der Eintrag als „Fortbildung 9:00–17:00“ mit
einer kleinen Zeile **„(volle Dauer)“** darunter (auch im Ausdruck/PDF, am Tablet, in der Tagesliste am Handy und in
„Mein Dienstplan“; beim Zeigen mit der Maus „Volle Dauer angerechnet …“); im Änderungsprotokoll „Fortbildung
9:00–17:00 (volle Dauer)“. Das Häkchen ist Teil der Freigabe (ändert es sich, ist die Zelle „geändert“). Die
Pflichttermine setzen das Häkchen mit „Ganze Dauer als Arbeitszeit anrechnen“ selbst (Abschnitt 17). Bei Schule und
anderen Codes gibt es das Häkchen nicht. Das Häkchen gilt **unabhängig von der Anrechnung** des Codes „Fortbildung“
(auch bei „tatsächliche Zeit“ zählt dann die ganze Zeit abzüglich mindestens der gesetzlichen Pause, wie gestempelt).
Steht die Fortbildung neben einem **Schließtag** (ein Pflichttermin an einem Schließtag, Abschnitt 17 „Am Schließtag“),
zählt mit dem Häkchen die ganze Zeit statt des Tagessolls des Schließtags, ohne es das Tagessoll – nie beides; auch das
gilt bei jeder Anrechnung des Codes „Schließtag“. Am Schließtag zeigt die Zelle nur die Uhrzeit und darunter „(volle
Dauer)“; beim Zeigen mit der Maus steht „Fortbildung an einem Schließtag (volle Dauer)“.

### Kinder der Mitarbeitenden, „Kind krank“ und Kinderkrankentage

- **Kinder:** In der Personalakte (Reiter „Stammdaten“, Abschnitt **„Kinder“**) stehen die Kinder einer Person mit
  Geburtsdatum, freiwilligem Vornamen und „Kind mit Behinderung, auf Hilfe angewiesen“, dazu **„alleinerziehend“**. Es
  gelten dieselben Rechte wie für Anschrift und Kontakt: Sehen mit dem Recht „Anschrift und Kontakt“, Ändern zusätzlich
  mit „Mitarbeiter pflegen“. „Bearbeiten“ öffnet das Formular, gespeichert wird der ganze Abschnitt auf einmal.
- **Pflegeversicherung:** In „Lohn und Steuer“ stehen darunter, nur zum Lesen, **„Elterneigenschaft: ja/nein“** und
  **„Kinder unter 25 Jahren“** (Stand heute) für den Kinderlosenzuschlag und den Beitragsabschlag ab dem 2. Kind.
- **„Kind krank“** ist ein Code direkt hinter Krank. Er schreibt wie Krank das Tagessoll gut (keine Minusstunden) und
  hat keine Uhrzeit. Im Dienstplan fragt ein kleines Fenster **„Welches Kind?“** (freiwillig; nur bei einer Person und
  nur für alle, die die Kinder sehen dürfen). Angeboten werden die Kinder, die am ersten gewählten Tag unter 12 sind oder eine
  Behinderung haben. Im Jahreskalender erscheint „Kind krank“ wie Krank; Kollegen sehen es dort nicht. Im Kalender und
  in der Zeiterfassung lässt es sich wie Krank eintragen und entfernen (dort ohne Kind).
- **Kinderkrankentage (§ 45 SGB V):** Die Werte stehen unter *Einstellungen → Mitarbeitende → Kinderkrankentage* und gelten
  für alle Einrichtungen; nur der Träger ändert sie, die Leitung sieht sie nur.
  - **Ohne eigene Werte gilt für jedes Jahr sein gesetzlicher Wert:** bis 2026 15 pro Kind, höchstens 35, alleinerziehend
    30 pro Kind, höchstens 70 (§ 45 Abs. 2a SGB V, nur für 2026 – vorher 2024 und 2025 ebenso); **ab 2027** wieder 10 pro
    Kind, höchstens 25, alleinerziehend 20 pro Kind, höchstens 50 (§ 45 Abs. 2 SGB V). Die Jahre vor 2024 rechnet die App
    wie 2024. So bleibt 2026 bei 15/35, während 2027 mit 10/25 gezählt wird.
  - **Eigene Werte** („Speichern“) gelten für **alle Jahre**, auch die vergangenen und die kommenden: Wer in 2027 10/25
    speichert, senkt damit auch den Anspruch für 2026 nachträglich. Gespeichert wird nur mit „Speichern“ – beim Update
    hat die App nichts gespeichert, ohne Eingabe gelten also die gesetzlichen Werte. Sind Werte von 2026 gespeichert
    (15 oder 35, alleinerziehend 30 oder 70), steht – schon in 2026 – der Hinweis „Diese Werte gelten gesetzlich nur bis
    2026: Ab 2027 gelten wieder 10 / 25 Tage (alleinerziehend 20 / 50). …“. **„Gesetzliche Werte verwenden“** löscht die
    eigenen Werte; danach gilt wieder für jedes Jahr sein gesetzlicher Wert (für 2026 also weiter 15/35).
  - Der Hinweis „Bitte prüfen, ob diese Werte für das Jahr noch gelten (Krankenkasse/Lohnabrechnung).“ bleibt: Verlängert
    der Bundestag die höheren Werte für 2027 doch noch, trägt der Träger sie als eigene Werte ein.
  - Tage, an denen ein Elternteil mit dem Kind im Krankenhaus aufgenommen ist (§ 45 Abs. 1a), und Tage für ein
    unheilbar krankes Kind (§ 45 Abs. 4) sind nicht begrenzt. Die App kann sie nicht von anderen „Kind krank“-Tagen
    unterscheiden und zählt sie mit; der Hinweis im Dienstplan kann dann zu früh kommen. Das steht auch in den
    Einstellungen.
  - Quelle: § 45 SGB V (gesetze-im-internet.de, gelesen 19.11.2026); Stand 19.11.2026, eine Verlängerung für 2027 war
    nicht beschlossen.
  - Es zählen die Kinder, die an mindestens einem Tag des Jahres unter 12 sind, und Kinder mit Behinderung, die auf
    Hilfe angewiesen sind. Anspruch = Tage pro Kind × Zahl der Kinder, aber höchstens der Höchstwert.
  - Genommen sind die **Arbeitstage** der Person mit „Kind krank“ im Jahr, geplante und vergangene.
  - Unter „Zeiten & Urlaub“ steht „Kinderkrankentage ‹Jahr›: ‹genommen› von ‹Anspruch› genommen“, nur wenn die Person
    solche Kinder hat oder Tage genommen hat, und nur mit dem Recht für die Krankheitstage („Mitarbeiter pflegen“).
  - Sind es mehr Tage als der Anspruch, zeigt der Dienstplan am letzten „Kind krank“-Tag des Monats die Warnung
    „‹Name›: ‹n› Kinderkrankentage – Anspruch ‹m› (§ 45 SGB V)“. Wer den Dienstplan bearbeitet, aber die Kinder nicht sehen
    darf, liest nur „‹Name›: Kinderkrankentage über dem Anspruch (§ 45 SGB V)“; wer die Krankheitstage nicht sehen darf,
    bekommt den Hinweis gar nicht (für diese Person ist der Tag nur „abwesend“). Eintragen wird nie verhindert.

### Sonderurlaub mit Begründung

Beim Eintragen von **Sonderurlaub** (im Dienstplan und unter „Abwesenheit eintragen“) gibt es das Feld **„Begründung“**:
eine Auswahl der üblichen Gründe nach TVöD § 29 mit den üblichen Tagen (z. B. „Umzug aus dienstlichem Grund (1 Tag)“)
oder „Sonstiges“ mit Freitext (höchstens 200 Zeichen). Ein Freitext geht bei jedem Grund.

- **Wer die Begründung sieht:** die Leitung und der Träger (genauer: wer das Recht für die Krankheitstage hat, Baustein
  „Mitarbeiter pflegen“) unter „Zeiten & Urlaub“ bei **„Sonderurlaub ‹Jahr›: ‹n› Tage“**, und die Person selbst unter
  „Mein Urlaub“. Der Dienstplan, das Tablet und die Kollegen sehen nur „Sonderurlaub“.
- **Ändern:** Denselben Zeitraum mit einer Begründung noch einmal eintragen – dann bekommen die Tage die neue Begründung.
  Mit **„Bearbeiten“** lassen sich Zeitraum und Begründung ändern (eine leere Begründung lässt die bisherige stehen).
  Entfernen geht wie bisher mit „Entfernen“.
- **Löschen:** Die Begründungen gehen mit den persönlichen Daten (Kategorie „Sofort“), die Sonderurlaubstage bleiben für
  das Stundenkonto bei den Zeitdaten.

### BEM (Betriebliches Eingliederungsmanagement, § 167 Abs. 2 SGB IX)

Wer innerhalb eines Jahres **länger als 6 Wochen ununterbrochen oder wiederholt arbeitsunfähig oder teilweise
arbeitsunfähig** war, muss ein BEM angeboten bekommen. Die App zählt mit, erinnert und hält das BEM fest.

> **Gesetzesstand:** § 167 Abs. 2 SGB IX in der Fassung seit **30.07.2026** (Art. 2b des Gesetzes vom 24.07.2026,
> BGBl. 2026 I Nr. 228; Quelle: gesetze-im-internet.de, geprüft 19.11.2026). Neu ist „oder teilweise
> arbeitsunfähig“. Die **teilweise Arbeitsunfähigkeit** (Teil-Krankschreibung zu 25/50/75 %) gibt es aber erst ab
> **01.01.2028**. Bis dahin zählt die App wie bisher nur „Krank“. Spätestens zum 01.01.2028 braucht es einen eigenen
> Abwesenheitscode „Teil-AU“, der beim Zählen mitzählt (ob ein Teil-AU-Tag als ganzer Tag zählt, sagt das Gesetz
> nicht – bitte dann fachlich klären). Die Einladung (Standardtext) nennt den Anlass mit „ununterbrochen oder
> wiederholt arbeitsunfähig“; ein eigener Einladungstext sollte das ebenfalls tun.

**Gesundheitsdaten:** Alles hier sehen nur, wer das Recht für die Krankheitstage hat (Baustein „Mitarbeiter pflegen“, also Leitung und Träger) – nie die Person selbst (es gibt keine
„Meins“-Ansicht), nie Kollegen, nie das Tablet. Das eigene BEM sieht niemand auf seiner eigenen Seite: Das BEM einer
Leitung führt der Träger. Der Server prüft das bei jeder Anfrage.

- **Zählen:** Arbeitstage mit **„Krank“** im Zeitraum **heute − 365 Tage + 1 bis heute**, wie auf der Seite
  „Krankheitstage“: nur Arbeitstage der Person (ihre Wochentage, ohne Feiertage). **„Kind krank“** zählt nicht (keine
  eigene Arbeitsunfähigkeit), **„Im Dienst erkrankt“** auch nicht (der Tag ist dort kein Krankheitstag; ab dem Folgetag
  zählt „Krank“, wenn er eingetragen ist).
- **Grenze:** mehr als 6 Wochen = mehr als **6 × Arbeitstage pro Woche** der heute gültigen Wochenstunden (5 Tage → 30,
  4 → 24, 3 → 18; halbe Werte werden aufgerundet).
- **Neu zählen:** Nach einem BEM, das abgeschlossen, abgelehnt oder unbeantwortet beendet wurde, zählen nur noch die
  Tage **nach** diesem Ende.
- **Erinnerung** im Kasten „Erinnerungen“: „BEM anbieten: ‹Name› war in den letzten 12 Monaten ‹n› Arbeitstage krank
  (mehr als 6 Wochen, § 167 SGB IX)“ mit „zum BEM“. Sie kommt, solange die Grenze überschritten ist und kein BEM läuft,
  und nur für Personen, die heute beschäftigt sind. Läuft ein BEM, erinnert die App, solange es wartet:
  „BEM-Einladung für ‹Name› noch nicht verschickt“ (7 Tage nach „BEM einleiten“ ohne „Verschickt am“) und
  „BEM ‹Name›: Antwortfrist abgelaufen – Antwort eintragen“ (ab dem Tag nach dem Antwortdatum, solange keine Antwort
  eingetragen ist).
- **Seite der Person, Reiter „Gesundheit“, Abschnitt „BEM“:** oben „Krankheitstage letzte 12 Monate: ‹n› von ‹Grenze›“
  (gelb ab 80 %, rot darüber). Darunter:
  - **„BEM einleiten“** legt ein BEM an (Stand „eingeladen“). **„Einladung drucken“** öffnet den Brief (A4 hoch, Drucken
    oder PDF): Briefkopf mit Name, Träger, Anschrift und Telefon der Einrichtung (*Einstellungen → Einrichtung →
    Kontakt*), Name und Anschrift der Person (nur wenn gespeichert und wer druckt „Anschrift und Kontakt“ sehen darf,
    sonst leere Zeilen), Ort und Datum, der Text, eine Ansprechperson für Fragen mit Telefon (die Leitung aus Kontakt,
    sonst wer druckt), Grußformel mit Unterschriftszeile und ein Rückantwort-Abschnitt („Ich nehme teil / Ich nehme
    nicht teil“, Unterschrift). Das Datum des Briefs ist „Verschickt am“, solange das nicht eingetragen ist der heutige
    Tag; die Antwort wird bis 14 Tage danach erbeten.
  - **„Verschickt am“**, danach die **Antwort** (angenommen / abgelehnt / keine Antwort, mit Datum). Abgelehnt und keine
    Antwort beenden das BEM; es bleibt als Nachweis mit seinem Stand in der Liste. Weil danach neu gezählt wird, gehen
    beide nur, wenn das Angebot belegt ist: erst „Verschickt am“, und „keine Antwort“ erst ab dem Antwortdatum. Eine
    (mündliche) Zustimmung lässt der Server auch vorher zu.
  - Vor der Zustimmung nur **Notizen** (keine Gesundheitsdaten); nach „angenommen“ auch **Gespräche** (Datum, Beteiligte,
    Notizen) und **Maßnahmen** (Datum, Text, geplant / umgesetzt / verworfen); **„Abschließen“** mit Datum.
    „Zustimmung widerrufen“ (mit „Widerrufen am“) beendet das BEM als „abgelehnt“.
  - Nach einem Widerruf bzw. einer Ablehnung bietet das frühere BEM **„Gesprächsnotizen löschen“** an (mit Rückfrage):
    Beteiligte und Texte aller Gespräche, Maßnahmen und Notizen werden gelöscht; Daten, Art, Stand der Maßnahmen und
    das BEM selbst (Einladung, Antwort, Ende) bleiben als Nachweis.
  - Ein versehentlich eingeleitetes BEM lässt sich löschen, solange die Einladung nicht verschickt ist. Danach ist das
    Angebot der Nachweis: dann bitte die Antwort eintragen (z. B. „keine Antwort“ nach Ablauf der Frist).
  - **Frühere BEM** stehen darunter, nur zum Lesen.
- **Text der Einladung:** *Einstellungen → Mitarbeitende → BEM-Einladung (Text)* (Leitung und Träger, je Einrichtung).
  Vorbelegt mit allem, worauf § 167 Abs. 2 SGB IX vorher hinzuweisen verlangt: Anlass, Ziel, Freiwilligkeit (jederzeit
  widerrufbar), Vertrauensperson eigener Wahl (Satz 2), mögliche Beteiligte (Betriebsärztin oder Betriebsarzt,
  Personalvertretung, Schwerbehindertenvertretung, Rehabilitationsträger bzw. Integrationsamt – nur mit Zustimmung),
  **Art und Umfang der Daten** (Zahl der Fehltage, Gesprächsnotizen, Maßnahmen; keine Diagnose nötig; Angaben zur
  Gesundheit nur, wenn die Person sie selbst mitteilen möchte), **wer sie sieht** (nur Leitung und Träger, mit Zustimmung
  die genannten Stellen), getrennte Aufbewahrung, Löschung und die Antwortbitte. Fehlen diese Hinweise, gilt das Angebot
  vor Gericht als nicht ordnungsgemäß (BAG 20.11.2014 – 2 AZR 755/13) – ein eigener Text muss sie also behalten.
  Platzhalter: ‹Name›, ‹Antwort bis› und ‹Jahre› (die Löschfrist der BEM-Unterlagen mit Einheit, z. B. „3 Jahre“ oder
  „1 Jahr“). Leer = Standardtext. Bitte den Text vor dem ersten Einsatz mit Personalvertretung bzw. Datenschutz
  abstimmen – auch den Satz „Ablehnung hat keine Nachteile“: Eine Ablehnung kann bei einer späteren krankheitsbedingten
  Kündigung trotzdem eine Rolle spielen.
- **Löschen:** Kategorie **„BEM-Unterlagen“** (voreingestellt 3 Jahre, *Mehr → Datenschutz & Löschen → Fristen*), ab
  dem Ende jedes BEM, auch bei Mitarbeitern, die noch da sind; ein laufendes BEM einer ausgeschiedenen Person zählt ab
  dem Austritt. Die Zeile „‹Name› – BEM-Unterlagen (BEM beendet am ‹Datum› – Person noch beschäftigt)“ steht unter
  **Mehr → Datenschutz & Löschen**; gelöscht werden dabei nur die BEM, deren Frist abgelaufen ist (ein laufendes bleibt). Nichts
  wird automatisch gelöscht. Der Mitarbeiter-Eintrag einer ausgeschiedenen Person wird erst löschbar, wenn auch ihre
  BEM-Unterlagen gelöscht sind. „Endgültig löschen“ löscht alle BEM der Person mit. Eine Löschfristen-Seite, die vor dem
  Update geöffnet war, speichert ohne die BEM-Jahre – dann bleiben die gespeicherten.
- Ein BEM zieht mit der Person in eine andere Einrichtung um (es gehört zur Person, nicht zur Einrichtung).

**Datenbank (Migration 0092):** neue Tabellen „bem_processes“ und „bem_steps“ (gehen mit der Person), die Spalte
„facilities.bem_invitation_text“ (leer = Standardtext) und „retention_settings.bem_years“ (3).

**Hinweis zur Datenbank (Migration 0086):** Die Migration 0086 („Kinder der Mitarbeiter“) wurde nach 0087 gespeichert.
Ihr Zeitstempel liegt deshalb zwischen 0087 und 0088, damit eine Datenbank, die 0087 schon hatte, 0086 noch nachholt.
Eine Datenbank, die 0088 vor 0086 bekommen hätte (nur aus einem unfertigen Zwischenstand möglich), würde 0086 überspringen:
dann fehlen die Tabelle „employee_children“ und die Spalte „entries.employee_child_id“. Aus dem gespeicherten Stand der
Versionsverwaltung kann das nicht passieren.

## 22. Warnungen im Dienstplan (am Datum)

Leitung und Träger sehen die **Warnungen** eines Tages an einem Dreieck **direkt neben dem Datum** (in der Datumsspalte,
die beim Waagerecht-Scrollen stehen bleibt; früher stand es in einer eigenen Spalte ganz rechts). Rot: mindestens eine
Warnung ist offen; grau: alle sind zur Kenntnis genommen; kein Dreieck: keine Warnung. Ein Klick (Tippen) öffnet die
Warnungen des Tages. Auch im Plan-Bearbeiten am Tablet. In der Druckansicht steht nur das Dreieck ohne Klick; auf Papier
wird es nicht gedruckt. Mitarbeiter sehen keine Warnungen. (Die frühere Liste rechts neben dem Plan gibt es nicht mehr.)

- **Markierungen im Plan:** Ein Tag ohne Eintrag ist rot hinterlegt, fehlende Sollzeit steht als „noch … bis zum
  Tagessoll“ in der Zelle; der Tooltip einer Zelle nennt ihre Warnungen.
- **„Zur Kenntnis genommen“** (Haken an der Warnung) gilt für die ganze Einrichtung. Gespeichert wird, wer es wann gemacht
  hat. Die Warnung bleibt grau stehen, mit **„zurücknehmen“**. Ändert sich an der Warnung etwas (z. B. andere Zahlen,
  andere fehlende Zeit, anderer Zeitraum), erscheint sie wieder. Die Markierungen in den Zellen bleiben.
- **„Immer ausblenden…“** (an jeder Warnung neben dem Haken) blendet eine wiederkehrende Warnung **dauerhaft** aus. Im
  Dialog wählt man:
  - bei einer Warnung zu einer Person (Kein Eintrag, Tagessoll nicht erreicht, Ausstempeln vergessen, keine Stempelzeit,
    gestempelt ohne Dienst, gestempelt trotz Abwesenheit): **für diese Person an allen Tagen** oder **nur an diesem
    Wochentag** (z. B. „Kein Eintrag – Anna, freitags“);
  - bei einer Warnung zur Einrichtung oder Gruppe (Pflichtdienst, Besetzung zur Öffnung/Schließung): immer **dieser
    Wochentag** mit der Gruppe bzw. dem Pflichtdienst (z. B. „Pflichtdienst Mäuse – Frühdienst, montags“);
  - freiwillig **„Bis zum …“** (der letzte Tag, an dem ausgeblendet wird; frühestens heute); leer = ohne Ende.

  **Nur solange es nicht schlechter wird:** Bei Pflichtdienst und Besetzung zur Öffnung/Schließung merkt sich die Regel
  die Zahlen beim Ausblenden (z. B. „1 von 2“). Sind später weniger Kräfte da oder fehlen mehr (z. B. „0 von 2“, oder der
  Pflichtdienst verlangt jetzt 3), erscheint die Warnung wieder – mit dem Hinweis **„trotz Regel angezeigt – schlechter
  als beim Ausblenden“**. In der Regel steht genau, was sie prüft, z. B. „…, solange höchstens 1 fehlt und mindestens 1
  da ist“. Die Zahlen nimmt der Server immer aus der Warnung, wie sie gerade im Plan steht (nicht aus der Anfrage); gibt
  es die Warnung inzwischen nicht mehr, wird die Regel nicht gespeichert (Hinweis: Seite neu laden).

  Passende Warnungen verschwinden aus dem Dreieck und aus den Markierungen der Zellen. Im geöffneten Tag und unter dem
  Plan steht klein **„n Warnungen durch Regeln ausgeblendet“**; ein Klick zeigt sie grau, jeweils mit ihrer Regel und
  **„Regel bearbeiten…“**. Hat ein Tag nur ausgeblendete Warnungen, steht neben dem Datum statt des Dreiecks ein kleines
  graues Auge (für Screenreader „n ausgeblendete Warnungen“); es öffnet dieselbe Liste.
- **Noch einmal „Immer ausblenden…“** an einer Warnung, zu der es schon eine Regel gibt (weil sie abgelaufen ist oder die
  Warnung schlechter geworden ist), legt keine zweite Regel an und überschreibt nichts unbemerkt: Der Dialog öffnet
  **„Regel bearbeiten“** mit der bestehenden Regel, wer sie wann angelegt (und zuletzt geändert) hat. Ändern lassen sich
  „Bis zum“ und bei einer Person „alle Tage / nur dieser Wochentag“; Speichern übernimmt bei schlechteren Zahlen diese
  (eine Regel blendet danach nie weniger aus als vorher). „Bis zum“ steht dabei immer auf dem gespeicherten Datum, auch
  bei einer abgelaufenen Regel – dann ein neues Datum wählen; ohne Ende wird sie nur, wenn man das Feld bewusst leert.
  Dort gibt es auch **„Regel löschen“**. Legen zwei Personen
  gleichzeitig dieselbe Regel an, bekommt die zweite den Hinweis, die Seite neu zu laden.
- **Gesetzliche Hinweise lassen sich nicht ausblenden:** Arbeitszeitgesetz (10 Stunden, 6 Stunden am Stück, 11 Stunden
  Ruhezeit, gesetzliche Pause, auch aus den Stempelzeiten), Mutterschutz (auch „Arbeitszeitgrenze überschritten“),
  Jugendarbeitsschutz (auch „Geburtsjahr/Geburtstag fehlt“), der **Personalschlüssel** (die Mindestbesetzung nach
  Landesrecht, z. B. Mindestpersonalschlüssel nach KiTaG/KiTaVO Baden-Württemberg – davon hängt die Betriebserlaubnis ab)
  und Kinderkrankentage (§ 45 SGB V). Ebenso Hinweise, die eine Änderung im Plan verlangen (z. B. „Dienst während
  längerer Abwesenheit“). Der Dialog erklärt das; dort gibt es nur den Haken für den einzelnen Tag. Der Server lehnt
  solche Regeln ab. (Regeln zum Personalschlüssel und Pflichtdienst-/Besetzungsregeln ohne gemerkte Zahlen aus der
  ersten Fassung wurden beim Update entfernt.)
- **Rechte:** Regeln anlegen, bearbeiten und löschen darf, wer den Dienstplan bearbeiten darf (wie beim Haken), auch im
  Plan-Bearbeiten am Tablet (über „Regel bearbeiten…“). Die Liste in den Einstellungen gibt es am Tablet nicht. Regeln
  gelten je Einrichtung.
- **Einstellungen → Dienstplan → Ausgeblendete Warnungen** listet alle Regeln der Einrichtung (Regel, bis wann, wer sie
  wann angelegt und zuletzt geändert hat; abgelaufene grau) mit **„Löschen“** – danach erscheinen die Warnungen wieder.
  Wird die Person, die Gruppe oder der Pflichtdienst gelöscht, gehen ihre Regeln mit. Eine Regel zu einer Person gehört
  zu deren Zeitdaten (Löschfristen) wie die „Zur Kenntnis genommen“.
- **Freigeben und Benachrichtigungen** ändern sich durch Regeln nicht – wie beim Haken: Warnungen halten keine Freigabe
  auf und lösen keine Benachrichtigung aus. Die Zeiterfassungsseite und der Vorlagen-Editor zeigen ihre Hinweise weiter
  ohne Regeln, und die Vorschläge zum Auffüllen des Tagessolls (beim Markieren einer Zelle) kommen auch bei einer
  ausgeblendeten Warnung „Tagessoll nicht erreicht“.

### Arbeitszeitgesetz: höchstens 10 Stunden am Tag, 6 Stunden am Stück, 11 Stunden Ruhezeit (nur Hinweise)

Die App weist darauf hin, verhindert aber nichts: Speichern, Freigeben und Stempeln gehen weiter.

- **Höchstens 10 Stunden am Tag (§ 3 ArbZG):** Sind für eine Person an einem Tag mehr als 10 Stunden Arbeit geplant,
  steht in den Hinweisen des Tages z. B. „Anna: 10:45 Std. geplant – erlaubt sind höchstens 10 Std. (§ 3 ArbZG)“.
  Genau 10:00 Stunden sind erlaubt. Gezählt werden Dienste, Sonderdienste, VZ, Büro, Arzt und Homeoffice, ohne Pausen
  und ohne die Zeit von „Überstundenfrei“; was sich überschneidet, zählt einmal. **Fortbildung und Schule mit Uhrzeit**
  zählen hier auch als Arbeitszeit (nach dem Arbeitszeitgesetz sind sie es) – im Stundenkonto zählen sie weiter das
  Tagessoll (eine Fortbildung mit „volle Dauer anrechnen“ ihre ganze Zeit ohne Pause, Abschnitt 21; die Hinweise hier
  bleiben gleich). Urlaub, Krank, Feiertag, Schließtag und ganze Tage ohne Uhrzeit (z. B. „Büro (ganzer Tag)“, Fortbildung
  ohne Uhrzeit) zählen hier keine Stunden. Ein Aushilfstag in einer anderen Einrichtung zählt mit.
- **11 Stunden Ruhezeit (§ 5 ArbZG):** Zwischen dem Ende der letzten Arbeit eines Tages und dem Beginn der ersten
  Arbeit am nächsten Tag müssen mindestens 11 Stunden liegen. Sonst steht am späteren Tag z. B. „Anna: nur 9:00 Std.
  Ruhezeit zwischen 22:00 (Mo) und 7:00 (Di) – mindestens 11 Std. (§ 5 ArbZG)“. Einträge ohne Uhrzeit zählen dafür
  nicht. Arzt, Homeoffice sowie Fortbildung und Schule mit Uhrzeit zählen als Arbeit. Am Monatsersten wird mit dem
  letzten Tag des Vormonats verglichen.
- **Nicht länger als 6 Stunden ohne Pause (§ 4 Satz 3 ArbZG):** Ist für eine Person mehr als 6 Stunden am Stück Arbeit
  geplant, ohne dass eine Pause dazwischen liegt, steht z. B. „Anna: 6:30 Std. ohne Pause geplant – länger als 6 Std. am
  Stück nur mit Ruhepause (§ 4 ArbZG, Pausen ab 15 Min.)“. Genau 6:00 Stunden sind erlaubt. Als Pause zählt – wie bei der
  Pausenlänge (§ 4 Satz 2) – nur eine Unterbrechung von **mindestens 15 Minuten**: die Pause eines Dienstes, eine
  zusätzliche Pause oder eine Lücke zwischen zwei Einträgen. Gezählt wird nur die Arbeit (Dienste, Sonderdienste, VZ,
  Büro, Arzt, Homeoffice), **nicht Schule und Fortbildung** – deren Pausen stehen nicht im Plan (ein Schultag 8:00–14:30
  gibt also keinen Hinweis); sie unterbrechen die Arbeit wie eine Pause.
  Für **unter 18-Jährige** gilt an diesen Tagen stattdessen die strengere Regel des Jugendarbeitsschutzes (höchstens
  4:30 Std. am Stück, § 11 JArbSchG) – sie bekommen nicht beide Hinweise. Der Hinweis kommt nur aus dem Dienstplan; für
  gestempelte Tage gibt es weiter „gesetzliche Pause nicht eingehalten“. Stand der Regel: 19.11.2026 (ArbZG, zuletzt
  geändert 23.10.2024; eine Reform ist nicht in Kraft).
- **Auch am Wochenende und an Feiertagen** wird geprüft, nur für eigene Mitarbeiter (Aushilfen aus einer anderen
  Einrichtung prüft deren Einrichtung).
- **Zeiterfassung:** Für vergangene Tage ab „Zeiterfassung ab“ prüft die App dasselbe mit den gestempelten Zeiten
  (dazu Homeoffice und Arzt, bei automatischer Pause ohne die abgezogene Pause): „Anna: 10:30 Std. gearbeitet – mehr
  als 10 Std. (§ 3 ArbZG)“ bzw. die Ruhezeit wie oben. Diese Hinweise stehen in der Zeiterfassung und in den Hinweisen
  des Tages im Dienstplan – nur für Leitung und Träger. Hat ein vergangener Tag Stempelzeiten, zählen nur sie: Der
  Dienstplan zeigt für diesen Tag dann nicht zusätzlich den Hinweis aus den geplanten Zeiten. Ein Tag vor
  „Zeiterfassung ab“ wird nicht verglichen. Tage mit Urlaub, Krank usw. oder „Im Dienst erkrankt“ bekommen keinen
  Hinweis aus Stempelzeiten (für sie gilt der Plan); das Gehen an einem Tag mit „Im Dienst erkrankt“ zählt auch nicht für
  die Ruhezeit bis zum nächsten Tag. War am Vortag Fortbildung oder Schule mit Uhrzeit, zählt deren Ende.
- **Beim Eintragen:** Im Fenster für einen Sonderdienst, VZ, Büro oder Arzt und beim Ändern eines Eintrags steht unter
  Arbeitszeit und Pause „Mehr als 10 Std. an diesem Tag (§ 3 ArbZG)“, sobald es mit den übrigen Einträgen des Tages
  mehr als 10 Stunden wären.
- **„Zur Kenntnis genommen“** geht wie bei den anderen Hinweisen; ändern sich die Stunden oder Uhrzeiten, erscheint der
  Hinweis wieder.

### Mutterschutz (MuSchG)

Eine Schwangerschaft ist ein Gesundheitsdatum. Den Abschnitt **„Mutterschutz“** im Reiter „Gesundheit“ der
Seite einer Person sehen nur Leitung und Träger (Recht „Krankheitstage …“, `employees.sickness`), nie auf der eigenen
Seite: Den Mutterschutz einer Leitung trägt der Träger ein. Der Server prüft das bei jeder Anfrage; das Tablet und
Mitarbeiter kommen nicht heran.

- **Eintragen:** Bekanntgabe am (der Tag, an dem die Mitarbeiterin es mitgeteilt hat), voraussichtlicher
  Entbindungstermin, später der Tag der Entbindung, „12 Wochen“ (Früh- oder Mehrlingsgeburt, Behinderung des Kindes),
  freiwillig „Stillzeit bis“, die Tage der Meldung an die Aufsichtsbehörde (§ 27) und der Gefährdungsbeurteilung (§ 10),
  ein Beschäftigungsverbot (keines, teilweise, vollständig; von, bis, Notiz), eine **Fehlgeburt** (Tag,
  Schwangerschaftswoche, „verzichtet“) und „Beendet am“ (z. B. wenn die Mitarbeiterin ausscheidet). Daten in der Zukunft
  gehen nicht für Bekanntgabe, Entbindung, Fehlgeburt, Meldung und Gefährdungsbeurteilung; der Tag der Entbindung muss
  zum Termin passen (höchstens 26 Wochen davor, 9 Wochen danach – fängt Tippfehler im Jahr ab).
- **Schutzfristen (§ 3):** vor der Entbindung 6 Wochen (42 Tage) vor dem voraussichtlichen Termin bis zum Tag vor der
  Entbindung (bei späterer Geburt entsprechend länger); nach der Entbindung der Tag der Entbindung und 8 Wochen danach
  (Termin + 56 Tage, mit der Frist davor 99 Tage), mit Häkchen 12 Wochen (+ 84 Tage). Kommt das Kind früher, werden die
  nicht genommenen Tage der Frist vor der Entbindung hinten angehängt (§ 3 Abs. 2 Satz 3) – das Ende bleibt dann gleich.
  Die App zeigt beide Fristen beim Eintrag an.
- **Fehlgeburt (§ 3 Abs. 5, seit 1. Juni 2025):** ab der 13. Schwangerschaftswoche 2 Wochen, ab der 17. Woche 6 Wochen,
  ab der 20. Woche 8 Wochen Schutzfrist ab dem Tag der Fehlgeburt (vor der 13. Woche keine). Ab der 24. Woche gilt eine
  Totgeburt als Entbindung: dann den Tag der Entbindung eintragen (volle Schutzfrist nach der Entbindung); als Fehlgeburt
  nimmt die App höchstens die 23. Woche an. Die Mitarbeiterin darf
  ausdrücklich erklären, dass sie arbeiten möchte: dann „verzichtet“ ankreuzen – es gibt keine Schutzfrist, eingetragene
  Tage werden entfernt. Mit der Fehlgeburt endet die Schwangerschaft: Hinweise gelten bis zum Tag davor bzw. bis zum Ende
  dieser Frist.
- **Codes:** „Mutterschutz“ und „Beschäftigungsverbot“ stehen direkt hinter „Kind krank“. Beide sind ganze Tage, die wie
  Krank das Tagessoll gutschreiben (keine Minusstunden), zählen nicht als Anwesenheit und nicht als Urlaub. Bestehende
  Datenbanken bekommen die Codes mit der Migration 0093.
- **Wer die Codes sieht – „Alles Private als ‚abwesend‘“:** Krank, Kind krank, Mutterschutz und Beschäftigungsverbot
  sieht nur, wer die Krankheitstage sehen darf (`employees.sickness`, Leitung und Träger). Alle anderen – Mitarbeiter, die
  Gruppenleitung, wer nur „Dienstplan bearbeiten“ oder die Zeiterfassung hat – und **immer das Tablet** (außer beim
  „Dienstplan bearbeiten“ am Tablet: dort zählen die Rechte der aufschließenden Person, Abschnitt 8) sehen an diesen
  Tagen für alle vier dasselbe graue **„abwesend“** (ohne Notiz, ohne Kürzel): im Dienstplan (Entwurf und freigegebener
  Plan, auch beim Drucken und als PDF), in der Änderungsliste der Freigaben, im Jahreskalender (auch dem der Urlaubsplanenden)
  („abwesend“; die Legende nennt „Krank“ und „Mutterschutz / Beschäftigungsverbot“ nur, wenn solche Tage gezeigt werden),
  in der Zeiterfassung und in der Tagesübersicht. Die Markierung „Im Dienst erkrankt“ und der Hinweis zu den
  Kinderkrankentagen fehlen für sie; in der Zeiterfassung steht an einem solchen Tag nur „zählt nach Plan“ – derselbe
  Vermerk wie an jedem gestempelten Tag, der nach Plan zählt (z. B. ein ganzer Büro- oder Homeoffice-Tag). Der Server schickt ihnen weder den Code noch seinen Namen, so dass „abwesend“ nicht
  verrät, welcher Grund es ist. Wer selbst betroffen ist, sieht unter „Mein Dienstplan“ und im eigenen Jahreskalender die
  eigenen Einträge, wie sie sind. Die vier Codes werden diesen Personen nicht zum Eintragen angeboten, und sie können
  einen solchen Tag nicht ändern, überschreiben oder löschen („Diesen Tag kann nur ändern, wer die Krankheitstage sehen
  darf“).
  **„Krank melden“** ist die eine Ausnahme: Wer den Dienstplan bearbeiten darf, aber das Recht „Krankheitstage …“ nicht
  hat (z. B. die Gruppenleitung), bekommt im Dienstplan statt der vier Codes den Knopf „Krank melden“ (in der Leiste und
  im Zellmenü, nicht bei Aushilfen). Er trägt nach einer Rückfrage „Krank“ ein – auf leere Tage, auf Tage mit Diensten
  oder anderen Codes (die wie beim Eintragen von Krank ersetzt werden) und auf Tage, an denen die Person woanders aushilft.
  Danach steht dort auch für diese Person nur „abwesend“; ändern, löschen oder überschreiben kann den Tag – auch den
  selbst gemeldeten – nur noch, wer das Recht hat. Kind krank, Mutterschutz und Beschäftigungsverbot kann sie nicht
  eintragen. Sind unter den ausgewählten Tagen schon Tage „abwesend“, bleiben genau diese unverändert, die übrigen werden
  eingetragen, und es erscheint der Hinweis „Einige Tage sind bereits als abwesend eingetragen und wurden nicht
  geändert.“ – ohne zu sagen, welche Tage oder warum (sie sieht sie ohnehin alle gleich als „abwesend“). Sind alle
  ausgewählten Tage schon „abwesend“, kommt die bekannte Meldung „Diesen Tag kann nur ändern …“. Alles andere (ein
  Dienst, Leeren, ein anderer Code) über eine Auswahl mit einem solchen Tag wird wie bisher ganz abgelehnt. Die
  Änderungsliste nach der Freigabe hält die Meldung wie jede andere Änderung fest; Leitung und Träger sehen dort und im
  Plan ganz normal „Krank“. Wer das Recht hat, trägt alle vier Codes wie bisher ein. In einer anderen Einrichtung, in
  der die Person aushilft, sieht man an einem solchen Tag wie an jedem anderen Tag ihrer eigenen Einrichtung nur „belegt“.
  Eine **Schließzeit** wird für alle
  eingetragen, ohne Fehlermeldung, lässt aber jeden Tag mit Krank, Kind krank, Mutterschutz oder Beschäftigungsverbot
  stehen: Während Krankheit und Schutzfrist wird kein Urlaub verbraucht (§ 9 BUrlG, § 24 MuSchG), und „abwesend“ bleibt für
  alle vier gleich. Wird jemand erst nach dem Anlegen der Schließzeit krank, wird der Tag wie bisher umgetragen. Die
  Seite „Krankheitstage“ und die BEM-Erinnerungen bleiben wie bisher. Stunden und Hinweise rechnet der Server immer mit
  den echten Einträgen.
  **Wochenvorlagen** nehmen die beiden Codes nie auf (Vorlagen sind für regelmäßige Dienste): „Woche als Vorlage
  speichern“ lässt sie für alle weg, der Vorlagen-Editor bietet sie nicht an und lehnt sie ab, und sollte eine alte
  Vorlage doch einen solchen Eintrag enthalten, wird er weder angezeigt noch beim Füllen einer Woche eingetragen.
- **„Schutzfristen eintragen“** (nur mit „Dienstplan bearbeiten“) trägt „Mutterschutz“ an den Arbeitstagen beider
  Fristen ein – wie „Abwesenheit eintragen“: Schließtage, Wochenenden, Feiertage und freie Tage nicht, Krank, die
  Fortbildung eines Pflichttermins, Fortbildung/Schule mit Uhrzeit u. Ä. bleiben stehen, ein eingetragenes
  Beschäftigungsverbot wird ohne Rückfrage ersetzt. **Dienste, Urlaub und ganztägige Fortbildung/Schule ohne Uhrzeit**
  (von Hand, z. B. über „Abwesenheit eintragen“) werden nur nach Rückfrage ersetzt; die Frage nennt die Urlaubstage, die **zurückgegeben** werden (Urlaub in der Schutzfrist bzw. im
  Beschäftigungsverbot geht nicht, § 24 MuSchG – Urlaub, Sonderurlaub und Überstundenfrei werden durch den Code ersetzt
  und zählen damit nicht mehr als genommen). Ein dazu genehmigter Urlaubsantrag bleibt als „genehmigt“ stehen – bitte
  der Mitarbeiterin Bescheid geben. Hat eine **Schließzeit** in den Fristen schon Urlaub gebucht (sie wurde vor dem
  Mutterschutz angelegt), fragt der Knopf zuerst in einem Fenster nach: **„Schließtage als Urlaub in der Schutzfrist
  entfernen“** ist angehakt – dann stehen an diesen Tagen statt des Urlaubs „Mutterschutz“ (bzw. beim
  Beschäftigungsverbot dieses), der Urlaub wird zurückgegeben. Schließtage im Modus „Schließtag“ bleiben. Ohne Haken
  bleibt der Urlaub und steht bei „Längere Abwesenheit“ als „bitte entfernen“.
- **Ändern sich danach die Angaben** (Tag der Entbindung, 12 Wochen, Termin, Fehlgeburt, Verbot, „Beendet am“), trägt
  die App beim Speichern nach – auch wenn die Tage gleich bleiben, z. B. bei einer früheren Geburt:
  - Tage, die nicht mehr in den Fristen liegen, verlieren ihren Eintrag (nur diesen Code);
  - neue Tage und alle freien Tage der Schutzfrist nach der Entbindung bekommen „Mutterschutz“;
  - **Dienste in der Schutzfrist nach der Entbindung** (z. B. Tage, an denen sie vor der erwarteten Geburt arbeiten
    wollte, die nach einer früheren Geburt jetzt danach liegen) werden nie stillschweigend übergangen: Die App meldet
    „‹n› Dienste liegen in der Schutzfrist nach der Entbindung … und müssen entfernt werden“ und bietet an, sie durch
    „Mutterschutz“ zu ersetzen; im Dienstplan steht an jedem dieser Tage ein Hinweis (siehe unten);
  - Dienste auf neuen Tagen **vor** der Entbindung und Urlaub auf neuen Tagen bleiben und werden mit dem Knopf genannt,
    der sie ersetzt („Schutzfristen eintragen“ bzw. „Beschäftigungsverbot eintragen“);
  - mit **„Beendet am“** werden die eingetragenen Tage danach entfernt (die App fragt vorher).
- **Ohne „Dienstplan bearbeiten“** (z. B. ein Träger-Recht ohne Planrecht) wird der Eintrag gespeichert, der Dienstplan
  aber nicht geändert: Die App sagt „Dienstplan muss noch angepasst werden“, der Eintrag zeigt es an, und wer beides
  darf, bekommt die Erinnerung „Dienstplan muss noch angepasst werden: Mutterschutz von ‹Name›“. „Schutzfristen
  eintragen“ holt das nach – auch das Entfernen von Tagen, die nicht mehr in den Fristen liegen.
- **Löschen eines Eintrags:** Die App fragt, ob auch die eingetragenen Tage aus dem Dienstplan entfernt werden sollen
  (nur die Codes Mutterschutz und Beschäftigungsverbot). Einen Eintrag, der Tage eingetragen hat, kann nur löschen, wer
  „Dienstplan bearbeiten“ darf – sonst blieben die Tage ohne Hinweis stehen. Die „zur Kenntnis genommenen“
  Hinweise des Eintrags gehen mit.
- **Vor der Entbindung** darf die Mitarbeiterin auf eigenen Wunsch arbeiten: Dann den Tag im Dienstplan einfach ändern
  (keine Warnung). Beim Nachtragen bleibt ein solcher Dienst stehen, solange der Tag vor der Entbindung liegt.
- **„Beschäftigungsverbot eintragen“** gibt es nur beim vollständigen Verbot: „Beschäftigungsverbot“ an den Arbeitstagen
  von „Verbot von“ bis „Verbot bis“, nie an Tagen der Schutzfristen (dort gilt Mutterschutz). Ohne „Verbot bis“ läuft es
  in der Schwangerschaft bis zum Tag vor der Schutzfrist, nach der Entbindung bis „Stillzeit bis“. Ein teilweises Verbot
  ist nur eine Notiz am Eintrag: Die Dienste werden kürzer oder anders geplant, im Dienstplan wird nichts eingetragen.
  Wird das Verbot geändert oder zurückgenommen, trägt die App wie oben nach.
- **Hinweise im Dienstplan (§§ 3–6):** von der Bekanntgabe bis zum Ende der Schutzfrist nach der Entbindung und in der
  Stillzeit (bis „Stillzeit bis“), nicht nach „Beendet am“, aus den geplanten Einträgen (Arbeitszeit wie bei den
  Arbeitszeitgesetz-Hinweisen):
  - **jede Arbeit in der Schutzfrist nach der Entbindung:** „‹Name›: Beschäftigungsverbot nach der Entbindung (§ 3
    MuSchG)“ (nach einer Fehlgeburt „Schutzfrist nach der Fehlgeburt (§ 3 Abs. 5 MuSchG)“) – an diesen Tagen statt der
    Stundenhinweise, denn es gilt keine Höchstgrenze, sondern ein Verbot;
  - **jede Arbeit an einem Tag eines vollständigen Beschäftigungsverbots:** „‹Name›: Dienst trotz Beschäftigungsverbot
    (§§ 13, 16 MuSchG)“;
  - mehr als 8:30 Std. an einem Tag, unter 18 Jahren (aus Geburtstag und Geburtsjahr) mehr als 8 Std.:
    „‹Name›: 9:00 Std. – in der Schwangerschaft höchstens 8,5 Std. (§ 4 MuSchG)“ (in der Stillzeit „in der Stillzeit“),
  - mehr als 90 Std. in einer Doppelwoche (unter 18: 80 Std.): „‹Name›: ‹h:mm› Std. in der Doppelwoche – höchstens
    90 Std. (§ 4 MuSchG)“, geprüft wird jede Doppelwoche ab einem Montag (nur Tage, an denen der Mutterschutz gilt), der
    Hinweis steht an ihrem letzten Tag,
  - Arbeit nach 20 Uhr oder vor 6 Uhr: „‹Name›: Arbeit nach 20 Uhr (§ 5 MuSchG)“ bzw. „… vor 6 Uhr …“,
  - Arbeit an Sonntagen und Feiertagen der Einrichtung: „‹Name›: Sonn-/Feiertagsarbeit (§ 6 MuSchG)“,
  - weniger als 11 Std. Ruhezeit nach dem Vortag: „‹Name›: nur ‹h:mm› Std. Ruhezeit (§ 4 MuSchG)“,
  - im Monatsdurchschnitt mehr als die vertragliche Wochenarbeitszeit: „‹Name›: Ø ‹h:mm› Std./Woche im ‹Monat› – mehr als
    vertraglich (§ 4 MuSchG)“, am letzten Tag des Monats, für den der Mutterschutz gilt. Verglichen werden die geplanten
    Stunden dieser Tage mit den vertraglichen Stunden derselben Tage (Wochenstunden ÷ 7 je Tag); Urlaub, Krank usw.
    zählen als 0 Stunden.

  Die Hinweise verhindern nichts und lassen sich wie die anderen „zur Kenntnis nehmen“ (das geht nur mit dem Recht).
  **Wer den Dienstplan bearbeitet, den Mutterschutz aber nicht sehen darf**, liest nur „‹Name›: Arbeitszeitgrenze
  überschritten“ – einmal je Person und Tag, ohne Regel und ohne Grund; die „zur Kenntnis genommenen“ Mutterschutz-
  Hinweise bekommt diese Person nicht geschickt. Ändern sich die geplanten Stunden des Tages, erscheint der neutrale
  Hinweis wieder. (Eine Leitung, die ihn so zur Kenntnis nimmt, erledigt damit nicht den Hinweis mit Grund und
  umgekehrt.) Die Zeiterfassung zeigt keine eigenen Mutterschutz-Hinweise; die Hinweise des Arbeitszeitgesetzes gelten
  daneben weiter.
- **Restrisiko:** Auch ohne Grund kann jemand Rückschlüsse ziehen – z. B. weil „Arbeitszeitgrenze überschritten“ nur bei
  einer Person und schon bei Dingen erscheint, die das Arbeitszeitgesetz erlaubt (8:45 Std., 20:15 Uhr, ein Sonntag),
  oder weil eine Kollegin über Wochen „abwesend“ ist. Auch „Im Dienst erkrankt“ hinterlässt Spuren: Im Dienstplan zählt
  ein solcher Tag nach Plan und wird nicht als abweichend markiert, in der Zeiterfassung fehlen an ihm Hinweise und die
  Markierung „früher gegangen“, und er trägt nur „zählt nach Plan“. Bei einem Dienst (kein ganzer Büro-Tag) mit wenigen
  gestempelten Stunden lässt das auf eine Krankheit schließen. Die App verrät den Grund nicht, kann solche Schlüsse aber
  nicht verhindern. Gib „Krankheitstage …“ deshalb nur Leitung und Träger. Datensicherungen enthalten alles.
- **Erinnerungen** (Box „Erinnerungen“, nur Leitung und Träger mit dem Recht, nicht am Tablet, nie zur eigenen Person,
  nicht für Ausgeschiedene): „Gefährdungsbeurteilung für ‹Name› erstellen/anpassen (§ 10 MuSchG)“ bis der Tag
  eingetragen ist (14 Tage nach der Bekanntgabe rot); „‹Name›: Meldung an die Aufsichtsbehörde (§ 27 MuSchG) –
  unverzüglich“ bis der Tag eingetragen ist (ab dem Tag nach der Bekanntgabe rot) – beide auch nach dem Ende des
  Mutterschutzes, bis sie erledigt sind; solange der Mutterschutz gilt, einmal je Eintrag „‹Name›: Beschäftigungsverbot
  prüfen (z. B. Immunität gegen Röteln, Ringelröteln, Windpocken, Zytomegalie)“ bis „Geprüft“ getippt oder ein Verbot
  (teilweise oder vollständig) eingetragen ist; und für wer auch den Dienstplan bearbeiten darf „Dienstplan muss noch
  angepasst werden …“ (siehe oben).
- **Urlaub (§ 24):** Schutzfristen und Beschäftigungsverbot kürzen den Urlaub nicht; die Codes zählen nicht als
  genommener Urlaub, und Urlaub in den Fristen wird beim Eintragen zurückgegeben (siehe oben). Am Eintrag steht
  „Resturlaub nach dem Mutterschutz bleibt erhalten (§ 24 MuSchG).“ Den Verfall von Resturlaub nach dem Mutterschutz
  rechnet die App nicht gesondert – bitte beim Verfallshinweis daran denken.
- **Löschfristen:** eigene Kategorie **„Mutterschutz-Unterlagen“** (Datenschutz & Löschen → Fristen, Vorgabe **2 Jahre**,
  vgl. § 27 Abs. 5 MuSchG): Ein Eintrag darf so viele Jahre nach seinem Ende gelöscht werden (Ende der Schutzfrist nach
  der Entbindung bzw. der Stillzeit oder „Beendet am“; bei einer Fehlgeburt das Ende ihrer Frist), **auch bei
  Mitarbeiterinnen, die noch da sind**; ein laufender Mutterschutz einer Ausgeschiedenen zählt ab dem Austritt. Die
  Einträge stehen unter Mehr → Datenschutz & Löschen („Mutterschutz beendet am …“); gelöscht werden nur die fälligen. Die Codes im
  Dienstplan gehen mit den Zeitdaten; „Endgültig löschen“ löscht alles sofort.

### Jugendarbeitsschutz (JArbSchG)

Für Mitarbeitende **unter 18** prüft die App den Dienstplan zusätzlich nach dem Jugendarbeitsschutzgesetz. Das Alter
rechnet sie aus dem **Geburtstag mit Jahr** (Stammdaten; das Jahr gehört zur Personalakte, „Anschrift, Kontakt und
Geburtsdatum“). Ab dem 18. Geburtstag gelten die Regeln nicht mehr (der Geburtstag selbst zählt schon; am 29. Februar
Geborene sind in einem Gemeinjahr ab dem 1. März 18). Ist nur das **Geburtsjahr** eingetragen, gelten die Regeln, solange
das Jahr höchstens 17 Jahre nach dem Geburtsjahr liegt (dann ist die Person sicher unter 18); im Jahr des 18. Geburtstags
weiß die App es nicht und prüft nichts, ab dem Jahr danach ist sie sicher 18. Ohne Geburtsjahr prüft sie nichts. Alles sind
**nur Hinweise**, nichts wird gesperrt, und das ist **keine Rechtsberatung**. Das Alter ist kein Gesundheitsdatum: Die
Hinweise sieht jeder, der den Dienstplan bearbeitet, wie die ArbZG-Hinweise – das Geburtsdatum steht in keinem Hinweis.
Wer die Pflichttermine sieht, kann an den Untersuchungen (siehe unten) erkennen, dass jemand unter 18 ist.

- **„Geburtsjahr fehlt – Jugendarbeitsschutz kann nicht geprüft werden“:** bei Auszubildenden, Studierenden
  (praxisintegriert), Berufspraktikanten und „keine pädagogische Kraft“ ohne Geburtsjahr. Ohne eingetragene Qualifikation
  oder bei Fachkräften, Ergänzungskräften und Haushaltskräften kommt er nicht.
- **„Geburtstag fehlt – Jugendarbeitsschutz kann nicht sicher geprüft werden“:** bei jedem (gleich welche Qualifikation)
  mit Geburtsjahr, aber ohne Geburtstag, im Jahr des 18. Geburtstags.
- Beide Hinweise stehen beim Mitarbeiter unter dem Geburtstag und einmal im Monat in den Hinweisen des Dienstplans (am
  ersten Arbeitstag des Monats, für den es zutrifft) – nur für alle, die das Geburtsjahr eintragen dürfen („Anschrift,
  Kontakt und Geburtsdatum“).
- **Arbeitszeit** zählt wie bei den ArbZG-Hinweisen: Dienste ohne Pausen und Überstundenfrei, Fortbildung mit Uhrzeit;
  Schule mit Uhrzeit zählt **mit ihren Pausen** (§ 9 Abs. 2: Unterrichtszeit einschließlich der Pausen). Ganztägige
  Abwesenheiten (Urlaub, Krank, Kind krank …) zählen nicht und verraten nichts.
- **Hinweise im Dienstplan** (jeweils mit „Zur Kenntnis genommen“, je Regel und Tag; ändert sich der Wert, erscheint der
  Hinweis wieder):
  - **8 Stunden am Tag (§ 8):** mehr als 8:00 Std. (Schule mitgerechnet) – „Lena: 8:30 Std. geplant – unter 18 höchstens
    8 Std. am Tag (§ 8 JArbSchG)“. Bis 8:30 Std. sind erlaubt, wenn ein anderer Werktag (Mo–Sa) derselben Woche mit Arbeit
    kürzer als 8 Std. ist (§ 8 Abs. 2a); ein freier Tag zählt dafür nicht.
  - **40 Stunden in der Woche (§ 8):** an dem Tag, an dem die Kalenderwoche (Mo–So) 40 Std. überschreitet, mit der Summe
    der Woche. Schule zählt mit (§ 9 Abs. 2): mit ihrer Unterrichtszeit samt Pausen; ein langer Berufsschultag (siehe
    unten) mit der **durchschnittlichen täglichen Arbeitszeit** aus dem Vertrag (Wochenstunden ÷ Arbeitstage pro Woche,
    z. B. 39 Std. an 5 Tagen → 7:48 Std.; ohne Wochenstunden 8 Std.), und zwar der freie lange Schultag der Woche (sonst
    der erste); ein Schultag ohne Uhrzeit ebenso.
  - **5 Tage in der Woche (§ 15):** am sechsten Tag mit Arbeit oder Schule.
  - **6 bis 20 Uhr (§ 14):** Arbeit vor 6:00 oder nach 20:00. Schule ist dabei keine Arbeit (auch Abendunterricht nicht).
  - **Samstag, Sonntag, Feiertag (§§ 16–18):** jede Arbeit an diesen Tagen (Feiertage der Einrichtung) – nur ein
    Hinweis, weil es Ausnahmen gibt (eine Kita ist kein Heim im Sinne von § 16 Abs. 2 / § 17 Abs. 2). Schule an einem
    Samstag gibt keinen Hinweis.
  - **24. und 31. Dezember (§ 18 Abs. 1):** Arbeit nach 14:00 – „Lena: Arbeit bis 16:00 Uhr am 24.12. – unter 18 nicht
    nach 14 Uhr (§ 18 JArbSchG)“.
  - **12 Stunden Freizeit (§ 13):** zwischen dem Ende der Arbeit (oder Schule) des Vortags und dem Beginn am Tag.
  - **Pausen (§ 11):** bei mehr als 4:30 Std. Arbeit mindestens 30 Min., bei mehr als 6 Std. mindestens 60 Min.; es zählen
    nur Pausen ab 15 Min. (Pause des Dienstes, zusätzliche Pausen, Lücken zwischen Diensten), und höchstens 4:30 Std.
    am Stück ohne Pause (kürzere Unterbrechungen zählen mit). Es zählen die **im Dienstplan eingetragenen** Pausen – das
    Gesetz will sie im Voraus festgelegt; der automatische Pausenabzug der Zeiterfassung zählt dafür nicht. Die Schulzeit
    bleibt bei den Pausen außen vor (die Pausen der Schule regelt die Schule).
  - **Berufsschule (§ 9):** Ein Tag mit „Schule“ und **mehr als fünf Unterrichtsstunden**, also mindestens 6 × 45 = 270 Min.
    Unterricht (Zeit des Eintrags ohne seine Pause), oder ohne Uhrzeit gilt als **langer Berufsschultag**. Ein solcher Tag
    je Woche muss frei von Arbeit sein: Hat jeder lange Schultag der Woche einen Dienst, steht ein Hinweis am ersten davon;
    ist einer frei, darf an den anderen nach der Schule gearbeitet werden. Beginnt der Unterricht **vor 9:00**, darf vorher
    nicht gearbeitet werden: Dienst vor dem Unterricht gibt einen Hinweis. Beginnt er um 9:00 oder später, ist Arbeit davor
    erlaubt.
- **Nicht geprüft** werden: die Lage der Pausen (§ 11 Abs. 2: frühestens eine Stunde nach Beginn, spätestens eine Stunde
  vor Ende), die Schichtzeit von höchstens 10 Std. einschließlich der Pausen (§ 12, z. B. geteilter Dienst 7–11 und
  15–19 Uhr), Blockunterricht (§ 9 Abs. 1 Nr. 3) und die engeren Grenzen für Kinder unter 15 und für Vollzeitschulpflichtige,
  etwa im Schülerpraktikum (§§ 5, 7: höchstens 7 Std. am Tag und 35 Std. in der Woche) – die App rechnet für alle unter 18
  mit 8/40 Std. Die Bescheinigungen der Untersuchungen prüft sie nicht auf ihr Datum (§ 32: höchstens 14 Monate vor
  Beginn; § 33: höchstens drei Monate alt).
- **Mindesturlaub (§ 19):** Unter „Zeiten & Urlaub“ → Urlaubsanspruch steht neben dem gesetzlichen Mindesturlaub „für
  Jugendliche mindestens ‹n› Tage“ (nur wer das Geburtsjahr sehen darf). Maßgeblich ist das Alter **am 1. Januar** des
  Jahres: unter 16 → 30, unter 17 → 27, unter 18 → 25 Werktage bei einer 6-Tage-Woche, umgerechnet mit **Werktage ×
  Arbeitstage pro Woche ÷ 6**, aufgerundet auf halbe Tage (5-Tage-Woche: 25, 22,5, 21). Mit dem Geburtsjahr allein gilt
  das Alter Jahr − Geburtsjahr − 1 (wer am 1. Januar geboren ist, wäre ein Jahr älter); im Jahr des 18. Geburtstags gibt es
  dann keinen Hinweis. Die Arbeitstage und die Zwölftel bei Eintritt oder Austritt im Jahr wie beim gesetzlichen
  Mindesturlaub (§ 19 Abs. 4 verweist auf das BUrlG). Liegt der Anspruch darunter, erscheint gelb „Unter dem Mindesturlaub
  für Jugendliche (§ 19 JArbSchG): ‹n› Tage“ (statt des allgemeinen Hinweises).
- **Untersuchungen (§§ 32, 33):** zwei vorgegebene Pflichttermine, **„Erstuntersuchung (§ 32 JArbSchG)“** (fällig bis zum
  Beginn der Beschäftigung) und **„Nachuntersuchung (§ 33 JArbSchG)“** (fällig ein Jahr danach). Beginn ist „beschäftigt
  seit“ (Vertragsangaben), sonst der erste Wochenstunden-Eintrag. Sie gelten nur, wenn die Person an diesem Tag unter 18
  ist und es heute noch ist (wer 18 wird, bevor das Jahr um ist, braucht keine Nachuntersuchung; nach dem 18. Geburtstag
  ist nichts mehr nachzuholen). Dann stehen sie beim Mitarbeiter unter „Pflichttermine“ und in der Spalte
  „Pflichttermine“ der Mitarbeiterliste wie die anderen Arten: die Erstuntersuchung „bald fällig“ zwei Monate vorher, die
  Nachuntersuchung **neun Monate nach Beginn** (dann soll der Arbeitgeber an sie erinnern, § 33 Abs. 1), „überfällig“ ab
  dem Fälligkeitstag; die Erstuntersuchung zeigt die Liste schon vor dem ersten Arbeitstag. Ein Eintrag erledigt die Art
  und bleibt sichtbar, auch nach dem 18. Geburtstag. In den Einstellungen lassen sich beide umbenennen, aber nicht löschen;
  eine Wiederholung gibt es nicht (das Gesetz legt die Fälligkeit fest). Ältere Datenbanken bekommen sie mit der
  Migration 0095 hinter den vorhandenen Arten jeder Einrichtung. **Nach dem Update** steht deshalb bei allen, die jetzt
  unter 18 sind, die Erstuntersuchung als überfällig, bis die vorhandene Bescheinigung eingetragen ist (Datum der
  Untersuchung unter „Pflichttermine“ → Eintragen).
- **Beschäftigungsverbot nach 14 Monaten (§ 33 Abs. 3):** Sind 14 Monate seit dem Beginn vergangen (Beginn 01.09.2025 →
  ab 01.11.2026), ist die Person noch unter 18 und ist keine Nachuntersuchung eingetragen, darf sie nicht
  weiterbeschäftigt werden. Dann steht beim Mitarbeiter über den Pflichtterminen rot **„Beschäftigungsverbot:
  Bescheinigung der Nachuntersuchung fehlt (§ 33 Abs. 3 JArbSchG)“** mit dem Datum, und im Dienstplan bekommt jeder Tag
  ab diesem Datum, an dem die Person Arbeit geplant hat, den Hinweis „‹Name›: Beschäftigungsverbot – Bescheinigung der
  Nachuntersuchung fehlt (§ 33 Abs. 3 JArbSchG)“ (wie die anderen Jugendarbeitsschutz-Hinweise,
  „Zur Kenntnis genommen“ möglich). Ein Eintrag der Nachuntersuchung beendet den Hinweis. Grenze: Das Gesetz zählt ab
  der **ersten Beschäftigung überhaupt** (auch bei einem früheren Arbeitgeber; nach § 36 legt die Person dann die
  vorhandenen Bescheinigungen vor) – die App zählt ab „beschäftigt seit“ bzw. dem ersten Wochenstunden-Eintrag. Trage
  bei einem Wechsel von einem anderen Arbeitgeber deshalb die vorhandene Nachuntersuchung ein. Die 14 Monate enden
  nach § 188 Abs. 2/3 BGB mit dem Tag vor dem gleichen Monatstag; gibt es den nicht, mit dem Monatsletzten (Beginn
  31.12.2025 → Verbot ab 01.03.2027). Ein Eintrag der Nachuntersuchung zählt auch, wenn er aus einer früheren
  Einrichtung der Person stammt. Stand der Regel: 19.11.2026 (JArbSchG, zuletzt geändert 23.10.2024).
- **Wer den Hinweis im Dienstplan sieht:** alle, die den Dienstplan bearbeiten dürfen – wie die anderen
  Jugendarbeitsschutz-Hinweise, auch ohne das Recht, die Pflichttermine zu sehen. Bewusst so: Das Alter gilt hier nicht
  als besonders schützenswert, und wer plant, muss wissen, dass die Person nicht eingeplant werden darf. Der Hinweis
  verrät damit, dass die Nachuntersuchung fehlt (kein Befund, keine Gesundheitsangabe).

## 23. Menü

- **Einrichtung wechseln (Träger):** Nach dem Wechsel bleibt die App auf derselben Seite, jetzt für die neue Einrichtung.
  Warst du auf einer einzelnen Person, einem Kind, einer Kasse, einer Teamsitzung oder einer Gruppe, landest du auf der
  Liste dieses Bereichs (die gibt es in der anderen Einrichtung nicht).
- **Einstellungen einer anderen Einrichtung (Träger):** Oben in den *Einstellungen* wählst du bei **„Einstellungen für“**
  eine andere Einrichtung, ohne oben in der App zu wechseln. Alle Bereiche der Einstellungen (Öffnungszeiten, Gruppen,
  Dienste, Tablet, Kinder, Erinnerungen, Mitarbeitende …) zeigen und ändern dann diese Einrichtung; ein gelber Hinweis sagt,
  welche, und dass oben die bisherige Einrichtung eingestellt bleibt. Die Auswahl gilt, solange du in den Einstellungen
  bleibst; verlässt du sie (oder lädst die Seite neu), gilt wieder die oben eingestellte Einrichtung. Bleibst du nach der
  Frage zu ungespeicherten Änderungen auf der Seite, bleibt auch die Auswahl. Was für alle Einrichtungen gilt (Liste der
  Einrichtungen, Codes, Urlaubsanträge an/aus, Löschfrist, Datensicherung), bleibt davon unberührt. In „Was noch fehlt“ sind Einträge, die zu Seiten außerhalb der Einstellungen führen
  (z. B. eine Person oder ein Kind), dann kein Link: Wechsle dafür oben die Einrichtung. Ungespeicherte Änderungen fragt
  die App vor dem Wechsel ab; auf der Seite einer Gruppe geht es zurück zur Gruppenliste. Die Leitung hat diese Auswahl
  nicht.
- **Einstellungen → Einrichtung: eine Karte je Einrichtung.** Unter **Einrichtungen** steht jede Einrichtung als eigene
  Karte mit Kopfzeile (Haus-Symbol, Name · Bundesland · Zahl der Gruppen). Ein Klick auf die Kopfzeile klappt die Karte
  auf oder zu. Ohne eigene Wahl ist nur die Einrichtung aufgeklappt, die bei „Einstellungen für“ gewählt ist (markiert
  mit **„gewählt“**). Welche Karten offen sind, merkt sich das Gerät.
  - **Aushilfe zwischen Einrichtungen nur mit Freigabe des Trägers:** In jeder Karte steht **„Gegenseitige Aushilfe
    mit:“** mit einem Haken je anderer Einrichtung. Ein Haken gilt für beide Einrichtungen (er erscheint auch in der Karte
    der anderen). Am Anfang ist keine Freigabe gesetzt; Aushilfe zwischen den Gruppen einer Einrichtung braucht keine.
    - Ohne Freigabe bietet der Dienstplan unter „Aushilfe hinzufügen“ niemanden aus der anderen Einrichtung an, und der
      Server lehnt jede neue Aushilfe ab („Aushilfe aus ‹Kita› ist nicht freigegeben.“): Aushilfe-Spalte, Dienst in einer
      Aushilfe-Spalte, Ändern eines solchen Dienstes. Beim **Verwerfen** (Zurücksetzen auf die Freigabe des Plans) bleiben
      solche Aushilfe-Tage, wie sie sind; die anderen markierten Tage werden zurückgesetzt, und ein Hinweis nennt die
      Einrichtung. Bekommt ein Dienst neue Zeiten, behalten solche Aushilfe-Dienste ihre alten (sie zählen als übersprungen).
    - Schon geplante Aushilfen ohne Freigabe (auch die von vor dieser Version) bleiben im Dienstplan, die Stunden zählen
      weiter. Die Spalte ist mit **„nicht freigegeben“** markiert, und die Aushilfe gibt dort keinen Zugriff: Sie steht
      nicht auf dem Tablet der anderen Einrichtung, sieht dort keine Kinder und stempelt dort nicht, und ihre Bestätigungen
      unter „Wissen“ erscheinen nicht in der Übersicht der anderen Einrichtung (dort nur Aushilfen aus freigegebenen
      Einrichtungen, die im letzten Jahr oder später dort geplant waren). Oben über den Karten nennt ein Hinweis dem Träger
      die Einrichtungen, zwischen denen es **künftige Aushilfstage ohne Freigabe** gibt (ab heute), mit der Zahl der Tage;
      vergangene zählen nicht, der Hinweis verschwindet also von selbst, wenn keine mehr geplant sind.
    - Nimmt der Träger einen Haken weg und sind ab heute noch Aushilfen geplant, nennt die App sie (Datum, Person,
      Einrichtung) und fragt nach; sie bleiben dann wie oben beschrieben.
    - Die Leitung sieht in ihrer Karte, mit welchen Einrichtungen ihre Einrichtung freigegeben ist, ändern kann sie das nicht.
  - **In jeder Karte:** **Stammdaten** (Name, Bundesland, Höchstzahl Kinder, Speichern), **Gruppen** (eine kurze Liste:
    ein Tipp auf eine Gruppe öffnet ihre Seite – bei einer anderen Einrichtung wird „Einstellungen für“ vorher auf diese
    umgestellt –, darunter **„Gruppe anlegen“**) und
    **Kontakt** (Anschrift, Website, Träger, Leitung, Telefonnummern und E-Mail-Adressen) mit je eigenem Speichern. So
    pflegt der Träger den Kontakt jeder Einrichtung, ohne bei „Einstellungen für“ zu wechseln. Den früheren eigenen
    Abschnitt „Kontakt“ gibt es nicht mehr.
  - **Betreuungsformen und Kosten** (freigegeben 2026-12-28; vorher zwei Abschnitte unter *Einstellungen → Kinder*): in
    jeder Karte der Teil **„Betreuungsformen und Kosten“** dieser Einrichtung – die **Betreuungsformen** (Name,
    gebuchtes Zeitfenster, Tage pro Woche; anlegen, ändern, löschen, solange kein Kind sie hat), ihre **Preise** (gilt ab,
    Elternbeitrag/Monat, Verpflegung/Monat, „Verpflegung im Beitrag enthalten“) und die Regel **„Eintritts- und
    Austrittsmonat“** (voller Monat / ab dem 15. halber Monat / tagesgenau), siehe „Betreuungskosten-Bescheinigung“.
    - **Wer:** Wer das Recht **„Einstellungen der Einrichtung“** hat (voreingestellt die Leitung), ändert das nur in der
      Karte der **eigenen** Einrichtung (der Rest der Karte bleibt für die Leitung zum Lesen); der **Träger** in der Karte
      **jeder** Einrichtung (ohne „Einstellungen für“ umzustellen). Ohne dieses Recht und am Tablet nicht. Die Routen nennen die Einrichtung in der Adresse (`/api/facilities/‹id›/care-types…`,
      `/api/facilities/‹id›/care-fees…`, settings.facility): eine andere Einrichtung als die eigene nur mit
      settings.otherFacility (Träger; 404 für eine, die es nicht gibt), sonst 403 – auch mit der Kopfzeile
      „Einstellungen für“. Betreuungsformen und Preise einer anderen Einrichtung sind über die Adresse der eigenen nicht
      erreichbar (404). Die Kinderakte wählt die Betreuungsform wie bisher aus der Liste der Einrichtung, in der man
      arbeitet (`GET /api/care-types`).
    - *Einstellungen → Kinder* beginnt mit einem Hinweis „Betreuungsformen und Kosten legst du bei der Einrichtung an.“
      und dem Knopf **„Zur Einrichtung“**. Er, die Suche der Einstellungen (Betreuungsform, Elternbeitrag, Kosten,
      Platzkosten, Essensgeld, Eintrittsmonat …) und alte Links auf die früheren Abschnitte (`#section-care-types`,
      `#section-care-fees`) öffnen *Einstellungen → Einrichtung* bei der Karte der gewählten Einrichtung, aufgeklappt
      an diesem Teil (`#facility-care`). Die Daten waren schon je Einrichtung gespeichert; es gab nichts umzuziehen.
  - **Einrichtung anlegen:** Name und Bundesland; danach öffnet sich die Karte der neuen Einrichtung beim **Kontakt**,
    um Anschrift und Telefon gleich einzutragen.
  - **Die Leitung** sieht nur die Karte ihrer Einrichtung, darin den Kontakt zum Lesen („Diese Angaben pflegt der
    Träger.“) und ändert dort nur „Betreuungsformen und Kosten“ (wie jeder mit dem Recht „Einstellungen der
    Einrichtung“); andere Einrichtungen sind für sie nicht
    abrufbar.
  - **Darunter** steht die Überschrift **„Einstellungen für ‹Einrichtung›“**: Die folgenden Abschnitte (Öffnungszeiten,
    Tablet) gelten für die bei „Einstellungen für“ gewählte Einrichtung; Löschfristen und Datensicherung stehen auf
    *Mehr → Datenschutz & Löschen* (siehe Abschnitt 15).
- **Gruppen an einer Stelle:** Alles zu einer Gruppe – Name, „für Schulkinder“, Farbe, Plätze, Altersgrenzen,
  Gruppenart, eigene Öffnungszeiten, Entwicklungsdoku, „Darf zusätzlich lesen“ und **„Gruppe löschen“** – steht nur auf
  der Seite der Gruppe (*Einstellungen → Gruppen → Gruppe antippen*). Neue Gruppen legt der Träger unter
  *Einstellungen → Gruppen* (unter der Liste) oder in der Karte der Einrichtung an. Umbenennen und Löschen nur der Träger;
  die Leitung sieht den Namen.
- **Bereiche der Einstellungen:** Einrichtung, Gruppen, Dienstplan (Dienste, Wochenvorlagen, Codes,
  Besetzungsregeln), Zeiterfassung, Kinder und **Mitarbeitende** (früher „Personal“: Personalschlüssel,
  Pflichtdokumente, **Pflichttermine**, **Urlaubsanträge**, **Urlaub zählen**, **Resturlaub-Verfall** – die vier
  kamen aus „Dienstplan“ –, Kinderkrankentage, BEM-Einladung, Elternzeit). Lange Bereiche beginnen mit einer Reihe
  **Sprungmarken** zu ihren Abschnitten. Einstellungen, die für **alle Einrichtungen** gelten (Codes, Urlaubsanträge
  an/aus, Kinderkrankentage, Löschfrist für abgemeldete Kinder, Datensicherung, Rechte und Rollen), tragen das graue
  Zeichen **„gilt für alle Einrichtungen“**. Die Abschnitte, die jemand sieht, aber nicht ändern darf (Codes, Urlaub
  zählen, Kinderkrankentage; „Elternzeit im Dienstplan“ für wen die Vertragsangaben nur ansehen darf), stehen am Ende
  des Bereichs in einer Zeile **„Diese Einstellungen pflegt der Träger: …“**, die man zum Lesen aufklappen kann.
- **Leitung und Träger** sehen oben immer: **Dienstplan**, **Zeiterfassung**, **Mitarbeitende** (mit der Zahl
  überfälliger Unterschriften), **Kinder**, **Kalender & Urlaub** (Jahreskalender mit der Urlaubsplanung, bei
  Planenden mit der Zahl offener Anträge; früher zwei Menüpunkte „Urlaubsplanung“ und „Kalender“), **Teamsitzungen**, **Notizen** (die Leitung nur, solange „Notizen: lesen“ für sie an
  ist, Abschnitt 28) und **Dokumente** (Vorlagen und Wissen, mit
  der Zahl der Einträge zum Bestätigen). Seltener Gebrauchtes liegt unter **Mehr**: **Kontakte** (die Leitung nur,
  solange „Kontakte: ansehen“ für sie an ist, Abschnitt 28),
  **Kasse**, **Hygieneplan** (wer „Hygieneplan bearbeiten“ hat, Abschnitt 36), **Benutzer & Rechte**, **Einstellungen** und (nur der Träger) **Datenschutz & Löschen** und
  **Zugriffsprotokoll** (Abschnitt 34); wer
  „Bewerbungen & Hospitationen“ sehen darf, aber nicht die Liste der Mitarbeitenden, findet sie ebenfalls dort.
  **Passwort ändern** und **Abmelden** stehen bei jedem am Ende des Menüs. Unter **Passwort ändern** setzt oder
  löscht, wer mit einem Mitarbeiter verknüpft ist, auch die eigene Tablet-PIN („Meine Tablet-PIN“, Abschnitt 15).
  Daneben steht **Anmeldung & Geräte**: der zweite Anmeldeschritt, die Wiederherstellungs-Codes und „Auf allen anderen
  Geräten abmelden“ (Abschnitt 35; nicht am Tablet).
  Unter **Mehr** steht über „Passwort ändern“ außerdem das **Handbuch** (nur Leitung und Träger, siehe unten
  „Handbuch und Anleitung“); wer mit einem Mitarbeiter verknüpft ist, findet unter **Meins** zuletzt die **Anleitung**.
  Hat der Träger eine Adresse für seine Datenschutzhinweise eingetragen (Abschnitt 8, „Datenschutzhinweise und
  Vorlagen“), steht dort außerdem **Datenschutzhinweise** (öffnet die Seite des Trägers in einem neuen Tab) – unter
  **Mehr**, ohne „Mehr“ unter **Meins**, auf dem Handy in der Leiste, am Tablet auf der Startseite und vor der Anmeldung
  auf der Anmeldeseite.
  - **Alle Anträge und Urlaube** und **Schließzeiten** sind Reiter von **Kalender & Urlaub**; **Krankheitstage**, **Bewerbungen & Hospitationen**,
    **Unterschriften** (früher unter „Dokumente“) und **Unfälle** der Mitarbeitenden Reiter von **Mitarbeitende**; die
    **Unfälle** der Kinder ein Reiter von **Kinder** (Bereich „Kinder“) – beide Unfall-Reiter ersetzen den früheren
    Eintrag „Unfälle“ unter **Mehr**; **Benutzer** und **Rechte und Rollen** (nur Träger) sind die zwei Reiter von
    **Benutzer & Rechte**. Alte Lesezeichen (`/admin/leave-planning`, `/admin/closures`, `/admin/sick-days`,
    `/admin/rights`, `/documents?tab=signatures`, `/admin/accidents`) führen automatisch zum passenden Reiter.
  - **Offen für dich**: Wer einen eigenen Mitarbeiter-Eintrag hat, sieht oben auf **Mein Dienstplan** einen Kasten mit
    dem, was für die Person selbst wartet. Leitung und Träger haben auf der Seite **Dienstplan** dafür keinen Kasten,
    sondern in der Kopfzeile den Knopf **„Offen (n)“**, der dieselbe Liste seitlich öffnet (n zählt alles zusammen, was
    die Zeilen zählen). Die Liste nennt jeweils mit Zahl und Link: ungelesene Änderungen am eigenen Dienstplan, Dokumente
    zu unterschreiben (davon überfällige; eine Einarbeitungs-Checkliste, bei der ein Schritt wartet, zählt als eines), Einträge „Gelesen und verstanden“, Selbstbeurteilungen zum Ausfüllen, der
    Hinweis zum Resturlaub, Rückmeldungen zu eigenen Urlaubsanträgen (der letzten 14 Tage; sobald die Person danach „Mein
    Urlaub“ geöffnet hat, verschwindet die Rückmeldung – sie steht dort dann ganz oben) und überfällige Pflichttermine
    (ein noch nie eingetragener zählt erst nach den ersten 4 Wochen der Beschäftigung). Dazu für die Zuständigen der
    Einrichtung: **Urlaubsanträge zu entscheiden** (wer Urlaub plant und genehmigt), **überfällige Unterschriften** bei
    Mitarbeitenden und was seit dem letzten Öffnen von Mitarbeitende → Unterschriften **unterschrieben zurück** bzw.
    **abgelehnt** ist (der letzten 14 Tage; wer Unterschriften anfordert), Pflichttermine mit noch nicht bestätigter Teilnahme (Leitung,
    Träger) und jeder Tag, an dem jemand **an einem Urlaubstag gestempelt** hat, bis er zurückgegeben oder zur Kenntnis
    genommen ist (Leitung, Träger; siehe Abschnitt 18). Ist nichts offen, fehlt der Kasten. Er steht nur im aktuellen Monat (blättert man in einen anderen Monat,
    fehlt er). **Auf dem Handy** ist der Kasten nur eine Zeile, z. B. „Offen für dich: 6 Dinge zu erledigen ›“;
    Antippen klappt die Liste auf. Die Zahl am Knopf **„Menü (n)“** auf dem Handy ist genau diese Zahl – sie zählt also
    alles, was wartet. Noch offen: Aufgaben aus Infogesprächen und Hospitationen erscheinen dort (noch) nicht.
  - Wer nur das Recht für Schließzeiten hat (ohne den Jahreskalender zu bearbeiten), findet **Schließzeiten** weiter
    direkt unter **Mehr**.
  - Wer als Leitung oder Träger auch einen eigenen Mitarbeiter-Eintrag hat, findet unter **Meins** „Mein Dienstplan“,
    „Zu unterschreiben“, „Mein Urlaub“, „Meine Pflichttermine“, „Meine Notfallkontakte“, „Meine Gespräche“ und
    „Meine Unfälle“; die Zahl
    ungelesener Änderungen und offener Unterschriften steht an **Meins**, die ungelesenen Änderungen auch an
    „Mein Dienstplan“.
  - „Mehr“ und „Meins“ sind hervorgehoben, wenn man gerade auf einer ihrer Seiten ist. Der eigene Benutzername steht auf
    breiten Bildschirmen rechts; auf kleineren Laptops ist **Abmelden** nur ein Symbol, der Name erscheint beim Zeigen
    darauf.
- **Mitarbeitende** (Rolle Mitarbeiter) sehen oben **Mein Dienstplan** (mit der
  Zahl ungelesener Änderungen), **Dienstplan**, **Kalender**, **Teamsitzungen** und **Notizen** (nur solange der Schalter
  „Notizen: lesen“ für sie an ist, Abschnitt 28); unter **Meins** liegen
  „Zu unterschreiben“, „Mein Urlaub“, „Meine Pflichttermine“, „Meine Notfallkontakte“ (nur mit eigenem
  Mitarbeiter-Eintrag), „Meine Gespräche“, „Meine Unfälle“, „Dokumente“ (Zum
  Ausdrucken und Wissen, siehe Abschnitt 19) und „Kontakte“ (nur wenn es Kontakte für Mitarbeitende gibt und der
  Schalter „Kontakte: ansehen“ für sie an ist, Abschnitt 28), dazu
  „Bewerbungen & Hospitationen“, wenn der Träger das Recht dafür gegeben hat. „Zu unterschreiben“, „Meine Unfälle“,
  „Dokumente“ und „Kontakte“ gibt es nur mit einem Konto, das mit einem Mitarbeiter-Eintrag verknüpft ist. Die Zahlen
  von „Zu unterschreiben“ und „Dokumente“ (Einträge „Gelesen und verstanden“) stehen auch an **Meins** und am Knopf
  **Menü** auf dem Handy.
- Die **Gruppenleitung** hat mit „Kinder“ im eigenen Konto den Aufbau von Leitung und Träger (eigene Seiten unter
  **Meins**), mit den Einträgen, die ihre Rechte erlauben.
- **Lange Hinweise** zeigen nur ihren ersten Satz; den Rest (Einzelheiten, gesetzliche Grundlagen) öffnet
  **„Mehr erfahren“** darunter, **„Weniger anzeigen“** klappt ihn wieder zu. Kurze Erklärungen stehen hinter dem
  kleinen **ⓘ** (am Computer beim Zeigen darauf, auf Handy und Tablet beim Antippen).
- **Auf dem Handy** ist die Kopfzeile nur eine Zeile: Name der App, Einrichtung und der Knopf **Menü** (mit der Zahl
  aus „Offen für dich“: ungelesene Änderungen, zu entscheidende Urlaubsanträge, überfällige und zurückgekommene Unterschriften und die
  eigenen offenen Sachen – siehe oben). Er öffnet eine Leiste mit allen Einträgen, gruppiert wie oben, dazu
  Benutzername, **Handbuch** bzw. **Anleitung**, **Passwort ändern**, **Anmeldung & Geräte** und **Abmelden**. Ein Tipp auf einen Eintrag öffnet
  die Seite und schließt die Leiste.
- **Am Tablet** ist die Startseite der einzige Weg zu allem; auf jeder anderen Seite stehen oben links **„← Zurück“**
  (vorige Seite, sonst Startseite) und **Start** (siehe Abschnitt 8, „Kinder am Tablet“). Die Kacheln, nach Häufigkeit:
  **Stempeln** und **Kinder** (groß), dann **Dokumente** (Vorlagen und Wissen), **Zu unterschreiben**, **Notizen**,
  **Dienstplan**, **Teamsitzungen**, **Kontakte** (nur wenn es Kontakte für Mitarbeitende gibt) und **Dienstplan drucken**.
  Alles passt auf ein 10-Zoll-Tablet ohne Blättern.

### Handbuch und Anleitung

- **Handbuch** (*Mehr → Handbuch*, nur Leitung und Träger, nicht am Tablet): eine Anleitung Schritt für Schritt, nach
  Aufgaben geordnet (Erste Schritte, Dienstplan, Urlaub und Abwesenheiten, Zeiterfassung, Kinder, Dokumente und Team,
  Termine, Rechte und Tablet, Datenschutz). Links das Inhaltsverzeichnis mit Sprungmarken (auf dem Handy zum Aufklappen
  oben), oben eine Suche über den ganzen Text (findet „ß“ auch als „ss“, Umlaute auch ohne Punkte), **„Ganzes Handbuch
  drucken / als PDF“** und je Kapitel **„Kapitel drucken“** (Druckseite `/print/handbook/<Kapitel>` bzw. `alle`, mit
  „Jetzt drucken“ und „PDF herunterladen“ wie die anderen Ausdrucke). Am Ende führt **„So sieht es für Mitarbeitende
  aus“** zur Anleitung.
- **Anleitung** (*Meins → Anleitung*, für jedes Konto mit verknüpftem Mitarbeiter, nicht am Tablet): die kurze
  Anleitung für Mitarbeitende – Anmelden und Passwort mit „Meine Tablet-PIN“, Menü am Handy, „Mein Dienstplan“ mit
  „Heute“ und Stempeln, „Offen für dich“, Urlaub beantragen, Pflichttermine und Notfallkontakte, Zu unterschreiben,
  „Gelesen und verstanden“, Team-Dienstplan und Kalender, Teamsitzungen/Notizen/Kontakte (falls freigeschaltet) und
  Unfall melden.
- **„?“ an wichtigen Seiten:** Dienstplan, Dienstplanvorlagen (Liste und Editor), Pflichtdienste, Kalender & Urlaub
  (Reiter „Kalender“: wer Urlaub plant „Urlaubsanträge entscheiden“, wer nur den Kalender bearbeitet „Termin eintragen“,
  wer nur die Urlaubsübersicht hat „Urlaubsanspruch“; Reiter „Alle Anträge und Urlaube“), Schließzeiten, Zeiterfassung, Kinderakte und Rechte und Rollen haben neben dem Titel ein kleines **?**. Es öffnet in
  einem neuen Tab das passende Kapitel des Handbuchs (Leitung und Träger); auf „Dienstplan“, „Mein Dienstplan“ und „Mein
  Urlaub“ führt es Mitarbeitende zum passenden Teil der Anleitung. Am Tablet gibt es das „?“ nicht.
- **Wer die Seiten öffnet** (auch über die Adresse und als PDF): das Handbuch mit seinen Ausdrucken nur Leitung und
  Träger, die Anleitung (auch ihr Ausdruck) jedes Konto mit verknüpftem Mitarbeiter sowie Leitung und Träger. Alle
  anderen landen auf der Startseite (egal wie die Adresse geschrieben ist, z. B. „/Handbook/“), das PDF lehnt der
  Server ab; das Tablet öffnet keine der Seiten. Die drei Seiten prüfen das zusätzlich selbst.
- **Pflege (für die Betreuung der App):** Die Texte stehen als Markdown in `content/handbuch/` (eine Datei je Kapitel,
  `mitarbeitende.md` für die Anleitung), die Reihenfolge in `app/utils/handbookContent.ts`. Erlaubt sind nur Überschriften
  (`#`, `##`, `###`), Absätze, Listen, **fett**, Links auf Sprungmarken (`#…`) oder Seiten der App (`/…`) und Hinweise
  (`>`, mit „**Tipp:**“, „**Achtung:**“ oder „**Nur Träger:**“); HTML erscheint als Text. **Neue oder geänderte
  Funktionen müssen auch im Handbuch (und, wenn sie Mitarbeitende betreffen, in der Anleitung) nachgetragen werden.** Der
  Test `tests/domain/handbook.test.ts` prüft, dass jede Datei im Inhaltsverzeichnis steht, jedes „?“ und jeder Link auf
  eine vorhandene Sprungmarke zeigt und die zitierten Menüwege („Einstellungen → Dienstplan → Pflichtdienste“) in der
  App existieren.

## 24. Zeiterfassung und Mein Dienstplan am Handy

- Auf schmalen Bildschirmen zeigen **Zeiterfassung** (Leitung/Träger) und **Mein Dienstplan** statt der breiten Tabelle eine
  **Karte je Tag**; am Computer bleibt die Tabelle.
- **Zeiterfassung:** oben in der Karte Datum, geplanter Dienst und rechts die Abweichung (orange bei größerer Abweichung).
  Darunter die gestempelten Zeiten zum Antippen und Ändern (zu spät rot, früher gegangen blau), „Zeitraum hinzufügen“ und
  der Mülleimer, dann Hinweise, Krankmeldung und Protokoll, ganz unten **Abwesenheit** und das Feld **Begründung**.
- **Mein Dienstplan:** Datum (mit Feiertag/Schließtag), die Dienste, die gestempelten Zeiten mit „Erfasst“, Info 1
  mit den Terminen und Ereignissen darunter, dann Info 2; geänderte Tage behalten den orangen Rand.
- **„Heute“ ganz oben (Mein Dienstplan, aktueller Monat):** Auf dem Handy steht zuerst die blau umrandete Karte
  **„Heute“** mit dem heutigen Dienst (Zeit, Pause, Gruppe), direkt darunter der große Knopf **Einstempeln/Ausstempeln**
  und die heutigen Zeiten (nur einmal), dann **„Heute gearbeitet: 5:30 h“** (solange noch eingestempelt „Heute
  gearbeitet bisher: …“, gezählt bis zum Laden der Seite; nur mit aktiver Zeiterfassung und wenn heute schon etwas
  erfasst ist, Pause nach der eigenen Pausenregel abgezogen – solange eingestempelt nur der Teil der geplanten Pause vor
  jetzt; Homeoffice, Arzt und eine voll angerechnete Fortbildung zählen nur bis jetzt – liegt davon noch etwas vor
  einem, steht ebenfalls „bisher“) und eine Zeile **„Stundenkonto heute: …“** (bis gestern, heute zählt erst ab
  morgen) – Antippen zeigt „Voraussichtlich Monatsende“. Darunter folgen „Offen für dich“ (eine Zeile), **„Morgen“**
  und die weiteren Tage. Die Tage vor heute liegen hinter dem Knopf **„frühere Tage (n)“**. Blättert man in einen
  anderen Monat, stehen dort alle Tage der Reihe nach, ohne Stempelknopf und ohne „Offen für dich“ (auch am
  Computer). Am Computer bleibt die Tabelle; die Zeile von heute ist blau markiert, und „Heute gearbeitet“ steht im
  Kasten der Zeiterfassung über „Stand heute“.
- **Urlaub im eigenen Plan:** An Tagen mit einem **offenen Antrag** steht in „Mein Dienstplan“ „Urlaub beantragt“ bzw.
  „ÜF beantragt“. Ist der Antrag **genehmigt**, aber der Monat seitdem noch nicht wieder freigegeben, steht „Urlaub
  genehmigt – wird noch eingetragen“ (bzw. „ÜF …“). Der Plan selbst ändert sich dadurch nicht; nach der nächsten
  Freigabe steht dort wie gewohnt „Urlaub“. Das sieht nur die Person selbst.
- **Stundenkonto noch nicht eingerichtet:** Ist bei einer Person „Stundenkonto ab“ leer und begannen ihre Wochenstunden
  vor dem ersten Tag im Dienstplan der Einrichtung, würde das Stundenkonto alle Tage davor als Minus zählen. Die Person
  sieht dann in ihren eigenen Ansichten (Mein Dienstplan, Vorschau beim Überstundenfrei-Antrag) statt der Zahl
  „Stundenkonto noch nicht eingerichtet“. Abhilfe: auf der Seite der Person „Stundenkonto ab“ eintragen. Leitung und
  Träger sehen die Zahl weiter.
- **Freie Tage** (Wochenende, Urlaub, Tage ohne Dienst) ohne Stempelzeit, Hinweis oder Begründung sind nur eine schmale
  graue Zeile; in „Mein Dienstplan“ ist ein freies Wochenende eine Zeile „Sa/So 05.–06.12. frei“. In der Zeiterfassung
  kann man dort mit „+“ trotzdem eine Zeit eintragen und über den Pfeil eine Abwesenheit setzen.

### Team-Dienstplan auf dem Handy

- Auf dem Handy (schmaler als 768 Punkte) zeigt der **Dienstplan** statt der breiten Tabelle eine **Tagesliste**: oben
  „‹ Fr 04.12. ›“, daneben **Heute**. Mit den Pfeilen oder durch **Wischen nach links/rechts** kommt der nächste bzw.
  vorige Tag; am Monatsende geht es in den nächsten Monat (am Monatsanfang in den vorigen).
- Darunter Feiertag/Schließtag, Öffnungszeit, Info 1, die Termine und Ereignisse und Info 2 des Tages, dann die Personen
  **nach Gruppen** – die **eigene Gruppe zuerst**, mit „n anwesend“. Jede Zeile zeigt den Namen und den Dienst so, wie die
  Tabelle ihn derselben Person zeigt („Anna 8:45–17:00“ mit Pause, Gruppe, Notiz; Krankheit u. Ä. nur als „abwesend“,
  wenn man sie nicht sehen darf). Früheste Dienste stehen oben, Personen ohne Eintrag grau mit „frei“ unten.
- Ein Tipp auf das Datum öffnet die **Tagesübersicht**. Die Gruppenauswahl gilt auch für die Liste.
- Umschalter **Tagesliste / Tabelle** (nur auf dem Handy, je Gerät gemerkt): Mitarbeitende sehen zuerst die Liste,
  wer den Plan bearbeitet zuerst die Tabelle.
- Auf dem Handy entfallen „Freigegeben am … von …“ und der Knopf „Info-Spalten ausblenden“ (den behält nur,
  wer den Plan in der Tabelle bearbeitet; für alle anderen stehen die Info-Spalten dann immer da).
- **Drucken** gibt es auch auf dem Handy (nur das Drucker-Symbol): Die Druckseite bietet die PDF-Datei an, die man
  vom Handy aus drucken oder weitergeben kann.
- In der Tabelle schimmert beim seitlichen Wischen nichts mehr durch die Datumsspalte, und die letzte Spalte
  („anwesend“) ist ganz zu sehen.

### Tagesübersicht

- Der Zeitstrahl zeigt den **ganzen Tag** (vom frühesten Dienstbeginn bis zum spätesten Ende, mindestens 7–17 Uhr); auf
  dem Handy stehen die Stunden kurz als „7 8 9 …“, damit er auf den Bildschirm passt. Ist er doch breiter, steht darüber
  „Seitlich wischen oder scrollen für den ganzen Tag“ und am Rand ein Schatten.
- Die Farberklärung nennt nur die Farben, die an diesem Tag vorkommen.
- Auf dem Handy ersetzen **‹ ›** oben den Satz „Ein Klick auf ein anderes Datum …“ (sie blättern innerhalb des Monats).

### Kalender auf dem Handy

- Der **Kalender** der Mitarbeitenden zeigt auf dem Handy zuerst die **Termine ab heute** („Do 10.12. 19–21 Uhr Elternabend“,
  auch schon die des nächsten Jahres; antippen zeigt den Termin), darunter **Urlaub im Team diesen Monat** als kurze Liste
  („Anna Beispiel: 28.–30.12. Überstundenfrei“, über Wochenenden und freie Tage zusammengefasst). Es steht nur darin,
  was das Jahresraster derselben Person zeigt – fremde Krankheitstage also nie.
- Das Jahresraster kommt erst über den Knopf **Jahresübersicht**; es beginnt beim aktuellen Monat (**Frühere Monate
  zeigen** holt die anderen dazu), die Erklärung und die Farben sind eingeklappt („Was bedeuten die Farben? ›“).
  **Terminliste** führt zurück. Am Computer bleibt der Kalender wie bisher.
- Im Raster steht bei einem Termin der Titel vor der Uhrzeit („10. Elternabend 19:00–21:00“), damit auch ein
  abgeschnittener Termin lesbar bleibt (auch im Ausdruck).
- Scrollt man das Jahresraster seitlich (Handy und Computer, hier wie unter „Kalender & Urlaub“), bleibt die erste
  Spalte mit Monat, Namen (in der Gruppenfarbe) und den Zeilen „Termine“, „im Urlaub“ bzw. „über Höchstzahl“ links
  stehen (seit 14.12.2026; der Ausdruck ist unverändert).

## 25. Was noch fehlt

- Ganz oben auf **Einstellungen** zeigt die Karte **Was noch fehlt** (nur Leitung und Träger), was in der gewählten
  Einrichtung noch nicht eingetragen ist, sortiert nach **Einrichtung**, **Mitarbeitende** und **Kinder**: z. B. fehlende
  Öffnungszeiten, kein Tablet-Konto, Gruppen ohne Gruppenart (nur wenn das Bundesland Gruppenarten kennt), Mitarbeiter
  ohne PIN (nur mit Zeiterfassung), PINs, die erst entsperrt werden müssen, ohne Qualifikation, ohne Geburtstag oder ohne
  Zugang, Kinder mit Vertrag ohne Betreuungsart und Gruppen ohne Erinnerung an die Entwicklungsdoku. Unter Mitarbeiter
  steht außerdem je Pflichtdokument „‹n› Mitarbeitende ohne gültiges Dokument „‹Pflichtdokument›““ (nur Fächer, die du sehen darfst; siehe
  *Pflichtdokumente*). Die Höchstzahl Kinder der Einrichtung
  sieht nur der Träger, weil nur er sie einträgt. „PIN fehlt“ und „PIN gesperrt“ sehen nur Leitung und Träger (nur sie
  setzen PINs), nicht ein Mitarbeiter, dem der Träger „Einstellungen der Einrichtung“ gegeben hat. „Kinder ohne
  Betreuungsart“ (mit Namen) sieht nur, wer Kinder auch mit dem eigenen Konto sehen darf („Kinder: ansehen“ und „auch
  mit eigenem Zugang“); allen anderen – etwa mit „Nur Kinderzahlen“ – zeigt die Liste keine Kinder. Dabei sieht jede
  Person in „Kinder ohne Betreuungsart“ nur die Kinder der Gruppen, die sie sehen darf (bei „nur eigene Gruppe“: die
  eigene Gruppe, die Gruppen, die diese mitlesen darf, und Kinder ohne Gruppe); auch die Anzahl zählt nur diese Kinder.
- Bei jedem Punkt stehen bis zu fünf Namen; ein Tipp auf den Punkt oder einen Namen führt dorthin, wo man es einträgt.
  Ist es eingetragen, verschwindet der Punkt von selbst. Ist alles da, steht dort nur „Alles eingetragen.“
- **Brauchen wir nicht** blendet einen Punkt für alle Leitungen und den Träger dieser Einrichtung aus. Ausgeblendete Punkte
  zählen nicht und stehen zugeklappt unten unter **Ausgeblendet (n)**; dort holt **Wieder einblenden** sie zurück.
- Im **Dienstplan** steht für Leitung und Träger eine kleine Zeile „Noch n Punkte offen“ mit Link zu den Einstellungen,
  solange etwas offen ist.

## 26. Kasse

- **Wer:** nur **Leitung** (eigene Einrichtung) und **Träger** (die gewählte Einrichtung), über den Menüpunkt **Kasse**.
  Mitarbeiter und das Tablet sehen die Kassen nicht.
- **Übersicht:** alle Kassen der Einrichtung, geordnet nach **Einrichtung** und den Gruppen. Je Kasse die Art (**Bar** oder
  **EC/Konto**), der **Bestand heute**, „abgeschlossen bis …“ und der Hinweis **Belege fehlen**, wenn in noch offenen
  Monaten Ausgaben ohne Beleg stehen. **Kasse anlegen**: Name, Art, Zuordnung (Einrichtung oder Gruppe), Startmonat und
  Anfangsbestand. Über den Stift kannst du eine Kasse ändern, **archivieren** oder – solange sie keine Einträge hat –
  löschen. Startmonat und Anfangsbestand sind fest, sobald der Startmonat abgeschlossen ist. Eine Kasse lässt sich bis zu
  **12 Monate im Voraus** anlegen (z. B. im Dezember die Kasse für das neue Jahr): Bis dahin steht in der Übersicht
  „startet im Januar 2027“ mit dem Anfangsbestand, der Name ist noch kein Link, und gebucht oder umgebucht werden kann
  erst ab dem 1. des Startmonats. **Reihenfolge ändern** zeigt
  Pfeile, mit denen du die Kassen innerhalb der Einrichtung bzw. einer Gruppe nach oben oder unten schiebst.
- **Archiv:** archivierte Kassen stehen eingeklappt unten im Bereich **Archiv**. Sie bleiben lesbar und druckbar, neue
  Buchungen gehen nicht mehr; **Wieder aktivieren** (über den Stift) holt sie zurück. Je archivierter Kasse steht
  **löschbar ab …**: der 1. Januar nach Ablauf der **Aufbewahrungsfrist Kasse** (*Mehr → Datenschutz & Löschen →
  Fristen*, voreingestellt 10 Jahre), gerechnet ab dem Ende des Jahres der letzten Buchung (letzte Buchung am
  10.03.2026 → löschbar ab 01.01.2037). Steht im Protokoll eine spätere Korrektur (z. B. 2027 eine Buchung von 2026
  geändert), zählt deren Tag. Hat die Kasse keine Buchungen mehr, aber ein Protokoll (z. B. gelöschte
  Einträge) oder abgeschlossene Monate, zählt der letzte Protokolleintrag bzw. das Ende des letzten abgeschlossenen
  Monats. Ab diesem Tag darf die Kasse gelöscht werden – das macht nur der **Träger** unter **Mehr → Datenschutz & Löschen**
  (siehe Abschnitt 15, „Löschfristen“): Er tippt zur Bestätigung den Namen der Kasse ein; gelöscht werden die Kasse,
  alle Buchungen, Belege, abgeschlossenen Monate und das Protokoll. Umbuchungen mit
  anderen Kassen bleiben dort stehen, mit ihrem Text, auch in abgeschlossenen Monaten; in deren Protokoll steht „Andere
  Kasse gelöscht“. Sie sind danach eine normale Buchung: Eine Ausgabe ohne Beleg in einem noch offenen Monat zählt dann
  bei **Belege fehlen** mit. Eine archivierte Kasse ganz ohne Buchungen und Protokoll lässt sich sofort löschen (wie
  oben). Die App löscht Kassen nie von selbst.
- **Monatsblatt:** ein Tipp auf den Namen öffnet den laufenden Monat; mit den Pfeilen geht es zurück bis zum Startmonat.
  Oben stehen wie im bisherigen Kassenblatt Anfangsbestand, Einnahmen, Ausgaben und aktueller Kassenbestand; der
  Anfangsbestand ist immer der Endbestand des Vormonats. Darunter die Einträge nach Datum, die Nummern getrennt für
  Einnahmen und Ausgaben (nach dem Löschen rücken die übrigen nach). Am Handy steht jeder Eintrag als Karte da.
- **Einnahme / Ausgabe:** Datum (im gezeigten Monat, nicht in der Zukunft), Betrag mit Komma oder Punkt (z. B. 12,50) und
  Verwendungszweck; beim Tippen schlägt die App frühere Texte vor. **Beleg** freiwillig: **Foto aufnehmen** (Handy) oder
  **Datei wählen** (JPG, PNG oder PDF, höchstens 30 MB). „Beleg ansehen“ öffnet ihn in einem neuen Fenster.
- **Umbuchen:** von dieser Kasse an eine andere aktive Kasse der Einrichtung. Die App trägt die Ausgabe hier und die
  Einnahme dort ein; Ändern und Löschen gilt immer für beide.
- **Kassenbestand negativ:** rutscht eine **Barkasse** an einem Tag unter 0 €, erscheint ein roter Hinweis und die
  betroffenen Einträge sind rot. Speichern geht trotzdem. Bei EC/Konto gibt es diesen Hinweis nicht.
- **Monat abschließen:** geht, wenn der Monat vorbei ist (oder ab seinem letzten Tag) und der Vormonat schon
  abgeschlossen ist; warum es noch nicht geht, steht unter dem Knopf. Danach ist der Monat gesperrt. **Wieder öffnen**
  können Leitung und Träger (Schalter „Monate abschließen und wieder öffnen“), mit Begründung; dabei öffnen sich auch alle späteren abgeschlossenen Monate.
- **Protokoll:** unten aufklappbar; jede Änderung mit Name und Zeitpunkt, auch Abschluss und Wieder-Öffnen. Niemand kann
  es ändern.
- **Drucken** zeigt das Blatt im Aufbau der Vorlage (A4 hoch) mit „Gedruckt am … von …“ und dem Abschluss; dort gibt es
  auch **PDF herunterladen**. **Excel-Datei (Monat)** und **Excel-Datei (Jahr)** laden eine Datei, die Excel direkt öffnet.
- Kassen, Einträge und Belege sind in der normalen Datensicherung enthalten.

## 27. Bögen, Mitarbeitergespräche, Beobachtungsbögen und Teamsitzungen

- **Vorlagen:** im Menü unter **Dokumente**, Reiter **Vorlagen** (Leitung und Träger; seit dem Update „Ein Reiter
  Vorlagen“ zusammen mit den PDF-Formularen, siehe Abschnitt 19 – auch zu „Wer sieht sie?“, das jetzt für die Bögen
  einer Kategorie ebenso gilt). Die **Kategorien** der Einrichtung stehen als Reiter oben, darunter die **Unterkategorien** der
  offenen Kategorie als kleine Reiter („Alle“, „Allgemein“ und je Unterkategorie, mit Anzahl; in „Alle“ ist jede Liste ein
  Abschnitt, den du einklappen kannst – das Gerät merkt sich das). Die **Suche** findet Vorlagen über alle Kategorien,
  geordnet nach „Kategorie › Unterkategorie“. Vorlagen ohne Kategorie stehen im Reiter **Ohne Kategorie** (nur solange es
  welche gibt). **Neue Vorlage** → **Bogen** fragt Namen, **Wofür?** (für Kinder, für Mitarbeitergespräche, für Teamsitzungen, für
  Unfälle – dann auch „für Kind oder Mitarbeiter“ –, für Infogespräche, für Hospitationen; legt fest, wo die Vorlage zur
  Auswahl steht, und lässt sich später nicht ändern) und Kategorie/Unterkategorie (vorbelegt mit dem offenen Reiter).
  „Wofür“ steht als Kennzeichen an jeder Vorlage. **Verschieben** legt eine Vorlage in eine andere (Unter-)Kategorie
  (sie kommt dort ans Ende). **Kategorien verwalten** (gemeinsam mit den PDF-Formularen, siehe Abschnitt 19): anlegen,
  umbenennen, mit Pfeilen ordnen, Unterkategorien (eine Ebene) anlegen; löschen nur, solange keine Vorlage (auch keine
  stillgelegte) und keine Unterkategorie darin liegt.
  Mit dem Update (Migration 0128) bekam jede Einrichtung die Beispielkategorien **Kinder, Fachkräfte, Team, Unfälle,
  Infogespräche, Hospitationen** (alle sechs, auch leere – nicht gebrauchte einfach löschen), jede Vorlage liegt in der
  Kategorie ihrer Art, die Reihenfolge blieb. Neue Einrichtungen bekommen dieselben Beispielkategorien; eine gelöschte
  kommt nicht wieder. Bringt ein späteres Update eine neue Startvorlage, legt die App sie in die Beispielkategorie ihrer
  Art – erkannt am Namen (z. B. „Unfälle“, auch „Unfälle (Bögen)“), wenn alle sie sehen. Ist diese Kategorie umbenannt,
  gelöscht oder nicht für alle, steht die neue Startvorlage unter **Ohne Kategorie**; von dort verschiebst du sie. Mit dem **Drucker-Zeichen** bei einer Vorlage druckst du
  sie **leer** (A4 hochkant) – zum Ausfüllen von Hand, mit leeren Kopffeldern, Kästchen, Schreiblinien und Unterschriftszeilen. Die Einrichtungen von vor dem Update haben die Startvorlagen **Selbstbeurteilung** und **Beurteilungsbogen pädagogische
  Fachkräfte**. Du kannst Vorlagen anlegen, **kopieren**, **stilllegen** (steht dann eingeklappt unten, schon angelegte
  Bögen bleiben lesbar) und löschen – Löschen geht nur, solange noch kein Bogen damit angelegt wurde.
- **Reihenfolge:** Nach **Reihenfolge ändern** (oben neben „Kategorien verwalten“; **Fertig** blendet sie wieder aus)
  schiebst du mit den Pfeilen **Nach oben / Nach unten** rechts bei jeder aktiven Vorlage diese innerhalb
  ihrer Liste (die Vorlagen direkt in einer Kategorie, oder die einer Unterkategorie; zusammen mit den PDF-Formularen
  dort). Überall, wo eine Vorlage gewählt
  wird (Bogen in der Kinderakte, Mitarbeitergespräch, Teamsitzung, Unfallbericht bzw. Unfallanzeige, Infogespräch,
  Hospitation), stehen nur die Vorlagen der passenden Art, die die Person sehen darf („Wer sieht sie?“ der Kategorie) –
  gruppiert nach „Kategorie › Unterkategorie“ in der Reihenfolge
  der Kategorien und darin in dieser Reihenfolge; Vorlagen ohne Kategorie zuletzt (Überschrift „Ohne Kategorie“, sobald
  es andere Gruppen gibt; heißt eine echte Kategorie ebenfalls „Ohne Kategorie“, steht über den Vorlagen ohne Kategorie
  „Ohne Kategorie (keiner zugeordnet)“). Neue und kopierte Vorlagen
  kommen ans Ende ihrer Liste. Stillgelegte Vorlagen haben keine Pfeile; sie behalten ihren Platz und stehen nach dem
  **Wieder aktivieren** wieder dort, wo sie vorher waren.
- **Neue Einrichtungen** (unter Einstellungen neu angelegt, seit dem Update mit „Dokumente“) bekommen nur die
  Startvorlagen für Unfälle (**Unfallbericht Kind** und **Unfallanzeige (U 1000)**). Selbstbeurteilung,
  Beurteilungsbogen, Entwicklungsgespräch und Teamsitzung legt die App dort nicht an – auch später nicht. Eine Kategorie
  ohne Vorlage zeigt einen Hinweis („Neue Vorlage“). Bestehende Einrichtungen behalten alle ihre Vorlagen.
- **Vorlage bearbeiten:** Name, bei Mitarbeitergesprächen „Von der Person selbst auszufüllen“, dann **Bereiche** (Titel,
  Hinweistext) und darin **Punkte**: Hinweis, Freitext, Ankreuzliste (mit Möglichkeiten), Bewertung (+ / ~ / −),
  Meilenstein (mit Altersstufe), Datum, Tabelle und Kästchen. Mit den Pfeilen verschiebst du Bereiche und Punkte (Punkte auch in den
  nächsten Bereich). Die Art eines Punkts lässt sich nicht ändern – lösch ihn und leg ihn neu an. Erst **Vorlage
  speichern** übernimmt alles. Änderungen gelten nur für neue Bögen; schon angelegte Bögen behalten ihren Inhalt.
  - **Ankreuzliste – „mehrere Antworten“ oder „nur eine Antwort“:** rechts über den Möglichkeiten. Voreingestellt (und
    bei allen Listen von vor dem Update) sind **mehrere Antworten**. Bei **nur einer Antwort** wählt ein Tipp die
    Möglichkeit und hebt die vorige auf; ein zweiter Tipp auf dieselbe nimmt die Antwort ganz zurück. Mit der Tastatur
    ist die Liste ein Halt der Tab-Taste; die Pfeiltasten wählen die nächste bzw. vorige Möglichkeit. Der Server nimmt
    dann höchstens eine Antwort an. Umstellen geht jederzeit, auch wenn mit der Vorlage schon Bögen ausgefüllt wurden:
    Jeder angelegte Bogen hat seine eigene Kopie der Liste samt Antworten – dort bleiben mehrere Kreuze so stehen, wie
    sie gespeichert wurden (auch im Verlauf). Erst neue Bögen haben „nur eine Antwort“.
  - **Kästchen:** ein einzelnes Ankreuzkästchen mit Beschriftung (bis 200 Zeichen), z. B. „Impfpass gesehen“. Im Druck
    ☐ bzw. ☒, im Verlauf „damals → heute“ (angekreuzt / nicht angekreuzt).
  - **Tabelle:** optional eine Überschrift oder Frage darüber (bis 200 Zeichen), **1 bis 8 Spalten** mit Überschrift
    (bis 60 Zeichen) und Art **Text**, **Kästchen** oder **Datum**. Dazu entweder **feste Zeilen** (1 bis 30, je eine
    Beschriftung bis 80 Zeichen, sie steht in der ersten Spalte) oder **Zeilen beim Ausfüllen hinzufügen** – dann fügt,
    wer den Bogen ausfüllt, die Zeilen selbst hinzu (bis 50) und entfernt sie wieder (mit Rückfrage, wenn in der Zeile
    etwas steht). Textzellen sind einfacher Text (bis 500 Zeichen, ohne Formatierung), Datumszellen wie der Punkt Datum.
    Alle Textzellen einer Tabelle zusammen dürfen höchstens **50 000 Zeichen** haben (sonst sagt das Speichern, dass die
    Tabelle zu voll ist). Am Computer und am Tablet quer erscheint die Tabelle als Tabelle; auf dem Handy und am Tablet
    hochkant (schmaler als 900 Pixel) steht jede Zeile als eigene Karte mit den Spaltenüberschriften als Beschriftung.
    Im Druck (A4 hoch) ist sie eine echte Tabelle; eine Zeile wird nicht auf zwei Seiten geteilt.
    Eine Tabelle zum Hinzufügen ohne Zeilen druckt leere Zeilen zum Ausfüllen von Hand (beim Leer-Drucken 5, sonst 3).
    **Verlauf** und **Vergleichen** zeigen
    jede geänderte Zelle mit Zeile und Spalte (z. B. „Masern · gesehen: nicht angekreuzt → angekreuzt“) und bei Tabellen
    zum Hinzufügen die hinzugekommenen und weggefallenen Zeilen; leere Zeilen zählen nicht als Änderung. Im Verlauf
    eines Bogens bleibt jede Zeile dieselbe, auch wenn darüber eine entfernt wird; beim Vergleichen zweier Bögen werden
    die ausgefüllten Zeilen der Reihe nach nebeneinandergestellt. Wurde die Vorlage zwischen den beiden Bögen so
    geändert, dass die Tabelle andere Spalten oder (feste) Zeilen hat, zeigt **Vergleichen** keine Zellen-Änderungen,
    sondern beide Tabellen nebeneinander – jede so, wie ihr Bogen sie hat – mit dem Hinweis **„Tabelle geändert“**.
    Sind mit der Vorlage schon Bögen angelegt, bleibt die **Art einer gespeicherten Spalte** fest (wie die Art eines
    Punkts); Überschriften ändern, Spalten und Zeilen hinzufügen oder entfernen geht weiter.
    Wechselst du in der Vorlage zwischen festen Zeilen und „Zeilen hinzufügen“, kommen die festen Zeilen beim
    Zurückwechseln wieder, solange du die Vorlage nicht verlässt.
  - Tabellen und Kästchen werden beim **Kopieren** einer Vorlage, bei **Für ein weiteres Gespräch verwenden** und beim
    Übernehmen von Bögen (Infogespräch, Hospitation) wie alle anderen Punkte mitgenommen. Keine Datenbank-Migration.
- **Gespräch anlegen:** Mitarbeitende → Person → Reiter **Gespräche** → **Gespräch anlegen**: Datum, Uhrzeit, Teilnehmer,
  Zeitraum und die Bögen (vorgeschlagen: Selbstbeurteilung und Beurteilungsbogen). **Öffnen** zeigt den Bogen zum
  Ausfüllen; **Speichern** nicht vergessen (ein Hinweis zeigt ungespeicherte Änderungen).
- **Eigene Gespräche:** Niemand führt ein Gespräch über sich selbst. Ist dein Konto mit einem Mitarbeiter verknüpft,
  fehlt auf deiner eigenen Seite der Reiter „Gespräche“ – deine Gespräche führt der Träger bzw. eine andere Leitung. Du
  siehst sie wie alle Mitarbeiter unter **Meins → Meine Gespräche**, sobald sie für dich freigegeben sind.
- **Selbstbeurteilung:** **Zum Ausfüllen freigeben** – dann sieht der Mitarbeiter den Bogen mit seinem eigenen Zugang
  unter **Meine Gespräche** (nicht am Tablet), kann zwischendurch speichern und am Ende **Abgeben**. Danach kann er nichts
  mehr ändern. Solange nicht abgegeben ist, kannst du die **Freigabe zurücknehmen**; eine Abgabe kannst du **wieder
  öffnen**.
- **Beurteilung:** füllt nur die Leitung bzw. der Träger aus. **Zum Lesen freigeben** zeigt sie dem Mitarbeiter unter
  „Meine Gespräche“ nur zum Lesen; **Lesefreigabe zurücknehmen** nimmt das zurück.
- Unter jedem Bogen steht „zuletzt geändert von … am …“ und, wenn es zutrifft, „freigegeben am …“, „abgegeben am …“ oder
  „zum Lesen freigegeben am …“. Hat jemand anderes den Bogen inzwischen gespeichert, sagt die App das beim Speichern;
  **Neu laden** holt den aktuellen Stand.
- **Drucken:** jeder Bogen hat eine Druckseite (A4 hoch) mit Kopffeldern, Bewertungstabelle, Ankreuzkästchen, leeren
  Schreiblinien und den beiden Unterschriftszeilen; dort gibt es auch **PDF herunterladen**. Mitarbeiter drucken ihre
  freigegebenen Bögen über „Meine Gespräche“.
- **Für ein weiteres Gespräch verwenden** (bei jedem Gespräch mit mindestens einem Bogen, Leitung und Träger wie
  „Gespräch anlegen“; hat ein geöffneter Bogen dieses Gesprächs ungespeicherte Änderungen, fragt die App vorher – übernommen
  werden nur gespeicherte Antworten): legt ein
  neues Gespräch mit demselben Mitarbeiter an – Datum heute, ohne Uhrzeit, Teilnehmer und Zeitraum übernommen (alles
  vor dem Anlegen änderbar). Jeder Bogen des alten Gesprächs wird mit seinem Inhalt (so wie er im alten Gespräch
  steht, auch wenn die Vorlage inzwischen geändert wurde) und seinen Antworten kopiert, in derselben Reihenfolge und
  Rolle. Das alte Gespräch bleibt unverändert. Eine kopierte **Selbstbeurteilung** startet als nicht freigegeben: der
  Mitarbeiter bekommt sie (mit den alten Antworten als Ausgangspunkt) erst, wenn du sie wieder **zum Ausfüllen
  freigibst**; eine Beurteilung ist wieder nicht zum Lesen freigegeben.
- **Übernommen oder geändert:** Am kopierten Bogen steht oben „übernommen aus dem Gespräch vom …“ und unter jeder
  übernommenen Antwort klein „übernommen aus dem Gespräch vom …“; sobald sie im neuen Gespräch geändert wurde,
  stattdessen „geändert am … von …“. Der Mitarbeiter sieht das nur an seiner eigenen Selbstbeurteilung unter „Meine
  Gespräche“, nicht an einer zum Lesen freigegebenen Beurteilung. Wird das alte Gespräch gelöscht, bleibt der Hinweis
  mit seinem Datum stehen.
- **Verlauf** (an jedem Bogen eines Gesprächs, seit diesem Update): wie bei den Beobachtungsbögen – jedes Speichern,
  das Antworten geändert hat, mit „Stand vom …“ und **Änderungen zeigen**. Von der Selbstbeurteilung des Mitarbeiters
  werden seine Zwischenstände nicht aufbewahrt (Datensparsamkeit): erst was er **abgibt**, kommt als ein Eintrag in den
  Verlauf, mit „geändert am ‹Abgabetag› von ‹Name›“ bei jeder Angabe, die er seit dem letzten aufbewahrten Stand geändert
  hat. Speichert die Leitung die Selbstbeurteilung, während der Mitarbeiter noch daran schreibt, wird dieser Stand (mit
  seinem Entwurf) aufbewahrt. Bei einem kopierten Bogen ist der älteste Eintrag „übernommen aus dem Gespräch vom …“ (die
  Kopie zählt nicht als Änderung; ein leer kopierter Bogen beginnt ohne Eintrag); Bögen, in denen vor dem Update schon
  etwas stand, beginnen mit „Stand vor Beginn des Verlaufs“. Den Verlauf sehen nur Leitung und Träger.
- **Mit dem vorigen Gespräch vergleichen** (am kopierten Bogen, solange der alte Bogen noch da ist): beide Bögen
  nebeneinander, links aus dem vorigen, rechts aus diesem Gespräch, Bewertungen mit Pfeil (↑ besser, ↓ schwächer,
  = gleich), mit **Vergleich drucken** (A4 hoch, mit PDF). Datenbank-Migration 0123 (Herkunft der kopierten Bögen,
  Verlauf der Gesprächsbögen). Gelöscht wird alles mit dem Gespräch bzw. den Gesprächsunterlagen (Löschfristen) wie
  bisher.

### Formatierung in Freitexten (alle Bögen)

- Jedes **Freitext**-Feld in allen Bögen (Mitarbeitergespräche, Beobachtungen und Entwicklungsgespräche, Teamsitzungen,
  Unfallberichte und Unfallanzeigen, auch am Tablet) hat oben eine kleine Leiste: **Fett**, **Kursiv**,
  **Unterstrichen**, **Aufzählung**, **nummerierte Liste**, **Rückgängig** und **Wiederholen**. Tastenkürzel: Strg+B,
  Strg+I, Strg+U (Strg+Z / Strg+Y). „- “ bzw. „1. “ am Anfang einer Zeile beginnt eine Aufzählung bzw. eine nummerierte
  Liste; zweimal Enter beendet die Liste. „3. “ beginnt die Nummerierung bei 3 (bis 999). Auf Handy und Tablet bricht
  die Leiste um, die Knöpfe sind fingergroß.
- **Leiste nur beim Schreiben (Handy und Tablet hochkant):** Auf Bildschirmen unter 1024 Punkten Breite erscheint die
  Leiste nur an dem Feld, in dem du gerade schreibst – nach dem Text; reicht ein langer Text über den Bildschirm hinaus,
  bleibt sie unten am Bildschirm über „Speichern“ stehen und ist so immer greifbar; die Zeile, in der du tippst, rückt
  dabei immer über die Leiste. So werden lange Bögen wie die Selbstbeurteilung
  oder die Unfallanzeige deutlich kürzer, und beim Tippen verrutscht nichts (beim Antippen eines anderen Felds
  verschwindet die Leiste am alten Feld einen Augenblick später). Ein Tipp auf die Leiste lässt die Tastatur offen. Am
  Computer und am Tablet quer steht die Leiste wie bisher immer oben an jedem Feld. Der Knopf **Abhakliste** der
  Teamsitzungen ist in der Leiste genauso dabei.
- **Nummerierung zählt weiter:** Beginnt man mit dem Knopf **nummerierte Liste** (oder Strg+Umschalt+7) eine neue Liste
  und steht weiter oben im selben Feld schon eine nummerierte Liste, zählt die neue dort weiter – auch nach einer
  Leerzeile oder Text dazwischen (1., 2., 3., Leerzeile, dann 4.). Teilt zweimal Enter mitten in einer Liste diese, zählt
  der zweite Teil ebenso weiter. **Neu ab 1** beginnt eine Liste, wenn man „1. “ am Zeilenanfang tippt (eine andere
  getippte Zahl gilt genauso, z. B. „4. “). Die Nummern werden mit dem Text gespeichert, Anzeige, Ausdruck und PDF zeigen
  dieselben Nummern wie das Feld. Bekommt eine Liste weiter oben später Punkte dazu, zählen die Listen darunter nicht von
  selbst um.
- **Umschalt+Enter** macht eine neue Zeile im selben Listenpunkt (ohne neue Nummer, die Liste läuft weiter); außerhalb
  von Listen eine neue Zeile im selben Absatz. Zeilenwechsel nach dem Text am Ende eines Absatzes oder Punkts fallen
  beim Speichern weg (sie zeigen nichts an); ein Absatz oder Punkt, in dem nur ein Zeilenwechsel steht, bleibt. Ganz
  leere Listenpunkte fallen beim Speichern weg wie bisher und zählen beim Weiterzählen nicht mit.
- **Abhakliste (nur Teamsitzungen):** In den Freitexten der Teamsitzungen gibt es zusätzlich den Knopf **Abhakliste**
  (oder „[ ] “ am Zeilenanfang, „[x] “ für einen schon abgehakten Punkt): Punkte mit einem Kästchen davor, ein Klick hakt
  ab oder wieder auf (am Tablet ist die Tippfläche fingergroß). Abhakpunkte haben keine Unterpunkte, eine Abhakliste kann
  aber unter einem Aufzählungspunkt stehen; Enter macht einen neuen Punkt, Enter in einem leeren Punkt beendet die Liste. In allen anderen Bögen und im Wissen gibt es den Knopf nicht; wird eine Abhakliste dort eingefügt,
  wird sie beim Speichern zur normalen Aufzählung (Text bleibt, Kästchen fallen weg).
- **Einfügen** aus Word, E-Mails oder Webseiten behält nur diese Formatierungen; Überschriften, Farben, Schriftgrößen,
  Links und Bilder fallen weg (der Text bleibt).
- **Höchstens 4000 Zeichen** je Freitext wie bisher (Zeilen- und Absatzwechsel zählen je ein Zeichen; mit sehr viel
  Formatierung etwas weniger). Kurz vor der Grenze zeigt das Feld „… von 4000 Zeichen“, darüber eine rote Meldung – so
  lässt sich der Bogen nicht speichern. Alle formatierten Freitexte eines Bogens zusammen dürfen beim Speichern höchstens
  200 000 Zeichen HTML haben (praktisch nie erreicht; schützt den Server vor riesigen Anfragen).
- **Alte Antworten** (vor diesem Update geschrieben) bleiben, wie sie sind, und werden wie bisher mit ihren
  Zeilenumbrüchen angezeigt und gedruckt. Erst wenn du eine solche Antwort änderst, wird sie im neuen Format gespeichert.
  Nur Hineinklicken ohne Änderung zählt nicht als Änderung.
- **Drucken:** Formatierungen und Listen erscheinen auch im Ausdruck und im PDF. In der **Unfallanzeige (U 1000)** mit
  ihren festen Kästchen bleiben Fett/Kursiv/Unterstrichen, Absätze und Listenpunkte stehen dort als einzelne Zeilen mit
  „•“ bzw. „1.“ davor.
- **Technik (für den Betrieb):** Formatierte Antworten werden als kleines HTML gespeichert (nur Absätze, Zeilenumbrüche,
  fett, kursiv, unterstrichen, Aufzählungen und nummerierte Listen). Der Server bereinigt jede Antwort bei jedem
  Speichern: alle Attribute (außer der Startnummer `start` einer nummerierten Liste, 1–999), Skripte, Styles,
  Kommentare und alle anderen Tags fallen weg (deren Text bleibt). Eine gespeicherte Antwort gilt als formatiert, wenn
  sie mit `<p>`, `<ul>` oder `<ol>` (auch `<ol start="…">`) beginnt; alles andere ist alter
  Klartext und wird nie als HTML gelesen. Beim Anzeigen wird noch einmal bereinigt. Keine Datenbank-Migration; die
  Datensicherung enthält die Antworten wie bisher.

### Beobachtungsbögen

- **Wo:** Kinderakte → Bereich **Beobachtungen** (im Büro und am aufgeschlossenen Tablet, nie auf den Handys der
  Mitarbeiter). Die Liste zeigt die Bögen und die ausgefüllten PDF-Vorlagen des Kindes (siehe unten „PDF-Vorlagen
  als Beobachtung“), neueste zuerst nach ihrem Datum, mit Datum, Vorlage und „zuletzt geändert“.
  Die Einrichtungen von vor dem Update haben die Startvorlage **Entwicklungsgespräch** (Dokumente → Vorlagen, Kategorie „Kinder“).
- **Anlegen:** **Bogen anlegen** – Vorlage, Datum, Uhrzeit (freiwillig) und Teilnehmer. Gibt es PDF-Vorlagen, die die
  Person sehen darf, fragt die App zuerst **„Bogen“** oder **„PDF-Vorlage“**; sonst geht es gleich zum Bogen. Beim
  Elterngespräch gibt es **Bogen ausfüllen**: Datum, Uhrzeit und Teilnehmer kommen aus dem Gespräch, danach steht dort
  **Bogen öffnen**. Ein Elterngespräch hat höchstens **einen** verknüpften Eintrag – einen Bogen oder ein PDF; wird das
  Gespräch gelöscht, bleibt der Eintrag. Wird der Bogen gelöscht, steht beim Gespräch sofort wieder „Bogen ausfüllen“.
  Gibt es einen Bogen nicht mehr (z. B. von jemand anderem gelöscht, während die Akte offen war), sagt „Bogen öffnen“
  „Diesen Bogen gibt es nicht (mehr).“ und die Akte wird neu geladen; hat inzwischen jemand anderes einen Bogen oder
  ein PDF zum Gespräch angelegt, lädt „Bogen ausfüllen“ die Akte neu und zeigt ihn.
- **Wer darf was:** Lesen kann jeder, der die Akte sieht. **Anlegen und ändern** können
  - Leitung und Träger bei jedem Kind;
  - die **Mitarbeitenden der Gruppe des Kindes** (Schalter „Bögen: eigene Gruppe anlegen und ausfüllen (auch
    Entwicklungsgespräche)“, in der Grundeinstellung bei Mitarbeiter, Gruppenleitung und Leitung an): alle Bögen eines
    Kindes ihrer Gruppe, auch den Bogen zu einem Elterngespräch – am Tablet nach dem Aufschließen und, wer „Kinder: auch
    mit eigenem Zugang“ hat (z. B. die Gruppenleitung), auch im Büro. „Eigene Gruppe“ heißt hier nur die
    **Stammgruppe** der Person (beim Mitarbeiter eingetragen). Wer keine Stammgruppe hat, Aushilfen aus anderen
    Einrichtungen und Gruppen, die die Person nur lesen darf, zählen nicht; ein weiterer Umfang bei „Anwesenheit und
    Gruppenbuch“ auch nicht. Bei einem Kind ohne Gruppe ändern nur Leitung, Träger, Bezugserzieher und Freigeschaltete.
    Maßgeblich ist die Gruppe des Kindes am heutigen Tag (ein fälliger Gruppenwechsel zählt sofort);
  - am Tablet der **Bezugserzieher** des Kindes, auch in einer anderen Gruppe.

  Mitarbeitende anderer Gruppen sehen den Bogen nur zum Lesen, bis Leitung oder Träger sie über **Mitarbeiter
  freischalten** für genau diesen Bogen freischalten (zurücknehmbar, gilt am Tablet). Wechselt der Bezugserzieher, wechselt
  das Recht sofort mit. Schaltet der Träger den Schalter für eine Rolle aus, gilt für sie wieder nur Bezugserzieher und
  Freischaltung. **Löschen** (mit Rückfrage) und **Mitarbeitende freischalten** können nur Leitung und Träger. Im Archiv
  wird nichts mehr geändert.
- **Speichern:** Kopffelder und Antworten werden zusammen mit **Speichern** übernommen. Mit ungespeicherten Änderungen
  fragt die App, bevor der Bogen geschlossen oder die Akte verlassen wird; am Tablet fragt **Sperren** ebenfalls, und
  kurz bevor sich das Tablet von selbst sperrt, erscheint ein Hinweis – tippen und speichern, sonst gehen die
  Änderungen beim Sperren verloren.
- **Drucken:** über **Drucken** am Bogen (A4 hoch, mit PDF): Name, Geburtsdatum, Gruppe, Datum, Uhrzeit,
  Teilnehmer, die Meilensteine als Tabelle nach Altersstufe (3;0 / 4;0 / 5;0 / 6;0 Jahre) und die Unterschriftszeilen
  „Unterschrift Fachkraft / Datum“ und „Unterschrift Erziehungsberechtigte / Datum“. Das gilt auch für die Bögen der
  Elterngespräche.
  - **Am Tablet** (seit Dezember 2026) druckt die Person, die aufgeschlossen hat, jeden Bogen, den sie dort öffnen darf
    (auch nur lesend; Sperrvermerk und Gruppen wie beim Öffnen): Die Druckansicht öffnet auf derselben Seite, mit der
    Leiste oben („← Zurück“ zur Akte, „Sperren“) und **„Jetzt drucken“**, ohne PDF-Download. Die Sperrzeit läuft dort
    weiter wie in der Akte; danach sperrt sich das Tablet und die Druckansicht verschwindet.
  - **Jeder Ausdruck** steht im **Zugriffsprotokoll** („Aus der Kinderakte gedruckt“, „Bogen“ bzw.
    „PDF-Beobachtung“), am Tablet mit der Person, die aufgeschlossen hat.
  - Die **ganze Kinderakte** („Drucken“ oben in der Akte) und die Übersicht **„Bezugserzieher“** druckt weiter nur das
    Büro mit dem eigenen Zugang.
- **Wer hat was geändert:** Unter jeder Angabe steht klein und grau „geändert am … von …“ (der Name, wie er beim
  Speichern hieß), sobald sie seit dem Update einmal geändert wurde. Angaben, die seit deinem letzten Öffnen des Bogens
  geändert wurden, haben links einen gelben Balken und „neu seit deinem letzten Öffnen“; darüber steht, wie viele es
  sind. „Zuletzt geöffnet“ merkt sich die App pro Konto (im Büro) bzw. pro Person, die das Tablet aufgeschlossen hat;
  wer einen Bogen zum ersten Mal öffnet, sieht keine Markierungen. Speichern zählt als Öffnen.
- **Verlauf:** Der Knopf **Verlauf** am geöffneten Bogen listet jedes Speichern, das Antworten geändert hat (nur
  Kopffelder oder unveränderte Antworten zählen nicht) – mit Datum, Uhrzeit, Person und Zahl der geänderten Angaben,
  neueste zuerst, 20 pro Seite („Ältere laden“). Ein Eintrag öffnet den **Stand vom …** zum Lesen; **Änderungen zeigen**
  markiert, was heute anders ist: „neu“, „geändert“ oder „entfernt“, bei Freitexten Wort für Wort (als reiner Text,
  ohne Formatierung), bei Auswahlfeldern hinzugekommene und weggefallene Punkte, bei Bewertungen, Meilensteinen und
  Daten „damals → heute“. Für Bögen, in denen vor dem Update schon etwas eingetragen war, steht als ältester Eintrag „Stand vor
  Beginn des Verlaufs“ (wer diese Antworten geschrieben hat, ist nicht bekannt; sie bekommen kein „geändert am“).
  Es werden alle Stände aufbewahrt, gespeichert werden nur die Antworten – jeder Stand mit allen Antworten des Bogens.
  Das braucht Platz: ein langer Bogen mit viel Freitext (bis etwa 200 KB) wächst mit jedem Speichern, das etwas ändert,
  um diese Größe; nach einigen hundert Speicherungen sind das für diesen einen Bogen einige zehn MB in der Datenbank und
  in der Datensicherung. Bei üblicher Nutzung (wenige Speicherungen je Bogen) fällt das nicht ins Gewicht. Leerzeichen
  allein gelten nicht als Änderung.
- **Vergleichen:** Gibt es von einer Vorlage mindestens zwei Bögen des Kindes, steht oben im Bereich **Vergleichen**:
  Vorlage und zwei Bögen wählen (vorgewählt die beiden neuesten), dann stehen beide nebeneinander – links der ältere,
  rechts der neuere (bei zwei Bögen vom selben Tag mit Uhrzeit), gegliedert nach dem neueren Bogen. Was ein Bogen nicht
  enthält, steht als „nicht im Bogen“.
  Bewertungen und Meilensteine haben einen Pfeil: ↑ besser (bei Bewertungen + vor ~ vor −, bei Meilensteinen
  „erreicht“), ↓ schwächer, = gleich. Auf dem Handy stehen beide Antworten untereinander. **Vergleich drucken** (A4
  hoch) gibt es im Büro (mit PDF) und am aufgeschlossenen Tablet (auf derselben Seite, ohne PDF-Download). Bögen ohne Vorlage (Vorlage gelöscht, Kind in andere Einrichtung
  umgezogen) werden nicht angeboten.
- **Wer sieht Verlauf und Vergleich:** genau wer den Bogen öffnen darf (auch nur lesend, auch am Tablet); alle anderen
  bekommen „nicht gefunden“. Verlauf und „zuletzt geöffnet“ werden mit dem Bogen bzw. der Akte gelöscht; „zuletzt
  geöffnet“ einer Person auch mit ihren sofort zu löschenden Daten (Löschfristen) und beim Umzug des Kindes in eine
  andere Einrichtung. Datenbank-Migration 0122 (Tabellen `form_revisions` und `form_reads`).
- **Abmeldung:** die Bögen bleiben im Archiv für Leitung und Träger lesbar und werden mit der Akte gelöscht.
- **PDF-Vorlagen als Beobachtung:** Unter „Bogen anlegen“ → **„PDF-Vorlage“** wählst du das Datum (voreingestellt
  heute) und eine PDF-Vorlage der Einrichtung (Dokumente → Vorlagen, mit Suche). Angeboten werden genau die Vorlagen,
  die die Person auch bei „Aus Vorlage ausfüllen“ sieht („Wer sieht sie?“ der Kategorie, Unterkategorie und Vorlage,
  „Gilt für“; am Tablet wie das Tablet mit der Stammgruppe der aufschließenden Person). Dann öffnet die Ausfüll-Ansicht
  (Felder, Text, Häkchen, Kreuz, Unterschrift, Zoom, Seiten – siehe Abschnitt 19); **Speichern** legt das ausgefüllte
  PDF in „Beobachtungen“ ab (nur PDF, höchstens 30 MB). Die PDF-Vorlage selbst bleibt unverändert, es wird kein Bogen
  daraus. In der Liste steht es mit Datum, dem Titel der Vorlage und dem Zeichen **„PDF“** zwischen den Bögen.
  - **Öffnen:** im Büro im Browser (dort auch drucken) und **Herunterladen**; am Tablet nur in der App, ohne Download.
    **Drucken** am Tablet: eine Druckansicht in der App zeigt die Seiten des PDFs und druckt sie mit **„Jetzt
    drucken“** (die Datei selbst wird nicht heruntergeladen); im Zugriffsprotokoll als Ausdruck.
  - **Bearbeiten:** weiter ausfüllen; Speichern ersetzt die gespeicherte Datei (Vorlage und Datum bleiben, „zuletzt
    geändert“ wird die speichernde Person). Hat inzwischen jemand anderes gespeichert, wird nichts überschrieben: die
    App sagt das, die Ansicht bleibt offen, und erst ein zweites **Speichern** ersetzt die neuere Fassung durch deine.
  - **Löschen:** wie bei den Bögen nur Leitung und Träger, mit Rückfrage.
  - **Rechte:** genau wie bei den Bögen – anlegen und bearbeiten Leitung und Träger, die Mitarbeitenden der Gruppe des
    Kindes (Schalter „Bögen: eigene Gruppe …“) und am Tablet der Bezugserzieher; lesen jeder, der die Akte sieht.
    Mitarbeitende anderer Gruppen (z. B. Springer) können ein PDF erst bearbeiten, wenn Leitung oder Träger sie über
    **Mitarbeitende freischalten** für genau dieses PDF freischalten (zurücknehmbar, gilt am Tablet; nur Leitung und
    Träger schalten frei). Im Archiv wird nichts mehr geändert. Die Freischaltungen werden mit dem PDF und beim Ausscheiden
    der Person (Löschfristen, „Persönliche Daten“) gelöscht; beim Verschieben des Kindes übernimmt die Kopie sie nicht.
    Datenbank-Migration 0165 (Tabelle `child_form_pdf_editors`).
  - **Beim Elterngespräch:** Es gibt nur den Knopf **„Bogen ausfüllen“**; er fragt wie „Bogen anlegen“ „Bogen“ oder
    „PDF-Vorlage“ (für dieselben Personen; gibt es nur PDF-Vorlagen, geht es gleich zur PDF-Vorlage). Bei der
    PDF-Vorlage kommt das Datum aus dem Gespräch, das PDF ist mit dem Gespräch verknüpft und steht
    in „Beobachtungen“. Danach zeigt das Gespräch **„PDF öffnen“**.
  - Diese PDFs stehen **nicht** unter „Dokumente“ der Akte und werden bei „Vergleichen“ nicht angeboten.
  - **Aufbewahrung:** wie die Bögen – sie bleiben im Archiv lesbar und werden mit der Akte gelöscht. Beim Verschieben
    in eine andere Einrichtung stehen sie im Fenster unter „PDF-Vorlagen“ und werden (angehakt) mit eigener Kopie der
    Datei übernommen, ohne Verbindung zur Vorlage. Datenbank-Migration 0162 (Tabelle `child_form_pdfs`).

### Teamsitzungen

- **Wo:** Menüpunkt **Teamsitzungen** – bei Leitung und Träger oben im Menü neben „Kalender & Urlaub“, bei den Mitarbeitern oben im Menü und am
  Tablet neben „Stempeln“ und „Dienstplan“ (ohne Aufschließen, es gibt dort keine Kinderdaten). Die Liste zeigt die
  Sitzungen eines Jahres, neueste zuerst; mit **Gruppe** filterst du nach „Alle“, „Einrichtung“ (Sitzungen der ganzen
  Einrichtung) oder einer Gruppe.
- **Anlegen:** **Sitzung anlegen** – Vorlage (Startvorlage **Teamsitzung** in den Einrichtungen von vor dem Update, eigene unter Dokumente → Vorlagen, Kategorie
  „Team“), Datum, Uhrzeit (freiwillig), Gruppe oder ganze Einrichtung, Teilnehmer und Protokollführung. Das kann
  jeder in der Einrichtung: Leitung, Träger, Mitarbeiter und das Tablet.
- **Mitschreiben:** Solange die Sitzung ein **Entwurf** ist, können alle Kopffelder und Protokoll ändern; **Speichern**
  nicht vergessen. Darunter steht „zuletzt geändert von … am …“ (am Tablet „Tablet“). Hat jemand anderes inzwischen
  gespeichert, sagt die App das; **Neu laden** holt den aktuellen Stand.
- **Freigeben:** Leitung oder Träger tippen auf **Freigeben** (Rückfrage, ungespeicherte Änderungen werden vorher
  gespeichert). Danach ist das Protokoll für alle nur noch zu lesen, mit „freigegeben am … von …“. Hat jemand gerade noch
  geschrieben, wird sein letztes Speichern abgelehnt; sein Text bleibt zum Lesen (und Abschreiben) stehen, **Neu laden**
  zeigt das freigegebene Protokoll.
- **Wieder öffnen:** nur Leitung und Träger, mit einer **Begründung** (1 bis 200 Zeichen). Die letzte Begründung steht
  danach am Protokoll („zuletzt wieder geöffnet am … von …“); alle können wieder mitschreiben.
- **Löschen:** nur Leitung und Träger, mit Rückfrage.
- **Abhakliste:** In jedem Freitext des Protokolls macht der Knopf **Abhakliste** Punkte mit Kästchen (z. B. Aufgaben);
  abhaken geht, solange die Sitzung ein Entwurf ist (dann **Speichern**), auch am Tablet. Im freigegebenen Protokoll
  stehen die Kästchen als ☐ / ☒ nur zum Lesen. Ein Haken setzen oder wegnehmen ist eine Änderung wie eine am Text.
- **Drucken:** **Drucken** an der Sitzung (A4 hoch, mit PDF) zeigt Einrichtung, Gruppe, Datum, Uhrzeit, Teilnehmer,
  Protokollführung, das Protokoll (Abhakliste mit ☐ / ☒) und am Ende „freigegeben am … von …“ bzw. „Entwurf – noch
  nicht freigegeben“. Am Tablet wird nicht gedruckt.

## 28. Rechte und Rollen

### Die Seite „Rechte und Rollen“ (nur Träger)

- Unter **Mehr → Rechte und Rollen** (oder auf *Benutzer* über „Rechte und Rollen einstellen“) stellst du ein, was
  **Leitung**, **Gruppenleitung** und **Mitarbeiter** dürfen. Die Seite zeigt keine Einzelrechte, sondern **Schalter**, geordnet nach
  Bereichen (Dienstplan, Urlaub, Zeiten, Mitarbeiter, Personalakte, Kinder, Bögen, Teamsitzungen, Notizen, Kontakte,
  Kasse, Kalender, Vorlagen, Verwaltung). Je Rolle gibt es eine Spalte mit einem Häkchen.
- Bei den Kinder-Schaltern „ansehen“, „Anwesenheit und Gruppenbuch“ und „eintragen und Akten ändern“ wählst du neben dem
  Häkchen den **Umfang**: „eigene Gruppe“ (wie bisher bei Mitarbeitern: nur die Stammgruppe; wer keine Gruppe hat, alle
  Gruppen) oder „ganze Einrichtung“. Was „ansehen“ erreicht, begrenzt die anderen beiden: Stellst du „Anwesenheit“ oder
  „eintragen“ auf „ganze Einrichtung“, geht „ansehen“ mit; stellst du „ansehen“ auf „eigene Gruppe“, gehen die anderen
  mit. Ein Hinweis sagt, was mitgeändert wurde. Bei den Ausnahmen einer Person geht „ansehen“ beim Erweitern ebenso mit.
- **Abhängigkeiten:** Unter einem Schalter steht grau „braucht: …“ bzw. „enthalten in: …“. Setzt du ein Häkchen, kommt
  alles mit, was der Schalter braucht; ein Hinweis sagt, was mit freigegeben wurde. Nimmst du ein Häkchen weg, von dem
  andere abhängen, fragt die App „Dann entfällt auch: …“.
- Ein Schalter, den ein anderer enthält (z. B. „Dienstplan: bearbeiten“ in „freigeben“), ist grau angehakt, solange der
  andere an ist; zum Ausschalten erst den anderen wegnehmen.
- **„Kinder: Vertrauliches öffnen (vertrauliche Dokumente und Notizen)“** ist in der Spalte **Leitung** immer grau
  angehakt: Die Leitung hat es fest, wie der Träger (auch keine Ausnahme bei einer Leitungs-Person). Für Gruppenleitung
  und Mitarbeiter setzt du es hier oder als Ausnahme bei der Person; es hängt nicht an „eintragen und Akten ändern“
  (Abschnitt 8, „Vertrauliches öffnen, vertrauliche Notizen“).
- **„Kinder: Bankdaten ansehen und ändern (nie am Tablet)“** ist bei der Leitung an und bei den anderen aus; du kannst es
  auch der Leitung wegnehmen (Abschnitt 8, „Bankdaten“).
- Ein Punkt (•) zeigt einen Schalter, der von der Grundeinstellung abweicht. **Speichern** unten speichert alle drei Rollen;
  verlässt du die Seite mit ungespeicherten Änderungen, fragt die App nach. **Verwerfen** holt den gespeicherten Stand
  zurück.
- **„Leitung: Grundeinstellung“**, **„Gruppenleitung: Grundeinstellung“** bzw. **„Mitarbeiter: Grundeinstellung“**
  setzt eine Rolle (nach Rückfrage) auf die Grundeinstellung zurück. Bei Leitung und Mitarbeiter entspricht die
  Grundeinstellung den bisherigen Rechten, bei der Gruppenleitung siehe unten. Ausnahmen einzelner Personen bleiben
  dabei erhalten.
- Ganz unten stehen grau die Rechte, die **nur der Träger** hat (z. B. Rechte einstellen, Träger-Konten, Einrichtungen,
  Löschen nach Fristen, Datensicherung, Personalschlüssel-Werte, Schulkinder-Einstellungen). Sie lassen sich nicht
  vergeben.
- Darunter zeigt der Kasten **„Kita-Tablet“**, was das Tablet der Einrichtung kann – fest eingestellt, gilt für alle am
  Tablet, nicht änderbar (nur zur Information). Er hat drei Teile: **„Ohne Aufschließen“** (Stempeln, Zu unterschreiben,
  Dienstplan ansehen und drucken ohne Stunden, Teamsitzungen, Notizen lesen, Dokumente, Kontakte fürs Team), **„Nach
  Aufschließen mit der eigenen PIN“** (dann gelten die Rechte der Person: Kinder, Kontakte, Vorlagen und Wissen der
  eigenen Gruppe – die Kontakte der Stammgruppe zeigt das Tablet fest, auch ohne „Kontakte: ansehen“ –,
  Notfallkontakte, „Dienstplan bearbeiten“ höchstens 60 Minuten – dabei wie im Büro mit den Rechten des
  eigenen Zugangs, also auch Stunden, Stundenkonten und erfasste Zeiten und mit dem Recht für Krankheitstage die Gründe;
  mit „Sperren“, nach der Sperrzeit ohne Nutzung, wenn eine andere Person aufschließt, stempelt, unterschreibt oder die
  Notfallkontakte öffnet oder wenn die Person
  eine neue PIN bekommt, ist es wieder zu) und **„Nie am Tablet“** (ohne Aufschließen und beim Aufschließen für die
  Kinder: Stunden und Konten, Gründe von Abwesenheiten; immer: Kinderakte drucken und die Übersicht „Bezugserzieher“,
  Daten der Mitarbeitenden, Verwaltung, Notizen schreiben).
- Eine Änderung gilt für alle Konten der Rolle ab ihrer nächsten Aktion; das Menü passt sich nach dem nächsten Laden der
  Seite an.
- Auf dem Handy (und auf einem schmalen Tablet im Hochformat) zeigt die Tabelle eine Rolle auf einmal; oben wählst du
  „Leitung“, „Gruppenleitung“ oder „Mitarbeiter“.
- Die zugeklappte Übersicht **„Rechte der Rollen“** auf *Benutzer* zeigt die tatsächlichen Einstellungen (nur lesen).

### Die Gruppenleitung

- **Gruppenleitung** ist eine eigene Rolle zwischen Leitung und Mitarbeiter. Wie ein Mitarbeiter-Konto ist das Konto
  immer mit einem Mitarbeiter verknüpft und gehört zu dessen Einrichtung.
- **Grundeinstellung:** alles, was ein Mitarbeiter darf, und dazu „Kinder: eintragen und Akten ändern“ (eigene Gruppe)
  und „Kinder: auch mit eigenem Zugang (nicht nur am Tablet)“. Die Gruppenleitung sieht also im Menü **Kinder** und
  pflegt die Kinder ihrer Gruppe auch im Büro, nicht nur am Tablet. Andere Gruppen sieht sie nur, wenn sie für sie
  freigeschaltet sind (nur lesend); hat sie keine Stammgruppe, pflegt sie die Kinder aller Gruppen. Weil sie „Kinder“ mit dem
  eigenen Konto hat, zeigt das Menü die Büro-Anordnung: die eigenen Seiten unter „Meins“, „Dokumente“ unter „Mehr“.
- **Vormerkungen und künftige Vertragskinder** sieht sie auch im Büro nur, wenn die Tablet-Schalter (*Einstellungen →
  Einrichtung → Tablet*) an sind – außer der Träger gibt ihr „Kinder: verwalten“.
- Am **Tablet** gelten nach dem Aufschließen mit Name und PIN die Rechte ihres Gruppenleitungs-Kontos.
- Wird ein Mitarbeiter-Konto zur Gruppenleitung, entfällt seine Ausnahme „eintragen und Akten ändern“ für die eigene
  Gruppe (die Rolle hat es schon); eine Ausnahme für die ganze Einrichtung oder ein „weggenommen“ bleibt.
- Alles andere stellst du als Träger in der Spalte **Gruppenleitung** ein; eine Änderung gilt für alle Gruppenleitungen.
- **Wer was verwaltet:** Gruppenleitungs-Konten legt die Leitung ihrer Einrichtung an, ändert sie, setzt das Passwort
  zurück, deaktiviert sie und setzt die PIN – wie bei Mitarbeitern. Die **Rechte** einer Gruppenleitung (Spalte und
  Ausnahmen je Person) stellt aber **nur der Träger** ein; die Leitung sieht dort nur einen Hinweis. Eine Gruppenleitung
  verwaltet selbst keine Leitungs-, Gruppenleitungs- oder Mitarbeiter-Konten; bekommt sie „Zugänge verwalten“, nur
  Tablet-Konten.

### Geänderte Grundeinstellung

- Die Mitarbeitenden legen **Beobachtungsbögen und Entwicklungsgespräche der Kinder ihrer Gruppe** an und füllen sie aus
  (Schalter „Bögen: eigene Gruppe anlegen und ausfüllen (auch Entwicklungsgespräche)“, an bei Mitarbeiter,
  Gruppenleitung und Leitung; Abschnitt 27). Bestehende Installationen bekommen ihn ohne weiteres Zutun: Gespeichert
  werden nur die Schalter, die von der Grundeinstellung abweichen, also gilt für den neuen Schalter die Grundeinstellung
  („an“), bis der Träger ihn ausschaltet. Der bisherige Schalter heißt jetzt „Bögen: alle anlegen und ausfüllen“.
  Unfallberichte bleiben, wie sie sind: Einen Unfallbericht schreibt, wer die Anwesenheit des Kindes führt (eigene Gruppe).
- Die Leitung darf abgeschlossene **Kassenmonate wieder öffnen** (Schalter „Monate abschließen und wieder öffnen“).
- Ob die Leitung die **Vertragsangaben** sieht, ist jetzt der Schalter „Vertragsangaben ansehen“ der Leitung (der
  frühere Schalter auf der Seite *Mitarbeitende* ist weg; die bisherige Einstellung wurde übernommen).
- Wer **Urlaub plant und genehmigt**, ist der Schalter „Urlaub: planen und genehmigen“ (je Rolle oder als Ausnahme je
  Person). Bisherige Zuständige (Leitung) wurden als Ausnahme übernommen. In *Einstellungen → Urlaub* wählst du nur noch,
  welche Träger-Konten bei neuen Anträgen benachrichtigt werden.

### Notizen lesen

- **„Notizen: lesen“** ist jetzt ein Schalter im Bereich *Notizen* (vorher hatte jedes Konto die Notizen ohne Schalter).
  Er ist bei **Leitung, Gruppenleitung und Mitarbeiter** an (Grundeinstellung); nach dem Update ändert sich also nichts,
  bis du ihn ausschaltest. Bestehende Einstellungen und Ausnahmen bleiben, wie sie sind.
- **Für Mitarbeitende ausschalten:** *Mehr → Benutzer & Rechte*, Reiter **„Rechte“**, im Bereich *Notizen* in der Spalte **Mitarbeiter** das
  Häkchen bei „lesen“ wegnehmen und **Speichern**. Die Mitarbeiter-Konten sehen dann im Menü keine **Notizen** mehr und
  können sie auch sonst nicht abrufen. Für die Gruppenleitung genauso in ihrer Spalte.
- „Notizen: schreiben“ braucht „lesen“: Nimmst du „lesen“ weg, fragt die App „Dann entfällt auch: schreiben“; setzt du
  „schreiben“, kommt „lesen“ mit.
- Für **eine Person** geht es auch als Ausnahme („weggenommen“ bzw. „zusätzlich erlaubt“, siehe „Ausnahmen je Person“).
  Der Träger sieht die Notizen immer. Wer als Ausnahme „schreiben“ darf, braucht dann auch „lesen“ als Ausnahme:
  Schaltest du „lesen“ für die ganze Rolle aus, entfällt das Schreiben dieser Person sonst ohne Rückfrage.
- **Das Tablet zeigt die Notizen weiter für alle** – auch wenn es jemand aufgeschlossen hat, dessen Rolle die Notizen
  nicht lesen darf – sofern bei der Notiz unter „Sichtbar für“ **Tablet** angehakt ist. Eine einzelne Notiz verbirgst
  du vor dem Tablet, indem du dort „Tablet“ wegnimmst (vor Mitarbeitenden ebenso mit „Mitarbeitende“).

### Kontakte ansehen

- **„Kontakte: ansehen“** ist jetzt ein Schalter im Bereich *Kontakte* (vorher hatte jedes Konto die für Mitarbeitende
  freigegebenen Kontakte ohne Schalter). Er ist bei **Leitung, Gruppenleitung und Mitarbeiter** an (Grundeinstellung);
  nach dem Update ändert sich also nichts, bis du ihn ausschaltest. Bestehende Einstellungen und Ausnahmen bleiben, wie
  sie sind.
- **Für Mitarbeitende ausschalten:** *Mehr → Benutzer & Rechte*, Reiter **„Rechte“**, im Bereich *Kontakte* in der Spalte
  **Mitarbeiter** das Häkchen bei „ansehen“ wegnehmen und **Speichern**. Die Mitarbeiter-Konten sehen dann im Menü keine
  **Kontakte** mehr und können sie auch sonst nicht abrufen (auch nicht als Ausdruck). Für Gruppenleitung und Leitung
  genauso in ihrer Spalte.
- „Kontakte: pflegen“ braucht „ansehen“: Nimmst du „ansehen“ weg, fragt die App „Dann entfällt auch: pflegen“; setzt du
  „pflegen“, kommt „ansehen“ mit.
- Für **eine Person** geht es auch als Ausnahme („weggenommen“ bzw. „zusätzlich erlaubt“, siehe „Ausnahmen je Person“).
  Der Träger sieht die Kontakte immer. Wer als Ausnahme „pflegen“ darf, braucht dann auch „ansehen“ als Ausnahme:
  Schaltest du „ansehen“ für die ganze Rolle aus, entfällt das Pflegen dieser Person sonst ohne Rückfrage.
- **Das Tablet zeigt die Kontakte fürs Team weiter** (Kachel **Kontakte**) – auch wenn es jemand aufgeschlossen hat,
  dessen Rolle die Kontakte nicht sehen darf; dann kommen wie sonst die für die Stammgruppe dieser Person dazu. Einen
  einzelnen Kontakt verbirgst du vor dem Tablet, indem du unter „Wer sieht ihn?“ „Tablet“ wegnimmst (vor Mitarbeitenden
  ebenso mit „Mitarbeitende“).

### Wer sieht das? (Kästchen bei Kontakten, Vorlagen, Wissen und Notizen)

- Bei **Kontakten** (Kategorie und Kontakt), **Vorlagen** (Kategorie, Unterkategorie und PDF – die Kategorien gelten
  auch für die Bögen), **Wissen** (Kategorie, Unterkategorie und Eintrag) und **Notizen** sagt „Wer sieht sie/ihn?“ bzw.
  „Sichtbar für“ mit Kästchen, wer etwas sieht: **Leitung**, **Gruppenleitung**, **Mitarbeitende** (mit eigenem Konto am
  Handy oder Computer) und **Tablet** (das Kita-Tablet, auch wenn es jemand aufgeschlossen hat – Ausnahme: Bögen in der
  Kinderakte und bei Unfällen gehen am aufgeschlossenen Tablet nach der Rolle der Person, siehe Abschnitt 19). Der **Träger** ist immer
  dabei (angehakt und nicht abwählbar). In Listen steht kurz, wer es sieht: „alle“, z. B. „Leitung · Tablet“ oder „nur
  Träger“.
- **Kategorie und Eintrag zusammen:** Sehen kann einen Eintrag nur, wer **bei beiden** angehakt ist (bei einer
  Unterkategorie auch bei ihrer Kategorie). Ein Kontakt „Leitung · Tablet“ in einer Kategorie für alle sehen also Leitung,
  Träger und das Tablet, aber keine Mitarbeitenden und keine Gruppenleitung.
- **Wer darf was abwählen?** Nur der **Träger** darf „Leitung“ wegnehmen; ohne „Leitung“ sieht die Leitung den Eintrag gar
  nicht (sie kann ihn dann auch nicht ändern). Für alle anderen bleibt „Leitung“ angehakt (und das Kästchen der eigenen
  Rolle, damit niemand etwas vor sich selbst versteckt); der Server lehnt das Abwählen ebenfalls ab. Wer etwas ohne
  „Leitung“ des Trägers bearbeiten darf (z. B. eine Gruppenleitung bei einer Notiz für die Gruppenleitungen), sieht die
  Kästchen nur und speichert sie unverändert – „Leitung“ kommt dabei nie von selbst dazu. Gruppenleitung,
  Mitarbeitende und Tablet setzt frei, wer den Eintrag heute bearbeiten darf. Nimmt der Träger „Leitung“ bei einer Kategorie
  mit Einträgen weg, fragt die App vorher nach.
- **Kontakte:** „Leitung“ heißt dort wie bisher: wer die Kontakte pflegt („Kontakte: pflegen“). Eine Leitung ohne dieses
  Recht sieht die Kontakte wie Mitarbeitende.
- **Zusätzlich gelten wie bisher** die Schalter „Kontakte: ansehen“ und „Notizen: lesen“ und **„Gilt für“** (Einrichtungen
  und Gruppen): Sehen kann etwas nur, wem alles zusammen es erlaubt. Mitarbeiterzahlen im Menü (Kontakte) und die
  erwarteten Lesebestätigungen bei „Wissen“ zählen nur, was die Person sehen kann (mit dem eigenen Konto oder am Tablet).
- **Beim Update (Migration 0158)** wurde aus den drei Stufen genau dieselbe Sichtbarkeit: „Alle (auch Mitarbeitende und
  Tablet)“ → alle vier Kästchen, „Nur Leitung und Träger“ → nur „Leitung“, „Nur Träger“ → kein Kästchen. Niemand sieht
  danach mehr oder weniger als vorher. Eine Seite, die noch von vor dem Update offen ist, schickt die alte Stufe; sie
  zählt genauso (z. B. „Nur Leitung und Träger“ → nur „Leitung“), nie als „alle“. Die neuen Einstellungen stehen in der Spalte `audience`; die alte Spalte
  `visibility` (bei den Unterschriften `source_visibility`) bleibt für ein Zurückgehen auf die alte Version erhalten,
  wird aber nicht mehr gelesen oder geschrieben und in einer späteren Version entfernt. **Achtung beim Zurückgehen:**
  Was nach dem Update angelegt oder geändert wurde, steht dort noch mit dem alten Wert bzw. „Alle“ – vor einem Zurückgehen
  also die Sicherung von vor dem Update einspielen. „Auch am Tablet“ bei den Termine siehe Abschnitt 17.
- **Nicht betroffen:** die **künftige Schule** in der Kinderakte (Name und Auswahl hängen an den Rechten für die Kinder)
  und die **Notfallkontakte** der Kolleginnen und Kollegen am Tablet (nur von denen, die zugestimmt haben). Auf dem
  Ausdruck der Kinderakte stehen Adresse und Telefon der Schule nur bei „Kontakte: ansehen“ (siehe Abschnitt 8,
  „Kinderakte drucken“), sonst nur der Name.

### Schloss und hellgelbe Farbe: „Nur Leitung und Träger“

Angaben, die nicht jeder sieht, der die Seite öffnet, sind **hellgelb** hinterlegt und tragen ein Schild mit einem
**Schloss** – beim Lesen und beim Bearbeiten. Es ist nur ein Hinweis: Wer etwas sehen darf, bestimmen weiter die Rechte.

- **„Nur Leitung und Träger“** bzw. **„Nur Träger“**: In dieser Einrichtung hat niemand sonst das Recht für diese Angaben.
- **„Nur mit Berechtigung“**: Der Träger hat das Recht auch der Rolle Gruppenleitung oder Mitarbeiter gegeben oder einer
  Person der Einrichtung als Ausnahme. Wem, steht nicht dabei. So heißt es auch immer für alle, die nicht Leitung oder
  Träger sind, am Tablet und solange die App die Rechte noch lädt oder nicht laden konnte.
- **„… und die Person selbst“** bzw. **„Nur die Person selbst und wer die Berechtigung hat“**: Die Person, um die es geht,
  sieht die Angabe (oder einen Teil davon) in der App auch. Auf ihren eigenen Seiten („Meine Notfallkontakte“, „Meine
  Unfälle“) steht dort „Nur du und wer die Berechtigung hat“, bei Leitung und Träger „Nur du, Leitung und Träger“.
- Das Schild nennt alle, die **wenigstens einen Teil** des Kastens sehen. Darum steht bei „Lohn und Steuer“ und den
  Vertragsangaben „Nur Leitung, Träger und die Person selbst“, obwohl die Leitung in der Grundeinstellung nur liest, was
  in einer Unfallanzeige steht (Krankenkasse, Tätigkeit, „In der Einrichtung seit“). Der Hinweis im Kasten erklärt es.
- **Elternzeit** unter „Längere Abwesenheit“: Im Dienstplan sieht sie, wer „Mitarbeiter ansehen“ darf – oder alle, wenn
  der Träger „Elternzeit für alle sichtbar anzeigen“ eingeschaltet hat. Das Schild gilt für die übrigen Angaben.
- **Kinderakte:** „Weitere freiwillige Angaben“ in den Stammdaten und bei den Bezugspersonen, „Familie“, „Bankdaten“ und
  die Notiz zu einem Elterngespräch.
- **Mitarbeitende:** Persönliche Daten, Staatsangehörigkeit und Schwerbehinderung, Kinder, der Hinweis bei
  Notfallkontakten, Vertragsangaben, Lohn und Steuer, Unfälle, Krankheitstage, Längere Abwesenheit, BEM, Mutterschutz und
  die Begründung bei Sonderurlaub.
- **Außerdem:** Infogespräche, Bewerbungen und Hospitationen, „Zu spät und früher gegangen“ in der Zeiterfassung und
  „Frühere Schließungen“.
- **Ohne Schild** bleiben Dokumente, Gespräche, Elternzeit und ganze Arbeitsseiten (z. B. Einstellungen, Archiv): Dort
  hängt es vom Fach oder von der Freigabe ab, wer etwas sieht. „Vertraulich“ bei einzelnen Dokumenten und Notizen hat
  eine eigene Regel (Abschnitt 8). Gedrucktes bekommt weder Farbe noch Schild.
- Gibst du jemandem ein Recht, ändert sich das Schild beim nächsten Öffnen der Seite; änderst du es auf der Seite der
  Person (Reiter „Zugang“), sofort auch in den anderen Reitern.

### Ausnahmen je Person

- Bei der Person (*Mitarbeitende → Name → Reiter „Zugang“*, aufklappbar **„Rechte dieser Person“**, oder *Benutzer* →
  „Rechte“) siehst du als Träger jeden Schalter mit dem Stand der Rolle, der Ausnahme und dem, was gilt.
- Je Schalter wählst du **„von der Rolle“** (keine Ausnahme), **„zusätzlich erlaubt“** oder **„weggenommen“**; bei den
  Kinder-Schaltern mit Umfang. Jede Änderung wird sofort gespeichert. Auch hier kommt mit, was ein Schalter braucht, und
  vor dem Wegnehmen fragt die App, was sonst noch entfällt.
- Ändert sich die Rolle einer Person, bleiben ihre Ausnahmen bestehen – außer beim Wechsel zur Gruppenleitung: Dann
  entfällt die Ausnahme „eintragen und Akten ändern“ für die eigene Gruppe (siehe „Die Gruppenleitung“). Träger- und
  Tablet-Konten haben feste Rechte.

### Was die Leitung darf

- Die Leitung sieht bei **Mitarbeitern ihrer Einrichtung** nur die Schalter **„Kinder: eintragen und Akten ändern
  (eigene Gruppe)“** (früher „darf Kinderakten pflegen“) und **„Kinder: Vertrauliches öffnen (vertrauliche Dokumente und
  Notizen)“** und kann sie setzen oder wegnehmen; beide hängen nicht aneinander. Alle anderen Ausnahmen und
  die Seite *Rechte und Rollen* sind dem Träger vorbehalten. Bei anderen Leitungen sieht sie keine Rechte, bei einer
  **Gruppenleitung** nur den Hinweis „Die Rechte der Gruppenleitung stellt der Träger ein.“
- In zwei Fällen ist das Häkchen grau, mit einem Hinweis: Wegnehmen geht nicht, solange der Träger der Person ein Recht
  gegeben hat, das darauf aufbaut (z. B. „Kinder: verwalten“); Setzen geht erst, wenn die Person „Kinder: ansehen“ hat.
  Beides stellt der Träger ein. In Klammern steht, für welchen Bereich das Recht gilt (eigene Gruppe oder ganze
  Einrichtung).
- Ebenso setzt die Leitung bei Mitarbeitern ihrer Einrichtung (auch ohne Konto) **„Nur Kinderzahlen“** (Abschnitt 11).
  Diese Einstellung geht allen Kinder-Rechten vor: Solange sie an ist, gelten „Kinder: ansehen“ und alles, was darauf
  aufbaut, für die Person nicht – auch nicht als Ausnahme. Unter „Rechte dieser Person“ stehen die Kinder-Schalter dann
  als nicht wirksam.

### Sicherheitsregeln

- **Eigenes Konto:** Den eigenen Zugang, die eigenen Rechte, die eigene Gruppe und die eigenen Stempel-Einstellungen
  („Stempeln über“, Pausen) ändert nur der Träger. Neu: Auch die Leitung kann ihre eigenen Stempel-Einstellungen nicht
  mehr ändern.
- **PINs** setzen, löschen und entsperren nur **Leitung** und **Träger** – auch wer „Mitarbeiter pflegen“ hat, nicht.
  Eine PIN für eine Person mit Träger-Konto setzt nur der Träger. Die **eigene** PIN setzt oder löscht jede Person mit
  eigenem, verknüpftem Konto selbst (**Passwort ändern → „Meine Tablet-PIN“**: „PIN speichern“ bzw. „PIN
  zurücksetzen“, mit dem eigenen Passwort, nie am Tablet; Abschnitt 15, „Stempel-PIN“) – dafür braucht es kein Recht.
- **Zugänge verwalten:** Der Träger verwaltet alle Konten. Die Leitung verwaltet Leitungs-, Gruppenleitungs-,
  Mitarbeiter- und Tablet-Konten ihrer Einrichtung (die Rechte einer Gruppenleitung aber nicht). Wer sonst „Zugänge
  verwalten“ bekommt (z. B. eine Gruppenleitung oder ein Mitarbeiter), verwaltet nur Tablet-Konten.
- **Bekannte Grenze:** Eine Leitung kann weiterhin andere Leitungs-Konten ihrer Einrichtung anlegen, ändern und deren
  Passwort zurücksetzen, und sie kann Passwort und PIN von Gruppenleitungen und Mitarbeitern ihrer Einrichtung setzen. Hat der Träger einer
  Leitung Rechte weggenommen, könnte sie so mit einem anderen Konto arbeiten. Gib das Leitungs-Konto deshalb nur
  Personen, denen du die ganze Einrichtung anvertraust. Den **zweiten Anmeldeschritt** eines anderen Kontos kann die
  Leitung dagegen **nicht** zurücksetzen – das darf nur der Träger (Abschnitt 35). So reicht ein zurückgesetztes
  Passwort allein nicht, um als Träger oder andere Leitung hineinzukommen.

## 29. Kontakte (Adressbuch der Einrichtung)

Unter **Mehr → Kontakte** führt jede Einrichtung ihr Adressbuch mit wichtigen Kontakten nach außen: Schulen, Jugendamt,
Gesundheitsamt, Fachberatung, Ärztinnen und Ärzte, Handwerk und Notdienst usw.

### Kategorien

- Jede Einrichtung hat **eigene Kategorien**. Zum Start (bestehende Einrichtungen beim Update, neue beim Anlegen) gibt es:
  Schulen, Jugendamt, Gesundheitsamt, Fachberatung, Ärztinnen/Ärzte & Therapie, Träger & Verwaltung, Handwerk & Notdienst,
  Sonstiges.
- **Kategorien verwalten** (sieht aus wie bei „Vorlagen“ und „Wissen“): hinzufügen, umbenennen, mit den Pfeilen
  **nach oben / nach unten** schieben, **„Wer sieht sie?“** ändern. Löschen geht nur, solange keine Kontakte der
  Einrichtung darin liegen. Ein Name kommt in einer Einrichtung nur einmal vor (Groß-/Kleinschreibung zählt nicht).
- **Wer sieht sie?** – dieselben Kästchen wie bei „Vorlagen“ und „Wissen“ (**Leitung**, **Gruppenleitung**,
  **Mitarbeitende**, **Tablet**; der Träger immer, siehe Abschnitt 28 „Wer sieht das?“). Beispiele:
  - alle vier – so stehen alle Kategorien für alle nach dem Update;
  - nur **Leitung** – z. B. „Intern“ oder „Verwaltung“: die Kontakte darin sehen Mitarbeitende, Gruppenleitung und das
    Tablet nicht, auch wenn beim Kontakt alles angehakt ist;
  - **Leitung · Tablet** – die Kontakte stehen am Kita-Tablet, aber nicht auf den Handys der Mitarbeitenden;
  - kein Kästchen (nur der Träger kann „Leitung“ wegnehmen) – nur der Träger sieht, ändert und löscht diese Kategorie und
    ihre Kontakte; die Leitung sieht sie gar nicht. Nimmt der Träger bei einer Kategorie mit Kontakten „Leitung“ weg,
    fragt die App vorher nach.

  Kategorien, die nicht alle sehen, sind im Reiter markiert (z. B. „Leitung · Tablet“ oder „nur Träger“). Legt der Träger
  für einen Kontakt für mehrere Einrichtungen die fehlende Kategorie dort an, bekommt sie das „Wer sieht sie?“ (alle vier
  Kästchen) der gleichnamigen Kategorie der oben gewählten Einrichtung.
- **Achtung bei Kontakten des Trägers für mehrere Einrichtungen**: Eine Kategorie schützt sie nur in den Einrichtungen,
  die eine Kategorie mit diesem Namen haben. Wo es keine gibt (auch in später angelegten Einrichtungen), stehen sie unter
  „Vom Träger“, und dort zählt nur ihr eigenes **„Wer sieht ihn?“**. Soll ein solcher Kontakt überall nur für den Träger
  sein, nimmt der Träger bei ihm selbst alle Kästchen weg. Benennt man eine Kategorie um oder löscht sie, während Kontakte des
  Trägers darin stehen, fragt die App vorher nach und nennt, wie viele danach unter „Vom Träger“ stehen.
- Die Kategorien erscheinen auf der Seite als Reiter („Alle“, dann die Kategorien, ggf. „Vom Träger“). Das Suchfeld sucht
  in Einrichtung/Firma, Ansprechperson, Funktion, Notiz und Ort.

### Kontakte

- Pro Kontakt: Einrichtung oder Firma (Pflicht), Ansprechperson, Funktion (z. B. Kooperationslehrkraft), Telefon, Mobil,
  E-Mail, Website, Anschrift und eine Notiz (bis 1000 Zeichen). E-Mail und Website werden geprüft; eine Website ohne
  „https://“ bekommt es vorangestellt, andere Adressarten als http/https sind nicht erlaubt.
- Telefon, Mobil, E-Mail und Website sind anklickbar (Anruf, E-Mail-Programm, neue Seite).
- **„Wer sieht ihn?“** (früher der Haken „auch für Mitarbeitende und am Tablet sichtbar“, bis Migration 0158 drei
  Stufen): die Kästchen **Leitung**, **Gruppenleitung**, **Mitarbeitende** und **Tablet** (neue Kontakte: nur „Leitung“;
  „Leitung“ wegnehmen kann nur der Träger). Es gilt **zusätzlich** zu „Wer sieht sie?“ der Kategorie – sehen kann ihn nur,
  wer **in beiden** angehakt ist (wie bei „Vorlagen“); unter „Vom Träger“ zählt es allein. Sähe die Leitung einen Kontakt
  nach einer Änderung nicht mehr (eigene Einstellung oder Kategorie), fragt die App vorher nach. Einen Kontakt mit
  „Mitarbeitende“ sehen also Mitarbeiter-Konten (unter **Meins → Kontakte**, der Eintrag erscheint erst, wenn es mindestens
  einen solchen Kontakt gibt) nur, wenn auch seine Kategorie „Mitarbeitende“ hat; ebenso das Tablet (Kachel **Kontakte**
  auf der Startseite, ohne PIN) mit „Tablet“. Kontakte, die nicht alle sehen, sind für Leitung und Träger markiert (z. B.
  „Leitung · Tablet“). Beim Update (Migration 0130) wurde aus dem Haken „Alle“ und aus keinem Haken „Nur Leitung und
  Träger“; beim Update 0158 daraus genau dieselben Kästchen (Abschnitt 28 „Wer sieht das?“) – es ändert sich nichts. Zur Ausnahme bei Schulen siehe
  „Künftige Schule eines Kindes“. Zusätzlich zählt **„Gilt für“** (siehe unten): Mitarbeitende sehen einen Kontakt nur,
  wenn er für alle Gruppen gilt oder ihre Stammgruppe gewählt ist.
- **Drucken**: alle Kontakte oder die geöffnete Kategorie, jeweils so, wie die Person sie sieht (nicht am Tablet).

### Wer was darf

| Wer | Was |
|---|---|
| Träger | alles, in der gewählten Einrichtung; zusätzlich Kontakte **für alle oder ausgewählte Einrichtungen** |
| Leitung (Recht „Kontakte: pflegen“, voreingestellt an) | alle Kontakte für die Einrichtung sehen; eigene anlegen, ändern, löschen und auf Gruppen beschränken; Kategorien verwalten |
| Mitarbeiter, Gruppenleitung (Recht „Kontakte: ansehen“, voreingestellt an) | nur die freigegebenen Kontakte für ihre Gruppe lesen |
| Tablet | die freigegebenen Kontakte (gesperrt für alle Gruppen, aufgeschlossen auch die der Stammgruppe), fest eingestellt |

Die Rechte „Kontakte: ansehen“ und „Kontakte: pflegen“ stehen auf der Seite **Rechte und Rollen** (Bereich „Kontakte“).
„ansehen“ ist für Leitung, Gruppenleitung und Mitarbeiter voreingestellt und lässt sich je Rolle oder Person ausschalten
(siehe Abschnitt 28, „Kontakte ansehen“); „pflegen“ braucht „ansehen“, ist für die Leitung voreingestellt, und der Träger
kann es auch einer Gruppenleitung oder einzelnen Personen geben. Jede Einrichtung sieht nur ihre eigenen Kontakte und die
des Trägers, die für sie gelten.

### Gilt für (Einrichtungen und Gruppen)

Beim Anlegen und später mit **Bearbeiten** gibt es **„Gilt für“** – genau wie bei den Vorlagen (Abschnitt 19):

- **Einrichtungen**: Die **Leitung** legt Kontakte für die **eigene Einrichtung** an. Nur der **Träger** wählt „nur
  ‹Einrichtung›“ (die oben gewählte), **„alle Einrichtungen (auch neue)“** oder **„ausgewählte Einrichtungen“**. Statt
  einer Kategorie gibt er dann einen **Kategorie-Namen** ein (Vorschläge: die Namen, die die Einrichtungen verwenden). In
  jeder Einrichtung erscheint der Kontakt in der Kategorie mit diesem Namen, sonst im Reiter **„Vom Träger“**. Markiert
  ist er mit **„alle Einrichtungen“** bzw. **„vom Träger“**, für Leitung und Träger mit dem Hinweis „nur Kita A, Kita B“.
  Ändern und löschen kann ihn nur der Träger, und zwar in einer Einrichtung, für die er gilt; eine Kategorie gleichen
  Namens kann die Einrichtung trotzdem löschen (der Kontakt wandert dann zu „Vom Träger“). Fehlt die Kategorie in
  einigen der gewählten Einrichtungen, fragt die App beim Speichern, ob sie dort angelegt werden soll (wie bei den
  Vorlagen, Abschnitt 19; ohne Unterkategorie).
- **Gruppen**: je Einrichtung **„alle Gruppen“** oder **„nur bestimmte Gruppen“**; die Leitung darf das für die Kontakte
  ihrer Einrichtung einstellen. Mitarbeitende und Gruppenleitungen sehen einen freigegebenen Kontakt nur, wenn ihre
  **Stammgruppe** gewählt ist; Aushilfen aus anderen Einrichtungen und Personen ohne Stammgruppe nur Kontakte für alle
  Gruppen. Das **Tablet** zeigt gesperrt nur freigegebene Kontakte für alle Gruppen, entsperrt zusätzlich die für die
  Gruppe der Person, die entsperrt hat (die Liste lädt beim Entsperren und Sperren neu). Leitung und Träger sehen immer
  alle Kontakte der Einrichtung, mit dem Hinweis „nur Bären, Füchse“. Das gilt auch für die Zahl im Menü.
- **Speichern** wartet, bis die Auswahl geladen ist; wer „Gilt für“ nicht anfasst, lässt es, wie es ist. Verliert ein
  Kontakt dadurch Einrichtungen, fragt die App vorher nach.
- Gibt es keine der gewählten Einrichtungen mehr, sieht nur noch der Träger den Kontakt („Keine Einrichtung gewählt“).
  Beim Bearbeiten ist „Gilt für“ dann markiert; Speichern ohne Einrichtung meldet **„Bitte unter ‚Gilt für‘ mindestens
  eine Einrichtung wählen.“** Ebenso, wenn alle gewählten Gruppen gelöscht wurden: dann fehlt eine Gruppe (oder „alle
  Gruppen“).
- **Beim Update** auf diese Version blieb alles, wie es war: eigene Kontakte gelten für ihre Einrichtung, die des Trägers
  für alle Einrichtungen, jeweils für alle Gruppen.

### Künftige Schule eines Kindes

- In der Kinderakte (Stammdaten) gibt es das Feld **„künftige Schule“**: Auswahl aus den Kontakten in Kategorien mit
  „Schule“ im Namen (z. B. „Schulen“, „Grundschulen“) der Einrichtung und des Trägers – vom Träger nur die, deren „Gilt
  für“ die Einrichtung des Kindes umfasst (die Gruppen spielen dafür keine Rolle). Am Tablet gilt es wie die übrigen
  Stammdaten (lesen; ändern, wer die Akte ändern darf).
- Gilt eine bereits gewählte Schule nicht mehr für die Einrichtung (der Träger hat „Gilt für“ geändert), bleibt sie
  eingetragen und steht mit **„(gilt nicht mehr für diese Einrichtung)“** da – in der Kinderakte, in der Liste der
  Schulkinder (eigener Abschnitt bei „nach Schule“) und in den Ausdrucken; neu auswählen lässt sie sich nicht.
  Wechselt ein Kind die Einrichtung, bleibt eine Schule des Trägers nur, wenn sie auch für die neue Einrichtung gilt.
- **Schulbezirke** (Abschnitt Schulbezirke): Die Liste der Einrichtung bietet deren Schulen an. Die Liste des Trägers
  gilt für alle Einrichtungen ohne eigene Liste und bietet jede Schule des Trägers an, die für mindestens eine
  Einrichtung gilt; ob sie zu einem Kind passt, entscheidet erst „Übernehmen“ nach der Einrichtung des Kindes. Gilt die
  Schule eines Bezirks nicht (mehr) für die Einrichtung des Kindes, nennt die Zeile in der Kinderakte sie mit dem Hinweis
  und bietet kein „Übernehmen“ an. In den Listen steht der Hinweis nur nach „Gilt für“: in der Liste einer Einrichtung,
  wenn die Schule nicht mehr für sie gilt, in der Liste des Trägers, wenn sie für keine Einrichtung mehr gilt (eine
  umbenannte Kategorie allein zählt nicht).
- Name und Ort einer Schule sieht in der Kinderakte (und in der Liste der Schulkinder) jede Person, die die Akte sehen
  bzw. ändern darf – auch wenn der Kontakt nur für die Leitung angehakt ist; Ansprechperson, Telefon,
  E-Mail und Notiz nicht. **Ausnahme ohne „Leitung“**: Eine Schule, die die Leitung nicht sieht (eigene Einstellung oder
  Kategorie ohne „Leitung“, früher „Nur Träger“), steht nur beim Träger zur Auswahl – als „künftige Schule“ in der Kinderakte und in den Schulbezirken. Ist sie
  bei einem Kind schon eingetragen, bleibt sie dort mit Namen stehen, auch wenn die Leitung die Akte speichert.
  Ebenso bewusst: Ordnet der Träger in **seiner** Straßenliste (der Liste für alle Einrichtungen ohne eigene) einem Bezirk
  eine Schule ohne „Leitung“ zu, sieht die Leitung deren **Namen** in *Einstellungen → Kinder → Schulbezirke* (Liste des
  Trägers), und jede Person, die eine passende Kinderakte sieht, liest ihn im Hinweis beim Schulbezirk – „Als künftige Schule übernehmen“ gibt
  es dort nicht. Ansprechperson, Telefon, E-Mail und Notiz bleiben verborgen. Soll auch der Name nicht sichtbar sein, ordne
  dem Bezirk keine solche Schule zu.
- Das frühere Freitextfeld heißt jetzt **„Grundschule (Notiz)“**. Es erscheint nur noch, wenn darin schon etwas steht oder
  unter Kontakte noch keine Schule eingetragen ist; für die Liste der Schulkinder zählt nur „künftige Schule“.
- Die Liste **Kinder → Belegung → „Schulkinder zum 1.9.“** zeigt die künftige Schule, lässt sich **nach Schule
  gruppieren** und **nach Schule drucken** (eine Liste pro Schule, z. B. zum Weitergeben an die Schule).
- Wird der Kontakt gelöscht, verliert das Kind die Auswahl (das Feld ist dann leer). Zieht ein Kind in eine andere
  Einrichtung um, bleibt eine Schule des Trägers erhalten, eine Schule der alten Einrichtung wird geleert.

### Datenschutz

Die Kontakte sind **Geschäftskontakte** (Behörden, Schulen, Firmen und deren Ansprechpersonen), keine Daten von Kindern,
Eltern oder Mitarbeitern. Es gibt daher keine eigene Löschfrist: Wer einen Kontakt nicht mehr braucht, löscht ihn. Die
Kontakte einer Einrichtung (und ihre Kategorien) gehören zur Einrichtung und würden mit ihr gelöscht. In den Sicherungen
sind sie wie alle Daten enthalten. Wer einen Kontakt zuletzt geändert hat (Benutzername, Datum), sehen nur Leitung und
Träger, nicht die Mitarbeiter und nicht das Tablet. E-Mail-Adressen dürfen keine Zusätze wie „?bcc=“ enthalten, damit ein
Klick darauf keine weiteren Empfänger einträgt.

## 30. Wissen (Dokumente → Wissen) mit „Gelesen und verstanden“

Unter **Dokumente → Wissen** sammelt jede Einrichtung, was das Team nachlesen soll: Konzepte und Pläne als **PDF**,
**Links** zu offiziellen Seiten (Gesetze, Orientierungsplan, RKI) und **kurze Texte** (mit Fett, Kursiv, Unterstrichen
und Listen wie bei den Freitexten der Bögen). Bei wichtigen Einträgen bestätigt jede Person **„Gelesen und verstanden“**;
Leitung und Träger sehen, wer bestätigt hat und wer noch nicht.

### Kategorien

- Jede Einrichtung hat **eigene Kategorien**, mit **„Wer sieht sie?“** wie bei den Vorlagen: die Kästchen **Leitung**,
  **Gruppenleitung**, **Mitarbeitende** und **Tablet** (der Träger immer, Abschnitt 28 „Wer sieht das?“). Mitarbeiter-Konten
  sehen nur Kategorien mit „Mitarbeitende“, das Tablet nur die mit „Tablet“, die Gruppenleitung nur die mit
  „Gruppenleitung“.
- Zum Start bekommt jede Einrichtung (bestehende beim ersten Start nach dem Update, neue beim Anlegen) die Kategorien
  **Orientierungsplan, Aufsichtspflicht, Kinderschutz, Hygiene & Gesundheit, Gesetze & Vorgaben** mit Links zu
  offiziellen Seiten: Orientierungsplan Baden-Württemberg (Kultusministerium), § 832 BGB (Aufsichtspflicht), § 8a SGB VIII
  (Kinderschutz), § 34 IfSG und der RKI-Ratgeber zur Wiederzulassung, das Kindertagesbetreuungsgesetz Baden-Württemberg
  (KiTaG) sowie § 45 und § 47 SGB VIII. Orientierungsplan und KiTaG bekommen nur Einrichtungen in Baden-Württemberg. Alles
  lässt sich ändern oder löschen; **Gelöschtes kommt nicht wieder** (die App merkt sich je Einrichtung, was sie schon
  bekommen hat). Maßgeblich ist das Bundesland der Einrichtung beim ersten Start bzw. beim Anlegen: Wechselt es später,
  bleiben die Links, wie sie sind (von Hand löschen oder ergänzen). Die Links wurden beim Einbau am 23.11.2026 geprüft; Behörden ändern ihre Adressen manchmal – führt ein
  Link ins Leere, bitte die neue Adresse eintragen. Zieht die App selbst eine Startadresse um (z. B. am 25.11.2026 das
  KiTaG auf den dauerhaften Link https://www.landesrecht-bw.de/perma?a=KiTaG_BW, weil die alte Adresse im Landesrecht-Portal
  nicht mehr lädt), ändert sie beim nächsten Start nur Einträge, deren Link noch genau die alte Startadresse ist; von Hand
  geänderte Links bleiben, wie sie sind. Eine neue Fassung („Gelesen und verstanden“ erneut) entsteht dabei nicht.
- **Kategorien verwalten**: anlegen, umbenennen, „Wer sieht sie?“ ändern, mit den Pfeilen verschieben. Löschen geht nur,
  solange keine Einträge der Einrichtung und keine Unterkategorien darin liegen. Ein Name kommt in einer Einrichtung nur
  einmal vor.
- **Unterkategorien** (eine Ebene, wie bei den Vorlagen in Abschnitt 19): Bei jeder Kategorie legt **Unterkategorie
  anlegen** eine Unterkategorie an; sie steht eingerückt unter ihrer Kategorie und lässt sich umbenennen, innerhalb der
  Kategorie verschieben, mit eigenem „Wer sieht sie?“ einstellen (es gilt zusätzlich das der Kategorie – sehen kann sie
  nur, wer in beiden angehakt ist) und löschen, solange sie leer ist. Unter einer Kategorie kommt jeder Name nur einmal vor; derselbe
  Name darf in einer anderen Kategorie stehen. Unter einer Kategorie mit Unterkategorien steht wie bei den Vorlagen die
  Leiste „Unterkategorien von ‹Kategorie›:“ mit kleinen Reitern samt Anzahl: **Alle**, **Allgemein** (die Einträge direkt
  in der Kategorie, nur wenn es welche gibt) und die Unterkategorien; auf dem Handy wischt man sie zur Seite. Unter
  **Alle** steht jede Unterkategorie in einem eigenen Abschnitt mit Kopfzeile („· 3 Einträge“), zuerst **Allgemein**;
  leere fehlen, ein Klick auf die Kopfzeile klappt einen Abschnitt zu oder auf. Das Gerät merkt sich je Kategorie die
  letzte Wahl und die zugeklappten Abschnitte. Die Suche gruppiert die Treffer ebenso in Abschnitte nach „Kategorie ›
  Unterkategorie“ („Vom Träger“ zuletzt); der gedruckte Nachweis nennt die Kategorie.
- **Gesetze & Vorgaben** bekommt die Unterkategorien **Bund** (§ 45 und § 47 SGB VIII) und – nur in Baden-Württemberg –
  **Baden-Württemberg** (KiTaG). Neue Einrichtungen bekommen sie beim Anlegen. Bestehende Einrichtungen bekamen sie mit
  dem Update auf die Version mit Unterkategorien, wenn es „Gesetze & Vorgaben“ noch gab; dabei wurden nur die Start-Links
  verschoben, die noch unverändert waren (Titel, Beschreibung und Adresse wie geliefert). Alle anderen Kategorien und
  Einträge blieben, wie sie waren. Gelöschte Unterkategorien kommen nicht wieder.

### Einträge

- **PDF**: nur PDF-Dateien bis 30 MB (die App prüft, ob es wirklich ein PDF ist); **Öffnen** zeigt es in einem neuen Tab.
- **Link**: nur Adressen mit http:// oder https:// (ohne wird https:// vorangestellt; andere Arten wie „javascript:“ sind
  nicht erlaubt). Der Link öffnet sich in einem neuen Tab.
- **Text**: höchstens 4000 Zeichen; **Lesen** klappt ihn auf. Beim Speichern bleibt nur die erlaubte Formatierung übrig.
- Dazu: **Titel** (bis 120 Zeichen), **Beschreibung** (freiwillig, bis 500 Zeichen) und **„Stand vom“** (freiwillig; steht
  als Hinweis am Eintrag).
- Das **Suchfeld** sucht in Titel, Beschreibung und Text aller Kategorien.
- **Reihenfolge**: Wer Wissen pflegen darf, schiebt jeden Eintrag in seiner Kategorie (bzw. Unterkategorie, unter
  „Allgemein“ oder unter „Vom Träger“) nach **Reihenfolge ändern** mit den Pfeilen **Nach oben / Nach unten** – auch die Einträge des Trägers für
  mehrere oder alle Einrichtungen. Die Reihenfolge gilt für die **oben gewählte Einrichtung** (jede Einrichtung hat ihre
  eigene) und für alle, die dort lesen (Mitarbeiter und Tablet sehen dieselbe Reihenfolge, aber keine Pfeile). Unter
  **Alle** schieben die Pfeile innerhalb der jeweiligen Gruppe. Ein **neuer** Eintrag kommt ans **Ende** seiner Liste (einer
  des Trägers in jeder Einrichtung, in der er erscheint), ebenso einer, der in eine andere Kategorie oder Unterkategorie
  kommt; nur Titel, Text oder Datei zu ändern lässt den Platz, wie er ist. Einträge, die jemand nicht sieht (z. B. „nur
  Träger“), behalten beim Schieben ihren Platz. Beim Update auf diese Version behalten die eigenen Einträge ihre
  Reihenfolge; die Einträge des Trägers stehen wie bisher danach nach Titel, bis jemand sie verschiebt.
- **Für alle Einrichtungen** (nur der Träger): wie bei den Vorlagen mit einem **Kategorie-Namen**, freiwillig einem
  **Unterkategorie-Namen**, und eigenem „Wer sieht ihn?“. Jede Einrichtung zeigt den Eintrag in ihrer Unterkategorie mit
  diesem Namen, sonst direkt in der Kategorie mit diesem Namen (unter „Allgemein“), sonst unter **„Vom Träger“**; die
  engste Einstellung gewinnt. Ändern und löschen kann ihn nur der Träger. Fehlt die Kategorie (oder Unterkategorie) in
  einigen der Einrichtungen, fragt die App beim Speichern, ob sie dort angelegt werden soll (wie bei den Vorlagen,
  Abschnitt 19).
- **Gilt für** und **Wer sieht ihn?** (beim Anlegen und später mit **Bearbeiten**) wie bei den Vorlagen (Abschnitt 19):
  Einrichtungen (der Träger: „nur ‹Einrichtung›“, alle oder ausgewählte) und je Einrichtung alle oder bestimmte Gruppen
  (nach der Stammgruppe; am Tablet die Stammgruppe der Person, die es entsperrt hat). Das gilt überall: in der Liste, der
  Suche, beim Öffnen der PDF, beim Text und bei „Gelesen und verstanden“ (am Tablet zählt die Person, die bestätigt).
  **Wer hat bestätigt?** erwartet nur noch die Mitarbeitenden, die den Eintrag sehen. Ändert sich „Gilt für“ oder „Wer
  sieht ihn?“, bleiben die Bestätigungen erhalten und es gibt keine neue Fassung; wer nicht mehr dazugehört, steht mit
  „nicht mehr angestellt oder sieht den Eintrag nicht mehr“ in der Liste – aber nur Mitarbeitende dieser Einrichtung und
  Aushilfen, die sie einplant; Namen anderer Einrichtungen erscheinen nie. Bestätigt am Tablet jemand, für dessen Gruppe
  der Eintrag nicht gilt, sagt die App „Dieser Eintrag gilt nicht für deine Gruppe.“ Einträge des Trägers tragen
  „alle Einrichtungen“ oder (für ausgewählte) „vom Träger“; ohne verbliebene Einrichtung sieht nur der Träger sie
  („Keine Einrichtung gewählt“). Die Suche findet „ä“ auch als „ae“ und „ß“ als „ss“.

### „Gelesen und verstanden“

- Wer einen Eintrag anlegt, kann **„Gelesen und verstanden“ erforderlich** ankreuzen. Dann zeigt der Eintrag den Knopf
  **Gelesen und verstanden**.
- **Mit dem eigenen Zugang** bestätigt die Person für sich – dafür muss der Zugang mit ihrem Mitarbeiter-Eintrag
  verknüpft sein. Danach steht dort **„Bestätigt am …“**. Unter **Dokumente** zeigt das Menü die Zahl der noch offenen
  Einträge („Dokumente (2)“), ebenso der Reiter **Wissen**.
- **Noch zu bestätigen – ganz oben:** Hat die Person noch Einträge offen, stehen sie im Reiter **Wissen** ganz oben
  unter **„Du hast noch 2 Einträge zu bestätigen.“** – aus allen Kategorien, jeweils mit der Kategorie, **Öffnen** bzw.
  **Lesen** und **Gelesen und verstanden** direkt daneben. Ein Tipp auf den Satz holt die Liste wieder ins Bild. Der
  Link „2 Einträge ‚Gelesen und verstanden‘“ unter **Offen für dich** auf der Startseite öffnet genau diese Liste. Die
  Einträge stehen außerdem weiter in ihrer Kategorie.
- **Leere Kategorien** sehen nur, die Wissen pflegen dürfen (zum Befüllen); alle anderen und das Tablet sehen nur
  Kategorien mit Einträgen.
- **Am Tablet** (Kachel **Dokumente** → **Wissen** auf der Startseite; lesen geht ohne PIN) tippt die Person nach **Gelesen und
  verstanden** auf ihren Namen und gibt ihre **PIN** ein (wie beim Stempeln; falsche Versuche zählen
  wie beim Stempeln). Die Bestätigung gilt für diese Person.
- **Geändert**: Wird die **Datei, der Link oder der Text** eines Eintrags geändert, gilt das als neue Fassung – alle
  müssen neu bestätigen; bei den Personen steht dann „Frühere Fassung bestätigt am …“. Titel, Beschreibung, „Stand vom“
  oder die Kategorie zu ändern fragt nicht neu. Wurde ein Eintrag geändert, während jemand ihn offen hatte, nimmt die App
  die Bestätigung nicht an („Der Eintrag wurde inzwischen geändert …“) und zeigt die neue Fassung – so bestätigt niemand
  eine Fassung, die er nicht gesehen hat (am Tablet, bevor die PIN geprüft wird).
- **Wer hat bestätigt?** (Leitung und Träger): je Eintrag die Mitarbeitenden der Einrichtung, die heute angestellt sind
  und den Eintrag sehen können – mit dem eigenen Konto (nach dessen Rolle) oder am Tablet (bei „Wer sieht …?“ ohne
  „Tablet“ also nur, wessen Rolle angehakt ist), aufgeteilt in **noch nicht bestätigt**, **nur frühere
  Fassung** und **bestätigt** (mit Datum und ob am Tablet oder mit eigenem Zugang). Wer bestätigt hat und inzwischen
  ausgeschieden ist, steht mit Hinweis dabei, ebenso Aushilfen aus anderen Einrichtungen, die einen eigenen Eintrag der
  Einrichtung am Tablet bestätigt haben. Bei Einträgen des Trägers für alle Einrichtungen stehen nur die eigenen
  Mitarbeitenden der Einrichtung in der Liste. **Nachweis drucken** gibt die Liste als Ausdruck bzw. PDF aus, mit der
  Fassung und dem Tag, seit dem sie gilt („Fassung 2 vom …“).

### Wer was darf

| Wer | Was |
|---|---|
| Träger | alles, in der gewählten Einrichtung; zusätzlich Einträge **für alle Einrichtungen** |
| Leitung (Recht „Wissen: pflegen“, voreingestellt an) | Einträge und Kategorien der Einrichtung pflegen, sehen, wer bestätigt hat |
| Mitarbeiter, Gruppenleitung (Recht „Wissen lesen“ hat jedes Konto), Tablet | lesen und „Gelesen und verstanden“ bestätigen |

Das Recht „Wissen: pflegen“ steht auf der Seite **Rechte und Rollen** (Bereich „Wissen“).

### Datenschutz und Löschen

- Die Einträge selbst enthalten keine Daten von Kindern oder Mitarbeitern; sie gehören zur Einrichtung und würden mit ihr
  gelöscht. Ein gelöschter Eintrag nimmt seine Lesebestätigungen mit – **vor dem Löschen eines Eintrags den Nachweis
  drucken**, wenn er noch gebraucht wird.
- Die **Lesebestätigungen** sind personenbezogen (wer hat was wann gelesen) und zugleich der Nachweis einer Unterweisung
  (z. B. Kinderschutzkonzept, Hygieneplan, Aufsichtspflicht). Sie gehören deshalb wie die Fortbildungsnachweise zu
  **„Beurteilungen und Zeugnisse“** (voreingestellt 3 Jahre nach dem Ende des Jahres, in dem die Person ausgeschieden ist;
  Mehr → Datenschutz & Löschen, siehe Abschnitt „Löschfristen“); „Endgültig löschen“ im Archiv der Seite *Mitarbeitende* löscht sie
  sofort mit.

## 31. Schulbezirke (Straßenliste der Stadt)

Mit der Straßenliste der Stadt (welche Hausnummern welcher Straße zu welchem Grundschulbezirk gehören) zeigt die
Kinderakte, zu welchem **Schulbezirk** die Adresse eines Kindes gehört, und die Liste der Schulkinder lässt sich nach
Bezirk ordnen und drucken.

### Liste hochladen und pflegen (Einstellungen → Kinder → Schulbezirke)

- **Wer:** die eigene Liste der Einrichtung pflegen Leitung und Träger (Recht „Einstellungen der Einrichtung“). Der Träger
  kann außerdem eine **Liste für alle Einrichtungen** hinterlegen (Recht „Einstellungen anderer Einrichtungen“); sie gilt
  für jede Einrichtung ohne eigene Liste. Die Leitung sieht die Liste des Trägers und kann sie herunterladen.
- **Hochladen:** PDF mit Text (z. B. die Liste der Stadtverwaltung) oder CSV (Semikolon oder Komma, UTF-8 oder
  Windows-Zeichensatz). Eine **Excel-Datei** bitte zuerst als CSV speichern. Höchstens 10 MB (weniger als die 30 MB anderer
  Dateien: so bleibt das Lesen einer PDF im Speicher des Leseprozesses) und 20 000 Zeilen. Eine gescannte PDF ohne Text
  lässt sich nicht lesen.
- **CSV-Spalten** (erste Zeile): `Straße; von; bis; Seite; Bezirk; Schule; Prüfen; Hinweis` – so sieht auch der
  Download aus. Es geht auch kürzer: `Straße; Hausnummer; Bezirk` mit Hausnummern wie `2-14` oder `1-3 A`. „Seite“ ist
  `gerade`, `ungerade` oder `alle`; leer heißt: aus den Hausnummern (beide gerade → gerade Seite, beide ungerade →
  ungerade Seite, gemischt → alle). Bezirk-Nummern werden zweistellig („1“ und „01“ sind derselbe Bezirk – Excel macht
  aus „02“ gern „2“).
- **Vorschau:** Die Datei wird auf dem Server gelesen, aber noch nicht gespeichert. Gelb markiert sind Zeilen, die mit der
  Vorlage verglichen werden sollten: **„Nummer unklar“** (nach dem Bereich steht noch eine Zahl, z. B. „1- 23 1“; der
  Bereich davor wird genommen), **„Bereich war umgedreht“** (z. B. „22 - 14“ wird zu 14–22) und **„überschneidet sich mit
  anderem Bezirk“** (gleiche Straße und Seite, Bereiche überlappen, verschiedene Bezirke). Rot: unvollständige Zeilen;
  sie müssen vor dem Speichern korrigiert oder gelöscht werden. Zeilen lassen sich einzeln bearbeiten, löschen und
  hinzufügen; „Geprüft“ nimmt die gelbe Markierung weg. Zeilen der Datei, die nicht erkannt wurden, stehen über der
  Tabelle.
- **Bezirke und Schulen:** Jeder Bezirk bekommt den Namen der Schule (aus der Legende der PDF vorgeschlagen, z. B.
  „1 Zeyherschule“ → Bezirk 01) und optional die Schule aus den **Kontakten**. Für die eigene Liste: die Schulen, die
  auch als „künftige Schule“ wählbar sind; für die Liste des Trägers: die Schulen des Trägers für alle Einrichtungen.
- **Speichern** ersetzt die gespeicherte Liste vollständig (mit Rückfrage), mit Name und **Stand** (z. B. „2021“ oder
  „01.09.2021“). **Als CSV herunterladen** liefert die gespeicherte Liste im Format, das das Hochladen wieder liest.
- **Sicherheit:** Hochgeladene Dateien gelten als nicht vertrauenswürdig. Eine PDF wird in einem **eigenen Node-Prozess**
  gelesen (ohne Skripte, Schriften oder Formulare, ohne die Umgebungsvariablen des Servers), nie im Server selbst: Vorab
  werden alle mit **Flate** komprimierten Bereiche bis zum Ende ihrer Daten entpackt und nur gezählt (zusammen höchstens
  96 MB, gelesen höchstens die doppelte Dateigröße – eine „Zip-Bombe“ wird so sofort abgelehnt, auch hinter einem falschen
  „endstream“, einer falschen Längenangabe oder dem Wort „stream“ in einem Text außerhalb ihrer eigenen Beschreibung).
  Andere Kompressionen (LZW, RunLength, Ketten, die nicht mit Flate beginnen, ein Filter per Verweis) und Fälle, in denen
  die Beschreibung eines Bereichs so verschleiert ist, dass die Vorprüfung ihn nicht erkennt, prüft sie nicht; für sie
  wie für alles andere gilt die Speichergrenze: Der Leseprozess prüft alle 15 ms seinen
  eigenen Speicher und beendet sich über 320 MB selbst. Der Server beendet ihn außerdem, wenn er länger als 20 Sekunden
  braucht oder nicht mehr antwortet; mehr als 300 Seiten
  werden abgelehnt. Es wird immer nur **eine PDF gleichzeitig** gelesen (sonst: „Bitte gleich noch einmal versuchen“).
  Zeilen über 300 Zeichen gelten als „nicht erkannt“; leere Zeilen (auch die „;;;“-Zeilen aus Excel) werden beim Lesen
  übersprungen, und mehr als 50 000 Zeilen mit Inhalt werden nicht gelesen (Hinweis in der Vorschau). Die hochgeladene
  Datei selbst wird nicht gespeichert. Der Server muss als `node .output/server/index.mjs` gestartet werden (wie im
  Docker-Image), sonst findet er pdf.js nicht und meldet das im Log.
- **Speicher des Containers:** Die App läuft mit höchstens **1024 MB** für alles. Der Server selbst braucht etwa
  150–300 MB; der Leseprozess für eine PDF darf höchstens 320 MB belegen (JavaScript-Speicher 160 MB) und wird darüber
  sofort beendet – so bleibt auch mit einer großen Hochladung genug Luft, damit der Container nie den Server selbst
  beendet. Die echte Straßenliste (8 Seiten) braucht etwa 110 MB. Wer den Container kleiner macht, muss diese Werte
  (server/lib/pdfText.ts, `PDF_TEXT_LIMITS`) mit verkleinern.
- **Bezirk-Nummern** dürfen nur Buchstaben, Ziffern, Leerzeichen, Punkt, Bindestrich und Schrägstrich enthalten (höchstens
  10 Zeichen); Zeilen mit anderen Bezirken gelten beim Hochladen als „nicht erkannt“.

### In der Kinderakte

- In den Stammdaten steht im Feld **„Schulbezirk“** der Bezirk laut Liste, z. B. **„02 – Südstadtschule“**, darunter klein
  „laut Straßenliste, Stand 2021“. Das sehen alle, die die Akte sehen (auch am Tablet). Es wird bei jedem Öffnen aus der
  Adresse berechnet (nicht gespeichert): Ändert sich die Adresse oder die Liste, ändert sich die Anzeige.
- **Von Hand:** Wer die Stammdaten ändern darf, kann im selben Feld etwas eintragen; das gilt dann vor der Liste
  („von Hand eingetragen“, bei einem anderen Bezirk mit „– laut Straßenliste: 02 – Südstadtschule“). Wird das Feld wieder
  geleert, steht dort wieder der Bezirk laut Liste. Der Ausdruck der Akte zeigt dasselbe. Die Liste „Schulkinder zum
  1.9.“ richtet sich immer nach der Adresse, nicht nach dem Eintrag von Hand.
- Gelesen wird die erste Zeile der Adresse mit Hausnummer (Straße, Nummer, Buchstabe wie „12a“ oder „3 A“); Zeilen mit
  Postleitzahl werden übersprungen, Postleitzahl und Ort in derselben Zeile („Ahornweg 12 68723 Stadt“) abgeschnitten.
  Verglichen wird ohne Groß-/Kleinschreibung, „ß“ = „ss“, „ä“ = „ae“ usw., „Str.“/„Str“/„Strasse“ = „Straße“,
  Bindestriche und Leerzeichen zählen nicht. Abgeschnittene Namen der Liste (z. B. „Clementine-Bassermann-St“: endet
  auf „-St“/„Str“ oder ist sehr lang ohne „-straße“, „-weg“ usw. am Ende) passen als Anfang, wenn nur ein solcher Name
  so anfängt – ein vollständiger Name wie „Am Alten Rathaus“ steht nie für „Am Alten Rathausplatz“, und eine Adresse mit
  weiteren Zahlen (die nicht als Hausnummer gelesen wurden) wird nie so zugeordnet. „bis 14“ schließt 14a ein,
  „bis 3 A“ schließt 3a ein, aber nicht 3b.
- **„Adresse nicht in der Straßenliste“:** Straße oder Hausnummer kommt nicht vor (oder die Adresse liegt in einer anderen
  Stadt – die Liste kennt keine Postleitzahl). **„nicht eindeutig: 01, 03 – bitte von Hand eintragen“:** mehrere Zeilen
  verschiedener Bezirke passen (Überschneidung in der Liste, oder Adresse ohne Hausnummer in einer geteilten Straße).
- **„Als künftige Schule übernehmen“** (beim Schulbezirk): Hat der Bezirk eine Schule aus den Kontakten und das Kind noch keine „künftige Schule“, trägt ein
  Klick diese Schule ein (wer die Stammdaten ändern darf, auch am entsperrten Tablet). Automatisch wird nie etwas
  eingetragen.

### Liste der Schulkinder

Kinder → Belegung → **„Schulkinder zum 1.9.“** zeigt, sobald eine Liste gilt, die Spalte **Schulbezirk**, die Anzahl je
Bezirk, einen Filter nach Bezirk, **„nach Schulbezirk gruppieren“** und **„Nach Schulbezirk drucken“** (eine Liste je
Bezirk mit Anzahl).

### Datenschutz

Die Straßenlisten enthalten keine personenbezogenen Daten. Der Bezirk eines Kindes wird nur auf dem Server und nur für
Kinder berechnet, die die Person ohnehin sehen darf, und nirgends gespeichert. Die eigene Liste gehört zur Einrichtung
und würde mit ihr gelöscht; eine Schule, die aus den Kontakten gelöscht wird, verschwindet aus der Zuordnung des Bezirks.

## 32. Infogespräche, Bewerbungen und Hospitationen

**Wo:** Die **Infogespräche** mit Familien stehen unter **Kinder → Planung → Infogespräche** (neben den Vormerkungen),
die **Bewerbungen, Hospitationen und Praktika** unter **Mitarbeitende → Bewerbungen & Hospitationen** (neben der
Mitarbeiterliste). Beides gibt es nicht am Tablet.

**Recht:** „Infogespräche & Hospitationen: führen“ (Rechte und Rollen, voreingestellt für Leitung; der Träger darf es
immer). Es schließt „Hospitationen und Bewerbungen ansehen“ ein. Dieses Recht allein (voreingestellt aus) kann z. B. eine
Gruppenleitung bekommen: Sie sieht dann die offenen und abgesagten Bewerbungen und Hospitationen mit Terminen, Notizen,
Dokumenten und Bögen, ändert aber nichts (Menüpunkt „Bewerbungen & Hospitationen“). Von Eingestellten sieht sie nur Art,
Termine, Stand und den Verweis auf die Personalakte. Rollen, deren Rechte schon gespeichert waren, bekommen die
Voreinstellung ohne Umstellung. Jede Einrichtung sieht nur ihre eigenen Einträge.

**Infogespräch:** Datum (und Uhrzeit), Familie, Telefon, E-Mail (wird geprüft), Kind (Vor- und Nachname, Geburtsdatum),
gewünschter Beginn, geführt von (jemand aus dem Team oder ein Name), Notizen (nur Text, höchstens 2000 Zeichen; bitte
nur Sachliches). Dazu **Dokumente** (PDF, JPG, PNG bis 30 MB, die Art wird an den ersten Bytes erkannt; „Aus Vorlage
ausfüllen“ und „Bearbeiten“ wie in der Kinderakte) und **Bögen** aus den Vorlagen der neuen Art „Infogespräche“
(Dokumente → Vorlagen). Stand: offen, abgesagt oder als Vormerkung übernommen.

**Als Vormerkung übernehmen** (braucht zusätzlich das Recht, Kinder anzulegen, mit eigenem Zugang): Das Kind wird als
Vormerkung angelegt (Name, Geburtsdatum – im Dialog bestätigt –, gewünschter Beginn als geplanter Eintritt, Datum des
Infogesprächs, Notizen als Notiz der Akte), die Familie als Bezugsperson (Telefon, E-Mail). Die Dokumente
kommen mit der gewählten Dokumentart (voreingestellt „Sonstiges“) in die Kinderakte, die Bögen in die Bögen der
Kinderakte (mit dem Hinweis „aus dem Infogespräch“; nur zum Lesen und nur für Leitung und Träger – nicht für die
Gruppe und nicht am Tablet; sie lassen sich dort weder freischalten noch löschen und gehen mit der Kinderakte). Der
Eintrag bleibt als „übernommen“ mit einem Link zur Akte stehen, behält aber nur Datum, Uhrzeit und Stand: Namen,
Kontakt und Notizen stehen ab dann nur noch in der Kinderakte (mit deren Rechten; zieht das Kind in eine andere
Einrichtung um, steht hier nur noch „nicht mehr in dieser Einrichtung“). Er lässt sich nicht mehr ändern und wird mit
der Kinderakte gelöscht.

**Bewerbung, Hospitation, Praktikum:** Name, Telefon, E-Mail, Art, begleitet von (Mentor), Notizen und Einschätzung,
**Termine** (bis zu 30 Tage mit Uhrzeit von–bis), Dokumente und Bögen aus Vorlagen der Art „Hospitationen“. **Absagen**
merkt den Tag der Absage, „Wieder öffnen“ nimmt sie zurück. **Einstellen** (braucht zusätzlich das Recht, Mitarbeiter
anzulegen) legt die Person als Mitarbeiter an (Name, Kürzel, Beginn, Wochenstunden, Gruppe) – die Vertragsangaben
ergänzt der Träger. Telefon und E-Mail kommen in „Anschrift und Kontakt“, wenn man dieses Recht hat; sonst bleiben sie
im Eintrag der Bewerbung (nur mit dem Recht „führen“ sichtbar), und das Fenster weist darauf hin. Zieht die
Person später in eine andere Einrichtung um, verlassen Telefon und E-Mail den Eintrag: Hat, wer den Umzug macht, das
Recht „Anschrift und Kontakt“, kommen sie in die Personalakte (wo dort noch nichts steht); sonst werden sie nur gelöscht. Die Dokumente kommen in ein gewähltes Fach der
Personalakte, für das man das Recht hat (voreingestellt „Bewerbung“, sonst das erste erlaubte), die Bögen erscheinen in
der Personalakte unter Nachweise als „Bögen aus der Bewerbung“ (nur lesen; sichtbar mit dem Fach „Bewerbung“
oder dem Recht „Infogespräche & Hospitationen führen“). Der Eintrag bleibt als „eingestellt“ stehen (ein Tag der Absage
entfällt) und behält nur Art, Termine, Stand und den Verweis: Name, Notizen und Einschätzung stehen ab dann nur in der
Personalakte. Er gehört dann zu den „Beurteilungen und Zeugnissen“ der Person (gelöscht mit dieser Frist, zusammen mit
den übernommenen Bögen).

**Löschfristen:** Die App löscht nichts von selbst. Unter Mehr → Datenschutz & Löschen (Träger) erscheinen
- Infogespräche, die **nicht** übernommen wurden (offen oder abgesagt): löschbar **12 Monate nach dem Gesprächstag**
  (einstellbar 1–60 Monate unter Mehr → Datenschutz & Löschen → Fristen);
- abgesagte Bewerbungen, Hospitationen und Praktika: löschbar **6 Monate nach der Absage** (einstellbar 1–24 Monate).
  Hintergrund: Ansprüche nach § 15 Abs. 4 AGG sind binnen 2 Monaten schriftlich geltend zu machen, die Klage binnen
  3 weiterer Monate (§ 61b ArbGG); 6 Monate lassen Zeit für den Postweg. Bitte im Zweifel mit dem Datenschutz klären;
- offene Einträge **ohne Abschluss**, die 12 Monate lang nicht geändert wurden (einstellbar 1–60 Monate; letzte
  Änderung oder letzter Termin; neue Dokumente und Bögen zählen als Änderung): sofort löschbar, damit sie nicht
  vergessen werden.
Löschen entfernt den Eintrag mit Terminen, Dokumenten und Bögen; die Datenbank schreibt die Löschung sofort fest (wie bei
den anderen Dokumenten). Auch die Leitung kann einen Eintrag jederzeit selbst löschen („Eintrag löschen“).

## 33. Dienstplan bearbeiten: Aufbau der Seite und Ausdruck

Beim Bearbeiten (Leitung, Träger, wer den Dienstplan bearbeiten darf, auch am Tablet nach „Dienstplan bearbeiten“) soll
möglichst viel vom Plan zu sehen sein. Darum steht über dem Plan nur noch wenig:

- **Eine Kopfzeile** für Monat (mit Pfeilen), Stand („Freigegeben“ bzw. „Entwurf“, die Zahl der Änderungen), die
  Knöpfe zum Eintragen (Dienste, die häufigen Codes, **„Weitere ▾“**, **„Löschen ▾“**, „Aushilfe hinzufügen“), die
  Gruppe („alle Gruppen“ oder eine Gruppe), **„Info-Spalten ausblenden“**, **„Dienste als Kürzel“**, **„Offen (n)“**,
  „Änderungen verwerfen…“, **„Rückgängig“ / „Wiederholen“**,
  „Freigeben“ und „Drucken“.
  Sie nimmt eine bis drei Zeilen ein, je nach Breite des Bildschirms (auf einem großen Bildschirm meist eine oder zwei,
  auf Tablet und kleinem Laptop mehr); kein Knopf fällt weg. Der
  Hinweis zum Auswählen („Zelle anklicken · Umschalt+Klick …“) steht als Symbol mit Tooltip da; sind Zellen
  ausgewählt, steht an derselben Stelle die Zahl der ausgewählten Zellen (Tooltip „n Zellen ausgewählt“) – gleich breit
  wie das Symbol, damit sich die Kopfzeile beim ersten Klick nicht verschiebt.
- **Häufige Codes als Knopf, der Rest unter „Weitere ▾“**: Als Knopf stehen Urlaub, Krank, Kind krank, ÜF, Büro, VZ,
  Arzt und Fortbildung (in ihrer gewohnten Reihenfolge; maßgeblich ist der Code, nicht seine Bezeichnung – ein
  umbenannter Code bleibt, wo er hingehört). Alle anderen Codes (Sonderurlaub, Mutterschutz, Beschäftigungsverbot,
  Schule, sonstiges und eigene Codes) und „Sonderdienst…“ stehen im Menü **„Weitere ▾“**; sie tun dort genau dasselbe
  wie vorher als Knopf (Codes mit „…“ fragen nach der Zeit, was zur Auswahl nicht passt, ist ausgegraut). Wer die
  Krankheitstage nicht sehen darf, hat wie bisher den Knopf „Krank melden“.
- **„Löschen ▾“** fasst **„Leeren“** und **„Nur Dienste löschen“** in einem Menü zusammen; beide fragen wie bisher
  nach, „Nur Dienste löschen“ gilt ohne Auswahl wie bisher für den ganzen angezeigten Monat (siehe unten).
- **„Leiste einklappen“**: Der kleine Pfeil-Knopf am Ende der Knöpfe klappt die Leiste ein. Dann bleiben nur Monat,
  Stand, die Auswahl („n Zellen ausgewählt“ bzw. das Symbol), die Gruppe und „Aushilfe hinzufügen“ – der Plan bekommt
  mehr Platz. Derselbe Knopf („Leiste ausklappen“) holt alles zurück. Das Gerät merkt sich die Wahl (wie
  „Info-Spalten ausblenden“); am Anfang ist die Leiste ausgeklappt. **Wählt man bei eingeklappter Leiste eine Zelle
  aus, erscheinen die Knöpfe als schwebende Leiste direkt unter der Kopfzeile über dem Plan** (eine Zeile, auf
  schmaleren Bildschirmen seitlich verschiebbar; sie verdeckt nur die Kopfzeile des Plans, nie die erste Tageszeile, und
  nimmt erst kurz nach dem Erscheinen Klicks an, damit ein Doppelklick die Zelle trifft), solange Zellen
  ausgewählt sind (ist die Auswahl weg, z. B. nach einem Monats- oder Gruppenwechsel, verschwindet sie wieder); der
  Plan selbst rutscht dabei nicht nach unten, ein Doppelklick trifft also die angeklickte Zelle. Die gemerkte Wahl
  bleibt „eingeklappt“. Mit dem Pfeil-Knopf lässt sich die schwebende Leiste während einer Auswahl wegklappen; die
  nächste Auswahl (eine andere Zelle) zeigt sie wieder. **Am Handy** (schmaler als 768 px) erscheint sie nicht von
  selbst – sie würde mehrere Zeilen des Plans verdecken; dort klappt der Pfeil-Knopf die Leiste aus. Doppelklick, F2
  und Enter zum Zeit-Eintippen und das Menü an der Zelle funktionieren auch bei eingeklappter Leiste.
- **„Offen (n)“** (nicht am Tablet): die eigenen offenen Sachen wie im Kasten „Offen für dich“ auf „Mein Dienstplan“
  (Abschnitt 23, mit den Pflichtterminen zum Bestätigen), seitlich geöffnet. Der Knopf fehlt, solange nichts offen ist.
- **Eine schmale Hinweiszeile** (nur wenn es etwas zu sagen gibt), z. B. „Was noch fehlt: 2 Punkte · Freigegeben am
  27.11.2026, 08:44 von … · Benachrichtigt: 5 (2 ungelesen, 3 gelesen)“. Ein Klick klappt sie auf: der Link zu „Was
  noch fehlt“ in den Einstellungen und wer bei der letzten Freigabe benachrichtigt wurde und ob gelesen. („Was noch
  fehlt“ zeigt die Zeile nicht am Tablet.)
- **Kopfzeile und Datumsspalte bleiben stehen**: Beim Blättern im Plan bleiben die Namen oben und die Tage links
  sichtbar (im Büro wie am Tablet).
- **Schwarze Linien** (seit 14.12.2026): Die Striche zwischen den Tagen und den Mitarbeitern sind schwarz – am
  Bildschirm, im Ausdruck und im PDF (auch am Tablet). Die Wochenzeile („KW …“) ist oben und unten mit einer etwas
  dickeren Linie abgesetzt. Farben der Einträge, hervorgehobene Tage, Auswahl und Änderungsrahmen bleiben wie bisher.
- **Tagesübersicht seitlich**: Ein Klick auf ein Datum öffnet die Tagesübersicht rechts neben dem Plan (statt darunter);
  ein Klick auf ein anderes Datum zeigt diesen Tag. **Esc** oder das Kreuz schließt sie (Esc in einem Info-Feld des
  Plans gehört dem Feld), danach steht der Fokus wieder auf dem Datum. Der Plan bleibt dabei bedienbar; auf einem
  Laptop-Bildschirm nimmt die Übersicht höchstens etwa 40 % der Breite ein (ihre Zeitleiste lässt sich seitlich
  schieben, wenn sie mehr braucht). Bei ausgeblendeten Info-Spalten zeigt sie auch die Info-Texte und Ereignisse des
  Tages. Wer den Plan bearbeitet (auch am Tablet), findet oben in der Übersicht **„Tagesvorlage einsetzen“** und
  **„Als Tagesvorlage speichern“** (siehe Abschnitt 13, „Tagesvorlagen“), wer den Kalender bearbeitet „Termin eintragen“.
- **Info-Spalten** zwei Zeilen hoch, ganz auf Klick, oder ganz ausgeblendet: siehe Abschnitt 17, „Info-Spalten“.

Am Bearbeiten selbst (Auswählen, Eintragen, Warnungen, Freigeben) und an den Rechten ändert sich nichts.

### Dienst ändern: einfach den neuen Dienst wählen

Seit 04.12.2026 muss ein Dienst zum Ändern nicht mehr erst gelöscht werden: Zelle(n) auswählen und den neuen Dienst
wählen (einen Dienst-Knopf, „Sonderdienst…“ oder die Zeit direkt eintippen), z. B. aus 7:00–13:15 wird 7:45–16:00.

- **Überschneidet sich** der neue Dienst oder Sonderdienst mit einem Dienst oder Sonderdienst der Zelle, **ersetzt** er
  ihn (auch mehrere, z. B. beide Teile eines geteilten Dienstes). Die Pause des alten Dienstes geht mit. Eine
  **zusätzliche Pause**, die im alten Dienst lag, bleibt nur, wenn sie auch im neuen (oder einem verbleibenden) Dienst
  liegt und sich nicht mit dessen Pause überschneidet – sonst geht sie mit; eine Pause ohne Dienst bleibt nie stehen.
- **Ohne Überschneidung** kommt der Dienst wie bisher dazu, ein geteilter Dienst (z. B. 7–11 und 15–17) geht also
  weiterhin.
- **Stehen bleiben** VZ, Büro, Arzt und die anderen Codes mit Uhrzeit. Überschneidet sich der neue Dienst mit einem
  davon so, dass es nicht erlaubt ist (z. B. mit Arzt), wird die Zelle wie bisher abgelehnt („überschneidet sich mit
  einem vorhandenen Eintrag – erst diesen Eintrag ändern oder entfernen“); es wird nichts heimlich gelöscht. VZ und
  Büro dürfen weiter im Dienst liegen. Urlaub, Krank und andere ganztägige Abwesenheiten ersetzt ein Dienst wie bisher.
- **Nur Dienste und Sonderdienste ersetzen**: Eine zusätzliche Pause oder ein Code mit Uhrzeit (Büro, VZ, Arzt …)
  kommt wie bisher dazu und wird abgelehnt, wenn die Überschneidung nicht erlaubt ist (z. B. Arzt im Dienst, zwei VZ
  übereinander, zwei Pausen übereinander); VZ oder Büro im Dienst bleibt erlaubt.
- **Derselbe Dienst noch einmal** (gleiche Art, gleiche Zeiten, gleiche Pause) ändert nichts: Der Eintrag bleibt mit
  Notiz, Homeoffice und „→ Gruppe“, im freigegebenen Monat wird nichts protokolliert.
- **Notiz, Homeoffice und „→ Gruppe“** des ersetzten Dienstes übernimmt der neue, wenn man dafür nichts Eigenes
  angibt; ob er als Personal zählt, richtet sich nach dem neuen Dienst.
- Die **Pause des neuen Dienstes** darf sich nicht mit einer zusätzlichen Pause überschneiden, die stehen bleibt
  (z. B. in einer VZ) – sonst wird abgelehnt („Die Pause überschneidet sich mit einer anderen Pause.“).
- **Mehrere Zellen** werden jede für sich entschieden (in der einen ersetzt, in der anderen dazu). Wird eine Zelle
  abgelehnt, bleibt wie bisher die ganze Auswahl unverändert.
- In einem **freigegebenen Monat** steht jede geänderte Zelle einmal im Änderungsprotokoll (vorher/nachher, „geändert“).
- Genauso im **Vorlagen-Editor** (Dienstplanvorlagen und Tagesvorlagen bearbeiten) und am **Tablet** nach „Dienstplan
  bearbeiten“. Wie „Tagesvorlage einsetzen“ einen Tag füllt, ändert sich dadurch nicht.

### Zweite Pause direkt im Dialog

Seit 04.12.2026 lässt sich eine zweite Pause direkt im Dialog eintragen – beim Bearbeiten eines Eintrags („Bearbeiten:
9:45–19:00“), bei „Sonderdienst…“ und bei Codes mit Uhrzeit (Büro, VZ, Fortbildung …), auch im Vorlagen-Editor
(Dienstplan- und Tagesvorlagen) und am Tablet:

- Unter „Pause von / Pause bis“ steht der Link **„+ zweite Pause“**; er zeigt die Felder **„2. Pause von / 2. Pause
  bis“**. Leer lassen = keine zweite Pause.
- Die Zeile darunter rechnet mit beiden Pausen, z. B. 9:45–19:00 mit 10:30–10:45 und 12:15–13:00: „Anwesend 9:15 h ·
  Arbeitszeit 8:15 h · Pause laut Gesetz: mind. 30 Min. ✓“. Für das Gesetz (§ 4 ArbZG) zählen beide Pausen zusammen, aber jede nur, wenn sie mindestens 15 Minuten
  lang ist (20 + 10 Minuten ergeben also nur 20 Minuten). Auch der Hinweis „Mehr als 10 Std.“ zieht sie ab.
- Beide Pausen müssen in der Zeit des Eintrags liegen und dürfen sich nicht überschneiden („Die 2. Pause muss
  innerhalb der Arbeitszeit liegen.“, „Die beiden Pausen dürfen sich nicht überschneiden.“); auch mit einer anderen
  Pause des Tages darf sie sich nicht überschneiden.
- **Gespeichert** wird die zweite Pause als **zusätzliche Pause** des Tages (wie über das Menü „Zusätzliche Pause…“) –
  im Plan steht sie wie bisher als eigener Eintrag in eckigen Klammern. Stundenkonto, Anwesenheit/Besetzung, Ausdruck,
  Tooltips und die ArbZG-Hinweise zählen sie darum wie bisher. Eintrag und Pause werden zusammen gespeichert (geht
  etwas nicht, bleibt beides unverändert), im freigegebenen Monat mit einem Eintrag im Änderungsprotokoll.
- **Beim Bearbeiten** zeigt der Dialog eine zusätzliche Pause, die im Eintrag liegt, als „2. Pause“ (gibt es mehrere,
  die früheste; die anderen bleiben eigene Einträge und lassen sich wie bisher anklicken). Felder leeren löscht diese
  Pause, geänderte Zeiten ändern sie.
- **Neu eintragen mit 2. Pause** (Sonderdienst…, Code mit Uhrzeit, Zeit eintippen): Hat die Zelle genau diesen Dienst
  schon, bleibt der Dienst und nur die 2. Pause wird eingetragen oder geändert (dieselbe 2. Pause noch einmal ändert
  nichts). Ersetzt der neue Dienst einen alten, tritt die neue 2. Pause an die Stelle von dessen 2. Pause – es entsteht
  keine dritte Pause, und eine Überschneidung mit der alten wird nicht abgelehnt.
- Die Zeile mit Anwesend/Arbeitszeit zeigt statt der Zahlen, was an der 2. Pause nicht stimmt („Die 2. Pause muss
  innerhalb der Arbeitszeit liegen.“ bzw. „Die beiden Pausen dürfen sich nicht überschneiden.“).
- **Zeit eintippen** (Doppelklick, F2 oder Enter an der Zelle): ein zweites „P“ ist die zweite Pause, z. B.
  „9:45-19 P 10:30-10:45 P 12:15-13“. Mehr als zwei Pausen gehen dort nicht; eine weitere bleibt über „Zusätzliche
  Pause…“ möglich.

### „Nur Dienste löschen“

**„Leeren“** löscht alles in den ausgewählten Zellen, auch Urlaub, Krank, Fortbildung und Schließtage. Einzige
Ausnahme (seit 14.12.2026): Steht an einem Schließtag eine Fortbildung mit Uhrzeit (die Zelle zeigt nur die Uhrzeit auf
der Farbe des Schließtags), nimmt „Leeren“ die Fortbildung weg und der Schließtag bleibt; ein zweites „Leeren“ löscht
dann auch den Schließtag (siehe Abschnitt 17, „Am Schließtag“). Daneben steht
**„Nur Dienste löschen“** (in der Kopfzeile und im Menü an der Zelle; wer „Leeren“ darf, darf auch das – auch am Tablet
nach „Dienstplan bearbeiten“):

- **Gelöscht** werden nur Dienste: Schichten, Sonderdienste, zusätzliche Pausen, VZ und Büro (auch als ganzer Tag und im
  Homeoffice).
- **Stehen bleiben** alle Abwesenheiten und anderen Codes (Urlaub, Krank, Kind krank, Sonderurlaub, Überstundenfrei,
  Fortbildung, Schule, Schließtag, Feiertag, Mutterschutz, Beschäftigungsverbot, Sonstiges), **Arzt** (ein Termin, keine
  Planung), was ein Pflichttermin eingetragen hat, die Buchungen der Schließzeiten und Tage, die eine andere Einrichtung
  plant (Aushilfe dort). Tage, die als „abwesend“ erscheinen (wer die Krankheitstage nicht sehen darf), bleiben ganz
  unberührt und werden nicht mitgezählt.
- **Mit Auswahl** gilt der Knopf für alle Dienste der ausgewählten Zellen, **ohne Auswahl** für den ganzen angezeigten
  Monat (alle Spalten einschließlich der hier geplanten Tage von Aushilfen). Ist oben eine **Gruppe gewählt**, gehen
  genau die Dienste, die für diese Gruppe zählen – so wie die Spalte „anwesend“ der Gruppe sie zählt: die Dienste ihrer
  Mitglieder und die Dienste von Springern und Aushilfen, die für die Gruppe eingetragen sind. Ein Dienst eines
  Mitglieds, der für eine andere Gruppe zählt, bleibt. Eine Pause geht mit dem letzten Dienst der Zelle; bleibt dort ein
  Dienst für eine andere Gruppe, bleibt auch die Pause. Vorher fragt die App mit Zeitraum und Zahl, z. B. „Im Dezember
  2026 (Gruppe Mäuse) 84 Dienste löschen (davon 12 vor heute)? Urlaub, Krank, Fortbildung, Schließtage und andere
  Abwesenheiten bleiben.“ Vergangene Tage werden wie bei „Leeren“ mit gelöscht. Bei mehr als 2000 Zellen auf einmal
  (sehr große Einrichtung) sagt die App „Zu viele Zellen auf einmal …“; dann eine Gruppe wählen oder einen Bereich
  markieren.
- In einem **freigegebenen Monat** sind die Änderungen wie bei „Leeren“ markiert und protokolliert; danach muss neu
  freigegeben werden.

### Ausdruck und PDF auf A4 quer

Im Ausdruck (und im PDF, „PDF herunterladen“) haben die Spalten feste Breiten; lange Einträge brechen in ihrer Spalte
um. Ist der Plan breiter als die Seite, wird er auf Seitenbreite **verkleinert**, höchstens auf 80 %. Braucht ein Plan
mit vielen Personen mehr, wird er **in Teile geteilt**: jeder Teil beginnt auf einer neuen Seite mit Monat, „Teil 1 von
2“ bzw. „Teil 2 von 2“ und denselben Hinweisen wie oben auf der ersten Seite (Freigabe, „Entwurf – … noch nicht
freigegeben“, „enthält interne Termine“, „mit Stunden – nicht aushängen“) – wer nur die Seiten eines Teils aushängt,
sieht das also auch. Die
Datumsspalte und die Namenszeile stehen in jedem Teil, die Info-Spalten (Info 1 mit den Terminen und Ereignissen) im
letzten. Alle Teile haben
dieselbe Größe. Ein Plan mit 25 Personen passt so in zwei Teile. Mit **„Interne Termine mitdrucken“** heißt die PDF-Datei am Ende
„-intern“ (z. B. „Dienstplan-2026-12-intern.pdf“), ebenso beim Jahreskalender („Jahreskalender-2027-intern.pdf“), damit
man sie nicht mit dem Aushang verwechselt.

- **Datumsspalte schmal:** Die Datumsspalte (mit „KW …“ in den Wochenzeilen eines Ausdrucks mit Stunden) ist im Ausdruck
  nur so breit wie ein Datum („Mo 01.12.“) oder die Öffnungszeit des Tages; ein langer Feiertags- oder Schließzeitname
  wird mit „…“ gekürzt, der Name einer Wochenvorlage ebenso, „Übertrag Vormonat“ und „Gesamt Monatsende“ brechen um. So
  bleibt mehr Platz für die Personen, auch wenn der Plan in Teilen gedruckt wird (die Datumsspalte steht in jedem Teil).
- **„anwesend“:** Die Öffnungszeit einer Gruppe in ihrer Spalte „anwesend“ bleibt in der Spalte – am Bildschirm und im
  Ausdruck. Im Ausdruck ist die Spalte dafür etwas breiter und die Zeit etwas kleiner, sodass z. B. „7:15–16:45“ in eine
  Zeile passt; ist sie doch zu breit, bricht sie nach dem Strich um und läuft nie in die Spalte Info 1 mit den
  Terminen. Die ganze Zeit steht auch im Tooltip („Öffnungszeit ‹Gruppe›: 7:15–16:45“).
- **„Dienste als Kürzel“:** Jeder, der den Plan drucken darf, kann auf der Druckseite dieses Häkchen setzen (aus, wenn
  die Seite geöffnet wird; es wird nicht gemerkt, gilt auch für „PDF herunterladen“). Dann steht bei einem Dienst statt
  „7:00–15:00“ sein Kürzel (z. B. „F“) – aber nur, wenn die Zeiten noch die des Dienstes sind. Wurden sie für den Tag
  geändert, wurde die Pause des Dienstes für den Tag entfernt, ist es ein Dienst einer anderen Einrichtung (Aushilfe),
  haben zwei Dienste dasselbe Kürzel oder wurden die Zeiten von Hand eingetragen, stehen wie sonst die Zeiten. Die
  Pausenzeile unter einem Kürzel erscheint nur, wenn die Pause von der des Dienstes abweicht. Abwesenheiten,
  Pausen-Einträge, Homeoffice und Gruppe bleiben gleich; die Legende unten erklärt die Kürzel und nennt dann auch die
  Pause des Dienstes („F = Frühdienst 7:00–15:00, Pause 12:00–12:30“). Am Bildschirm bleibt der Plan unverändert.

### Stunden nur für Planbearbeiter, Ausdruck ohne Stunden

Die **Stunden** im Dienstplan – unter jedem Namen „heute“ und „mit Plan“ (Plus-/Minusstunden), die Wochenzeile „KW …“
mit der **Soll/Ist-Differenz** jeder Person, unten **„Übertrag Vormonat“**, „Dieser Monat“ und „Gesamt Monatsende“, die
erfassten Zeiten („erfasst 7:30“) und „noch … fehlt“ – sowie die Zeile **„Längere Abwesenheit: N Personen“** unter dem
Plan sieht nur, wer den **Dienstplan bearbeiten** darf (Recht „Dienstplan bearbeiten“, also Leitung, Träger und wem es
gegeben wurde; am Tablet die Person, die nach dem PIN „Dienstplan bearbeiten“ gewählt hat, mit den Rechten ihres
Kontos).

- **Alle anderen** – Mitarbeiter im Büro und auf dem Handy („Mein Dienstplan“), das Tablet (Kachel „Dienstplan“ und
  „Dienstplan drucken“), der freigegebene Plan – sehen **nur die Dienste**. Der Server schickt ihnen die Stunden und die
  Zeile gar nicht erst mit (auch keine Namen oder Zeiträume längerer Abwesenheiten); an den Tagen einer längeren
  Abwesenheit ohne Eintrag steht im Plan wie bisher „abwesend“.
- **Das eigene Stundenkonto** bleibt sichtbar, wo es schon war: oben auf „Mein Dienstplan“ im Kasten der
  Zeiterfassung („Stand heute“, „Voraussichtlich Monatsende“ – nur die eigenen Stunden; auf dem Handy in der Karte
  „Heute“, Abschnitt 24). Ebenso sieht jeder unter „Mein
  Dienstplan“ an den eigenen Tagen einer längeren Abwesenheit „Längere Abwesenheit“.
- **Ausdruck und PDF zeigen die Stunden standardmäßig nicht** – für niemanden, auch nicht für die Leitung; nur mit dem
  Häkchen „Stunden mitdrucken“ (nächster Punkt, nur für die, die den Dienstplan bearbeiten dürfen) stehen sie
  darin. Ohne Stunden gibt es im Ausdruck keine Wochenzeilen „KW …“ (zwischen den Wochen bleibt eine Leerzeile; damit
  fehlt dort auch der Name der Wochenvorlage) und keine Zeile „Längere Abwesenheit“; wer ganz abwesend ist, fehlt wie
  bisher im Plan.
- **Tagesübersicht:** Wer an einem Tag in einer längeren Abwesenheit ist, steht in der Tagesübersicht für alle gleich
  nicht – auch an einem Tag mit Urlaub, Fortbildung oder „abwesend“ –, außer es ist dort ein Dienst geplant. Der Server
  schickt dafür nur die betroffenen Tage mit, ohne Grund und ohne Zeitraum.
- **„Stunden mitdrucken (nur für die Leitung)“:** Wer den Dienstplan bearbeiten darf, sieht auf der Druckseite dieses
  Häkchen (aus, wenn die Seite geöffnet wird; es wird nicht gemerkt). Mit Häkchen stehen die Stunden und die Zeile
  „Längere Abwesenheit“ im Ausdruck wie am Bildschirm, die Überschrift jedes Teils sagt in Orange **„mit Stunden –
  nicht aushängen“**, und die PDF-Datei heißt am Ende „-mit-Stunden“ (z. B. „Dienstplan-2026-12-mit-Stunden.pdf“, mit
  internen Terminen „…-intern-mit-Stunden.pdf“). Auch das prüft der Server: Ohne das Recht kommt mit dem Häkchen in der
  Adresse nichts dazu.

### Rückgängig und Wiederholen (seit 14.12.2026)

Wie in Word lässt sich im Dienstplan die **letzte Bearbeitung zurücknehmen** – auch mehrere nacheinander.

- **Wo:** In der Kopfzeile des Plans stehen links neben den Knöpfen zum Eintragen **„Rückgängig“** und **„Wiederholen“**
  (auf schmalen Bildschirmen nur die Pfeil-Symbole). Mit der Tastatur: **Strg+Z** nimmt zurück, **Strg+Y** (oder
  Strg+Umschalt+Z) wiederholt; am Mac ⌘ statt Strg (so steht es dort auch im Tooltip). Das gilt nicht, während man in
  ein Feld tippt (dort nimmt Strg+Z wie gewohnt das Getippte zurück), nicht in einem offenen Fenster oder Menü und nicht
  in der Tagesübersicht, und es wartet, bis eine Bearbeitung gespeichert ist (solange sind die Knöpfe grau). Die Knöpfe
  gibt es überall, wo die Knöpfe zum Eintragen sind – im Büro, am Tablet nach „Dienstplan bearbeiten“ und am Handy in
  der Tabellen-Ansicht.
- **Was genau:** Der Tooltip sagt, welcher Schritt zurückgenommen würde, z. B. „Rückgängig: Anna, Mo 18.01. geändert“,
  „Rückgängig: 3 Felder geändert“, „Rückgängig: Vorlage ‚A-Woche‘ eingesetzt“ oder „Rückgängig: Info 1, Di 19.01.
  geändert“. Ist nichts zurückzunehmen, ist der Knopf grau („Nichts rückgängig zu machen“). Nach dem Klick sagt eine
  Meldung, was zurückgenommen wurde.
- **Was dazugehört:** alles, was man auf der Dienstplan-Seite einträgt – Dienste und Codes in ausgewählte Zellen
  (auch über mehrere Tage), Zeiten und Gruppe eines Eintrags ändern (zusammen ein Schritt), einen Eintrag am Kreuz
  löschen, „Leeren“, „Nur Dienste löschen“, „Krank melden“, eine Wochenvorlage einsetzen (beide Arten, auch „Dienste
  ersetzen“), eine Tagesvorlage einsetzen, Info 1 / Info 2 und Aushilfe hinzufügen oder entfernen. Zurückgenommen wird
  genau der vorherige Stand der Zellen – auch was die App dabei selbst mitgeändert hatte (z. B. ein Schließtag neben
  einer von Hand eingetragenen Fortbildung, eine Fortbildung aus einem Pflichttermin, die Schließtage einer Aushilfe in
  ihrer eigenen Einrichtung, der Name der Wochenvorlage in der Wochenzeile).
- **Nicht dazu gehören:** „Freigeben“ und „Änderungen verwerfen“, Vorlagen speichern, Warnungen abhaken und
  Warnregeln, „Im Dienst erkrankt“, Termine, und alles auf anderen Seiten (Urlaub genehmigen, Kalender,
  Zeiterfassung, Einstellungen).
- **Wie lange:** bis zu **50 Schritte**, solange die Dienstplan-Seite offen ist – auch wenn man den Monat oder die
  Gruppe wechselt. Wer die Seite verlässt oder neu lädt, fängt ohne Verlauf an. Jede neue Bearbeitung nach einem
  „Rückgängig“ verwirft das „Wiederholen“ (wie in Word). Ist die Seite länger als etwa 12 Stunden offen, sind die
  Schritte nicht mehr gespeichert; der erste Versuch sagt es und leert den Verlauf.
- **Zu große Änderungen:** Eine sehr große Bearbeitung (etwa „Nur Dienste löschen“ für den ganzen Monat einer großen
  Einrichtung mit vielen Notizen, mehr als rund 2 MB) wird gespeichert, aber nicht gemerkt. Die App sagt es gleich; der
  Knopf „Rückgängig“ ist dann grau mit dem Tooltip „Die letzte Änderung war zu groß …“, und auch frühere Schritte
  lassen sich nicht mehr zurücknehmen (sonst würde die große Änderung übersprungen). Die nächste Bearbeitung fängt
  einen neuen Verlauf an.
- **Nur die eigenen Bearbeitungen:** Jeder nimmt nur zurück, was er selbst in diesem Fenster gemacht hat. Am Tablet
  gehört der Verlauf zu der Person, die „Dienstplan bearbeiten“ gewählt hat, und nur zu dieser Entsperrung.
- **Sicher:** Ist eine der Zellen, die der Schritt geändert hat, inzwischen anders (durch jemand anderen, durch einen
  selbst in einem anderen Fenster, durch „Im Dienst erkrankt“ oder einen Termin), wird **nichts** zurückgenommen. Die
  Meldung sagt „Inzwischen geändert – kann nicht rückgängig gemacht werden“, und nur wenn es sicher eine andere Person
  war „Inzwischen von jemand anderem geändert – …“. Zellen, die der Schritt nicht geändert hat (z. B. Tage, die eine
  Vorlage übersprungen hat), zählen nicht. Ebenso wird nichts zurückgenommen, wenn eine **Schließzeit** oder ein
  **Pflichttermin** dieser Tage inzwischen geändert, verschoben oder gelöscht wurde („Inzwischen wurde eine Schließzeit
  oder ein Termin dieser Tage geändert – …“; nur der Name einer Schließzeit zählt nicht) – sonst käme z. B. ein Urlaubstag
  außerhalb der Schließzeit oder eine Fortbildung am alten Tag des Termins zurück. Zurückgenommen wird immer ganz oder
  gar nicht. Für „Rückgängig“ gelten dieselben Rechte wie fürs Eintragen (z. B. Krank-Zellen nur, wer die
  Krankheitstage sehen darf; eine Aushilfe lässt sich nur entfernen, wenn sie keine Dienste mehr hat). Wird ein Schritt
  abgelehnt, fällt er aus dem Verlauf (er würde sonst alle älteren blockieren); die älteren bleiben. Nur wenn keine
  Antwort kam (z. B. keine Verbindung), bleibt er und lässt sich noch einmal versuchen.
- **Freigegebener Monat:** Ein „Rückgängig“ ist eine Änderung wie jede andere: Sie steht im Änderungsprotokoll und
  zählt bei den Änderungen bis zur nächsten Freigabe (eine zurückgenommene Änderung fällt dort wieder weg, wenn die
  Zelle wieder wie bei der Freigabe ist). Ins Zugriffsprotokoll (Abschnitt 34) kommt nichts.
- **Technisch:** Update 0169 (Tabelle `plan_undo_steps`). Der Server merkt sich zu jeder Bearbeitung von der
  Dienstplan-Seite den Stand der geänderten Zellen vorher und nachher (mit den Schließzeiten und Terminen dieser Tage);
  der stündliche Lauf löscht Schritte, die älter als 12 Stunden sind (sie sind also nach 12 bis 13 Stunden weg). Je
  Person bleiben höchstens 100 Schritte je Ort (Büro, jede Entsperrung am Tablet) und zusammen höchstens rund 20 MB;
  die ältesten gehen zuerst. Wird eine Person gelöscht oder löscht der Träger einen Teil ihrer Daten (Mehr →
  Datenschutz & Löschen), gehen auch die Schritte mit ihren Zellen weg. Die Schritte enthalten Plandaten wie der Plan
  selbst (auch Krank-Einträge und Sonderurlaub-Texte) und sind darum auch in den **Sicherungen** enthalten, die in
  diesen Stunden entstehen – wie der Plan selbst.

## 34. Zugriffsprotokoll

Die App hält fest, **wer wann** eine Kinderakte oder Personalakte geöffnet, geändert, gedruckt oder gelöscht hat, wer
Listen ausgegeben hat und wer sich angemeldet hat. So lässt sich bei einer Frage der Eltern, einer Beschwerde oder einer
Prüfung durch die Datenschutzaufsicht nachvollziehen, wer Zugriff hatte. **Inhalte stehen nie im Protokoll** – kein
Befund, keine Notiz, kein Dokumenttitel, kein Passwort, keine PIN; nur *wer*, *wann*, *mit welchem Gerät*, *was* und
*wessen Daten*.

- **Wo:** *Mehr → Zugriffsprotokoll*. Nur der **Träger** sieht es (das Recht „Zugriffsprotokoll ansehen“ ist fest beim
  Träger und lässt sich niemandem geben, auch nicht der Leitung; auf der Seite *Rechte* steht es grau). Ein Link steht
  auch unter *Mehr → Datenschutz & Löschen → Fristen*.
- **Was festgehalten wird:**
  - **Kinderakten:** Akte öffnen, ändern (Stammdaten, Gesundheit, Einwilligungen, Kontakte, Dokumente, Entwicklung,
    Elterngespräche, Notizen, Bögen, PDF-Formulare, Unfallanzeigen, Gruppenwechsel, Abmelden …), anlegen (auch aus einem
    Infogespräch), in eine andere Einrichtung verschieben, drucken („Kinderakte drucken“ mit den gewählten Teilen, ein
    Bogen, eine Unfallanzeige), ein Dokument öffnen oder herunterladen (ein **vertrauliches** Dokument ist eigens als
    „vertraulich“ vermerkt), eine **vertrauliche Notiz** einer anderen Person lesen („Vertrauliche Notiz gelesen“, ohne
    den Text), Bögen und PDF-Formulare öffnen, Unfallanzeigen und ihre Anhänge öffnen, Meldungen nach
    **§ 34 IfSG** (öffnen, eintragen, drucken, löschen), Akte löschen (auch nach Löschfrist), die **Datenauskunft**
    („Datenexport erstellt“, jedes Mal).
  - **Personalakten:** Personalakte öffnen, ändern (Stammdaten, Vertrag, Lohn, Notfallkontakte, Kinder, Dokumente und
    Pflichtdokumente, Einsicht in Pflichtdokumente wie das Führungszeugnis, Pflichttermine, Fortbildungen,
    **Mitarbeitergespräche**, **Unfallanzeigen** mit Anhängen, BEM, Mutterschutz, Elternzeit, längere Abwesenheit,
    Einrichtung), anlegen (auch aus einer Bewerbung), drucken (Mitarbeitergespräch, Unfallanzeige, BEM-Einladung), ein
    Dokument öffnen oder herunterladen (mit dem Ordner), löschen (endgültig oder nach Löschfrist); Bewerbungen öffnen,
    ihre Unterlagen öffnen, Bewerbungen löschen, die **Datenauskunft** („Datenexport erstellt“, jedes Mal; auch für einen
    Zugang ohne Mitarbeiter-Eintrag).
  - **Listen und Ausgaben:** Excel-Dateien (Mitarbeiterlisten, Kasse), *Übersicht der Kinder* (am Bildschirm und als
    Ausdruck), Mitarbeiterlisten, die Notfallkontakte der Mitarbeitenden (Ausdruck im Büro, Liste am Tablet), die Liste der
    **Krankheitstage** und die Liste der **Unfälle** (am Bildschirm und als Ausdruck), das **Herunterladen der
    Datensicherung** und der Ausdruck bzw. die Excel-Datei des Zugriffsprotokolls selbst. Mitarbeiterlisten stehen mit
    ihrem Namen da – gib Listen also keine Namen, die selbst etwas über Personen verraten.
  - **Zugang:** Anmeldungen und **fehlgeschlagene Anmeldungen** (falsches Passwort, gesperrt, deaktiviert, ausgeschieden,
    unbekannter Benutzername – der eingetippte Name wird dabei **nicht** gespeichert), Passwort ändern und zurücksetzen,
    Tablet-PIN setzen/löschen/entsperren, Tablet-Aufschließen mit PIN (auch die falschen Versuche), Konten anlegen und
    ändern (Rolle, aktiv, verknüpfte Person, Benutzername), Rechte der Rollen und Ausnahmen einzelner Personen, „Nur
    Kinderzahlen“, der Lesezugriff zwischen Gruppen und die Tablet-Einstellungen. Der Versuch, mit dem ein Konto oder eine
    PIN **gesperrt** wird, steht immer eigens da („jetzt gesperrt“) – auch wenn die Sperre beim Stempeln, beim
    Unterschreiben oder bei der Passwortabfrage für „Meine Tablet-PIN“ entstand. Zum zweiten Anmeldeschritt (Abschnitt 35):
    „Zweiten Anmeldeschritt eingerichtet“, „Zweiten Anmeldeschritt zurückgesetzt“ (beim betroffenen Konto, mit wer),
    „Anmeldung mit Wiederherstellungs-Code“, „Neue Wiederherstellungs-Codes erstellt“, ein falscher Code („falscher Code
    (zweiter Anmeldeschritt)“) und „Auf allen anderen Geräten abgemeldet“. Eine Anmeldung mit Code steht als „Anmeldung“
    mit dem Zusatz „mit zweitem Anmeldeschritt“ da. Codes und Schlüssel stehen nie im Protokoll. Das Notfall-Zurücksetzen
    über den Server (Abschnitt 7) steht als „Betreiber (ADMIN_RESET_PASSWORD)“ da. Zum Sicherungs-Passwort (Abschnitt 5):
    „Sicherungs-Passwort festgelegt“, „Sicherungs-Passwort geändert“, „Sicherungs-Passwort neu festgelegt (altes
    vergessen)“ und „Sicherungs-Passwort geprüft“ mit „stimmt“ oder „falsch“ (auch ein falsches altes Passwort beim
    Ändern oder ein falsches früheres beim Fortsetzen der Umstellung). Das Passwort selbst steht nie im Protokoll.
- **Was nicht festgehalten wird:** jeder einzelne Blick des Alltags – Anwesenheitsliste, Gruppenbuch, Wochenübersicht,
  Dienstplan, Kalender, *Mein Dienstplan*, die Kinderlisten außer der Übersicht, Zeiterfassung, Urlaub, Kasse (außer der
  Excel-Datei), die übrigen Ausdrucke, eigene Eingaben unter *Meins* (eigene Notfallkontakte, eigene Unfallmeldung). Das
  hielte zu viel über die Arbeit der Mitarbeitenden fest und ist für den Datenschutz nicht nötig.
- **Nur Bereiche, keine Inhalte:** Ein Eintrag nennt höchstens den Bereich der Akte. Für Gesundheitsfragen steht ein
  neutrales Wort: bei Kindern „Gesundheit“ (dazu gehören die Meldungen nach § 34 IfSG), bei Mitarbeitenden
  „Abwesenheit/Gesundheit“ (BEM, Mutterschutz, Elternzeit, längere Abwesenheit). Trotzdem lässt ein Eintrag erkennen,
  *dass* es in diesem Bereich etwas gab; er bleibt 12 Monate, auch wenn der Vorgang vorher gelöscht wurde. Stimme das mit
  deiner bzw. deinem Datenschutzbeauftragten ab.
- **Am Tablet** steht die Person, die mit ihrer PIN aufgeschlossen hat (Gerät „Tablet“, mit der Einrichtung). Ohne PIN
  steht „Tablet ‹Einrichtung›“. Im Büro steht der Name der verknüpften Person, sonst der Benutzername (Gerät „eigener
  Zugang“).
- **Zusammengefasst:** Öffnet oder ändert dieselbe Person dasselbe (dieselbe Akte, dasselbe Dokument, denselben Bogen,
  denselben Bereich) innerhalb von **10 Minuten** mehrmals, steht das **einmal** da. Löschen, Drucken, Herunterladen,
  Excel-Dateien, die Datensicherung, die Datenauskunft und alles zum Zugang stehen jedes Mal da. Fehlgeschlagene Anmeldungen mit
  unbekanntem Namen, an einem deaktivierten oder schon gesperrten Konto und Versuche an einer schon gesperrten PIN stehen
  **höchstens einmal pro Minute** da (sonst könnte jemand das Protokoll endlos füllen). Jedes falsche Passwort bei der
  Anmeldung steht da, ebenso jede falsche PIN beim **Aufschließen des Tablets** (Kinder, Unterschreiben) – die Sperre nach
  wenigen Versuchen begrenzt sie. Bei den anderen PIN-Eingaben (Stempeln, „Gelesen und verstanden“, Teamsitzung) und bei
  der Passwortabfrage für „Meine Tablet-PIN“ steht nur der Versuch, der sperrt („jetzt gesperrt“).
- **Filter:** Person (wer), betroffene Person (Kind oder Mitarbeiter, nach Namen; Groß-/Kleinschreibung egal, Ä/Ö/Ü wie
  A/O/U und ß wie ss – „Muller“ findet „Müller“), Zeitraum (ohne Wahl die **letzten 30 Tage**), Art (*Kinderakten*,
  *Personalakten*, *Listen & Ausgaben*, *Zugang*) und Einrichtung. Die neuesten Einträge stehen oben, 50 je Seite. Die
  **Excel-Datei** enthält **alle** Einträge der Filter; der **Ausdruck** höchstens 5000 (er sagt, wenn es mehr sind –
  dann den Zeitraum eingrenzen oder die Excel-Datei nehmen). Beides steht danach selbst im Protokoll.
- **In der App nicht änderbar:** Niemand kann in der App einen Eintrag ändern oder löschen, auch der Träger nicht – es
  gibt dafür keinen Knopf und keinen Weg über den Server (nur Lesen). Wird ein Konto gelöscht, bleibt sein Name in den
  Einträgen stehen. Außerhalb der App gilt: Wer eine **Sicherung zurückspielt** (Abschnitt 6), setzt auch das Protokoll
  auf den Stand dieser Sicherung zurück, spätere Einträge sind dann weg. Und wer an die Datenbankdatei auf dem Server
  oder an eine Sicherung kommt, kann sie verändern – schütze den Server und die Sicherungen deshalb wie die Akten selbst
  (Verschlüsselung der Festplatte, Abschnitt 8 „Verschlüsselung der Server-Festplatte“).
- **Aufbewahrung:** Die App löscht Einträge, die älter als **12 Monate** sind, **von selbst** – bei jeder stündlichen
  Prüfung (beim Start und danach jede Stunde). Das ist die einzige Ausnahme von „die App löscht nichts von selbst“
  (Abschnitt 4 und 15).
- **Datensicherung:** Das Protokoll liegt in der Datenbank und ist damit in jeder Sicherung enthalten. Eine alte
  heruntergeladene Sicherung enthält also auch ältere Einträge – behandle sie wie die Akten selbst (Abschnitt 5).

## 35. Anmeldung und Sicherheit

Die App schützt Kinderakten und Personalakten mit mehr als nur dem Passwort. Alles davon prüft der Server, nicht nur
die Seite im Browser.

### Passwörter

- **Mindestens 12 Zeichen** für jedes neue Passwort (eigenes Passwort ändern, Startpasswort, Passwort zurücksetzen,
  `ADMIN_PASSWORD` und `ADMIN_RESET_PASSWORD`). Bestehende kürzere Passwörter gelten weiter, bis sie geändert werden.
  Tipp für die Mitarbeitenden: ein Satz aus vier, fünf Wörtern ist lang und gut zu merken.
- Passwörter und Tablet-PINs liegen nur als Prüfwert (scrypt) in der Datenbank, nie im Klartext. Ältere Prüfwerte von
  Passwörtern rechnet die App bei der nächsten richtigen Anmeldung von selbst auf die stärkere Einstellung um
  (N = 2^17, etwa eine Viertelsekunde je Prüfung). Tablet-PINs behalten die bisherige Einstellung (N = 2^14): eine
  6-stellige PIN schützt die Sperre nach falschen Versuchen, nicht die Rechenzeit. Die Rechnung läuft neben der App
  her, sodass eine Anmeldung die anderen Seiten und das Tablet nicht aufhält.
- Nach **5 falschen Versuchen** ist ein Konto **15 Minuten** gesperrt (Passwort und Code zählen zusammen). War unter
  den 5 Versuchen ein falscher **Code** des zweiten Anmeldeschritts (egal, ob der letzte Versuch ein Passwort war),
  dauert jede weitere Sperre länger: **15 Minuten, dann 1 Stunde, dann
  jeweils 24 Stunden** – wer Codes rät, kennt das Passwort schon. Eine vollständige Anmeldung (oder ein Zurücksetzen
  des Passworts) fängt wieder bei 15 Minuten an. Falsche Passwörter allein sperren nie länger als 15 Minuten, damit
  niemand eine Person mit ihrem Benutzernamen tagelang aussperren kann. Sagt die Anmeldeseite „für 1 Stunde“ oder „für
  24 Stunden gesperrt“ und war die Person es nicht selbst, ist ihr Passwort bekannt: Passwort zurücksetzen.
- Nach **20 fehlgeschlagenen Anmeldeversuchen in einer Minute** von einer Adresse (falsches Passwort oder falscher
  Code, auch bei gesperrtem Konto) nimmt die App von dort eine Minute lang keine Anmeldung mehr an: „Zu viele
  fehlgeschlagene Anmeldeversuche von diesem Gerät. Bitte warte eine Minute.“ **Erfolgreiche Anmeldungen zählen nie** –
  eine ganze Kita meldet sich morgens über denselben Internetanschluss (eine Adresse) an.
- Welche Adresse ein Gerät hat, sagt die Einstellung `NUXT_TRUSTED_PROXY_HOPS` in der `.env` (Abschnitte 2 und 3):
  - **`1` mit Caddy** (`docker compose --profile https`): Die App nimmt die Adresse, die Caddy im Kopf
    „X-Forwarded-For“ weitergibt – den letzten Eintrag, also den, den Caddy selbst angehängt hat. Was ein Gerät dort
    selbst hineinschreibt, zählt nicht. `BIND_ADDRESS` bleibt dabei `127.0.0.1`, sonst könnte ein Gerät im Netz Caddy
    umgehen und eine falsche Adresse angeben.
  - **`0` im lokalen Netz ohne Caddy** (`BIND_ADDRESS=0.0.0.0`, auch der Standard, wenn die Zeile fehlt): Die App nimmt
    die Adresse der Verbindung und beachtet „X-Forwarded-For“ nicht – den Kopf könnte sonst jedes Gerät fälschen.
  - Steht `0`, obwohl Caddy vor der App steht, haben alle Geräte für die App dieselbe Adresse (die von Caddy): Dann
    teilen sich alle die 20 Fehlversuche pro Minute.
- Rechnet der Server viele Passwortprüfungen auf einmal (jede braucht etwa 128 MB Speicher), laufen höchstens zwei
  gleichzeitig; bis zu 32 weitere warten kurz. Kommen noch mehr, antwortet die App „Der Server ist gerade ausgelastet.
  Bitte versuche es in einem Moment noch einmal.“ So braucht die Anmeldung höchstens etwa 260 MB Speicher.
- Ob es einen Benutzernamen gibt, verrät die Anmeldung nicht – auch nicht an der Antwortzeit (auch nicht bei einem
  gesperrten Konto).

### Zweiter Anmeldeschritt (Code aus einer App)

**Ein- und ausschalten:** Der zweite Anmeldeschritt gilt nur mit `NUXT_TWO_FACTOR=on` in der `.env`. Ohne diese Zeile
(so ist es voreingestellt) reichen für alle Benutzername und Passwort: kein Hinweis oben, kein Einrichten, keine
Code-Abfrage. Schon eingerichtete Apps und Wiederherstellungs-Codes bleiben gespeichert und gelten wieder, sobald er
eingeschaltet wird; neu eingerichtet werden muss dann nichts. Was folgt, beschreibt den eingeschalteten Zustand.

Bei der Anmeldung fragt die App nach dem Passwort zusätzlich nach einem **6-stelligen Code** aus einer
Authenticator-App auf dem Handy (z. B. Google Authenticator, Microsoft Authenticator; Verfahren TOTP, 30 Sekunden).
Wer nur das Passwort kennt, kommt so nicht hinein.

- **Pflicht für Träger und Leitung**, weil sie alle Akten sehen. **Freiwillig** für Gruppenleitung und Mitarbeiter
  (unter *Anmeldung & Geräte* neben „Passwort ändern“; einmal eingerichtet, fragt die Anmeldung immer nach dem Code). **Nie** für das
  Stempel-Tablet.
- **Einrichten:** *Anmeldung & Geräte → Einrichten*: App installieren, QR-Code scannen (oder den Schlüssel von
  Hand eintippen), zur Bestätigung den Code eingeben. Danach zeigt die App **10 Wiederherstellungs-Codes** – nur dieses
  eine Mal. Erst nach dem Häkchen „Ich habe die Codes aufgeschrieben“ geht es weiter. Jeder Code gilt einmal und
  ersetzt den Code aus der App, z. B. wenn das Handy verloren ist. Neue Codes gibt es dort mit einem aktuellen Code aus
  der App; die alten gelten dann nicht mehr. Die Schritt-für-Schritt-Anleitung für die Mitarbeitenden steht im Handbuch.
- **Übergangsfrist beim Update:** Träger- und Leitungs-Zugänge, die es beim Update schon gab, haben **14 Tage** Zeit.
  Das Datum legt das Update einmal fest. Bis dahin steht auf jeder Seite „Bitte richte bis TT.MM.JJJJ den zweiten
  Anmeldeschritt ein“ mit dem Knopf „Jetzt einrichten“. Danach öffnet sich nach der Anmeldung nur noch die Einrichtung,
  bis sie erledigt ist (wie beim Passwort ändern). **Neue** Träger und Leitungen – auch eine Person, die zur Leitung
  gemacht wird – haben keine Frist: Sie richten den Schritt bei der ersten Anmeldung ein.
- **Einrichten meldet die anderen Geräte ab:** Sobald der Code bestätigt ist, enden alle anderen Anmeldungen des
  Zugangs (wie bei „Auf allen anderen Geräten abmelden“). So wird eine Anmeldung, die nur mit dem Passwort entstand –
  vor der Einrichtung, in der Übergangsfrist oder nach einem Zurücksetzen –, nie zu einer vollen.
- **Handy verloren:** mit einem Wiederherstellungs-Code anmelden und den Träger bitten, den zweiten Anmeldeschritt
  zurückzusetzen. Für einen **Träger-Zugang** macht das ein anderer Träger-Zugang oder der Betreiber (Abschnitt 7). **Nur der Träger** kann das (*Benutzer* bzw. *Mitarbeitende → Name → Zugang*: „Zweiten
  Anmeldeschritt zurücksetzen“), **nicht die Leitung** – sonst könnte eine Leitung einer anderen den Schutz wegnehmen
  und sich mit deren Passwort anmelden. Das Zurücksetzen meldet die Person überall ab; sie richtet den Schritt bei der
  nächsten Anmeldung neu ein (Träger und Leitung müssen, die anderen können). Den eigenen Zugang setzt niemand über die
  Seite zurück („Den eigenen zweiten Anmeldeschritt kannst du hier nicht zurücksetzen.“).
- **Letzter Träger ohne Handy und Codes:** Weg über den Server wie in Abschnitt 7 (`ADMIN_RESET_PASSWORD`). Er setzt
  Passwort und zweiten Anmeldeschritt des Zugangs `ADMIN_USERNAME` zurück.
- **Gespeichert** werden der Schlüssel der App (**verschlüsselt** mit `NUXT_APP_SECRET`), der zuletzt benutzte
  Zeitschritt (damit derselbe Code nicht zweimal gilt) und die Wiederherstellungs-Codes nur als Prüfwert. Ändert man
  `NUXT_APP_SECRET`, lassen sich die Schlüssel nicht mehr lesen: Alle mit zweitem Anmeldeschritt kommen dann nur noch
  mit einem Wiederherstellungs-Code hinein und brauchen danach ein Zurücksetzen durch den Träger. Die Datenauskunft
  (Abschnitt 15) nennt nur „gesetzt“ bzw. „nicht gesetzt“; beim Löschen eines Kontos verschwinden Schlüssel und Codes mit.
- Passwortabfragen innerhalb der App (z. B. für „Meine Tablet-PIN“) fragen weiter nur das Passwort.

### Abmelden nach 60 Minuten ohne Aktivität

- Gilt für **Träger, Leitung** und jeden Zugang, der mit dem eigenen Konto **Kinderakten** (Recht „Kinder mit eigenem
  Zugang“), **Personalakten** oder **Bewerbungen** sehen darf. Nach **60 Minuten** ohne eigene Aktion (Seite öffnen,
  speichern …) meldet die App ab; die Anmeldeseite sagt dann „Du wurdest nach 60 Minuten ohne Aktivität abgemeldet.“
- **2 Minuten vorher** fragt ein Fenster „Bist du noch da?“ mit dem Knopf **„Angemeldet bleiben“**.
- Was eine Seite **von selbst** nachlädt (z. B. die Zahlen auf *Kinder heute*, der Stand des Tablets), zählt **nicht**
  als Aktivität – sonst bliebe ein offener Bildschirm ewig angemeldet.
- Für alle anderen Zugänge bleibt es bei der Grenze von **30 Tagen** nach der Anmeldung (gilt auch für die oben genannten).
  Das **Stempel-Tablet** meldet sich nie von selbst ab.
- Die App merkt sich die letzte Aktivität bei **jedem** eigenen Zugang. Bekommt ein Zugang später ein Recht, für das die
  Abmeldung gilt (oder wird zur Leitung), zählen die 60 Minuten ab seiner letzten echten Aktion. Anmeldungen, die schon
  vor dem Update bestanden, beginnen mit ihrer nächsten Aktion zu zählen.
- Das Handbuch zu lesen zählt nicht als Aktivität; wer länger darin liest, bekommt die Frage „Bist du noch da?“.

### Abmelden auf anderen Geräten

Die Anmeldungen eines Zugangs enden **überall** (auf allen Geräten), wenn

- die Person ihr Passwort ändert (auf dem Gerät, auf dem sie es ändert, bleibt sie angemeldet),
- die Person den zweiten Anmeldeschritt einrichtet (auch hier bleibt das eigene Gerät angemeldet),
- jemand ihr Passwort zurücksetzt – auch beim **Stempel-Tablet**: Setzt die Leitung das Passwort des Tablet-Zugangs
  zurück, ist das Tablet abgemeldet und muss mit dem neuen Passwort wieder angemeldet werden (gewollt, z. B. wenn das
  Tablet verloren ging),
- der Träger ihren zweiten Anmeldeschritt zurücksetzt,
- der Zugang deaktiviert wird,
- die Person unter *Anmeldung & Geräte* auf **„Auf allen anderen Geräten abmelden“** klickt (auch während der zweite
  Anmeldeschritt noch eingerichtet werden muss; z. B. nach einer
  Anmeldung an einem fremden Computer; das eigene Gerät bleibt angemeldet).

Die Anmeldeseite sagt dann, dass die Anmeldung beendet wurde – auch wenn die Seite erst später neu geladen wird.

Das eigene Gerät bleibt angemeldet, weil die App sich seine Anmeldung merkt. Kommt eine Antwort, die noch unterwegs war,
mit dem alten Stand zurück, gilt sie noch **2 Minuten** lang. Danach gilt jede Kopie des alten Stands als abgemeldet –
auch eine, die jemand vorher von diesem Gerät kopiert hat (z. B. aus einem fremden Browser-Profil).

### Schutz im Hintergrund

Davon merkt im Alltag niemand etwas:

- **Sicherheits-Header:** Jede Antwort der App sagt dem Browser, dass keine fremde Seite die App in einem Rahmen zeigen
  darf (`Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`), dass beim Klick auf einen Link
  nach außen nicht weitergegeben wird, von wo er kam (`Referrer-Policy: no-referrer`), dass Dateien nie anders gedeutet
  werden als angegeben (`nosniff`) und dass Standort und Mikrofon aus sind; die **Kamera** darf nur die App selbst
  (Foto-Upload am Tablet). Über **https hinter dem Proxy** (`NUXT_TRUSTED_PROXY_HOPS` ≥ 1, Profil mit Caddy) kommt
  **HSTS** dazu (`max-age=31536000; includeSubDomains`): Der Browser nimmt dann ein Jahr lang nur noch https. Im
  **LAN-Betrieb über http** wird HSTS **nicht** gesendet – sonst käme der Browser an die http-Adresse nicht mehr heran.
  Wegen `includeSubDomains` gilt das auch für alle Adressen **unterhalb** der Domain: Die App deshalb unter einer
  **eigenen Subdomain** betreiben (z. B. `dienstplan.kita-beispiel.de`), nicht unter der Hauptdomain des Trägers – sonst
  sind interne Seiten, die nur über http erreichbar sind, ein Jahr lang aus diesen Browsern nicht mehr zu öffnen.
  Ein Bild, das man direkt im Browser ansieht, läuft zusätzlich in einer Sandbox; **PDFs nicht** (die PDF-Ansicht von
  Chrome bleibt in einer Sandbox leer) und **Downloads nicht** (eine heruntergeladene Datei wird nicht als Seite gezeigt).
- **Nichts im Browser-Speicher:** Keine Antwort der Schnittstelle (`/api/…`) wird im Browser zwischengespeichert
  (`Cache-Control: no-store`), dazu die Seiten mit Kinder- und Plandaten.
- **Fotos ohne Standort:** Beim Hochladen von JPG- und PNG-Bildern (Kinderakte, Personalakte, Unfälle, Kasse,
  Gesundheitsamt, Bewerbungen und Infogespräche) entfernt die App die Metadaten – **GPS-Position**, Kameramodell,
  Aufnahmezeit, Namen, Vorschaubilder. Das Bild selbst bleibt Byte für Byte gleich, nur die **Drehung** bleibt erhalten,
  damit ein Handyfoto nicht auf der Seite liegt. Bilder, die schon vorher in der App waren, bleiben, wie sie sind. Ein
  Bild, dessen Aufbau die App nicht sicher versteht (sehr selten, z. B. eine beschädigte oder ungewöhnlich geschriebene
  JPG-Datei), speichert sie unverändert **mit** den Metadaten, statt es zu verderben – wer ganz sicher gehen will,
  entfernt den Standort schon in der Kamera-App.
  **HEIC** (iPhone-Format) nimmt die App weiter nicht an; das iPhone schickt beim Hochladen aus dem Browser in der
  Regel ohnehin JPG.
- **Keine Anfragen an fremde Server:** Schriften und Symbole liefert die App selbst; der Abruf fehlender Symbole bei
  einem Dienst im Internet ist abgeschaltet.

### Bekannte Grenzen

- Die App kennt keine Liste der angemeldeten Geräte; „Auf allen anderen Geräten abmelden“ beendet alle auf einmal.
- Ein neues Handy richtet man über das Zurücksetzen durch den Träger ein (oder vorher mit einem Wiederherstellungs-Code
  und Zurücksetzen); ein Umzug der App auf ein neues Handy ohne Träger ist nicht vorgesehen.
- Die Uhr des Servers muss stimmen (die Codes hängen an der Uhrzeit; eine Minute Abweichung ist erlaubt).
- Startet die Einrichtung zweimal (zwei Fenster), gilt nur der zuletzt angezeigte QR-Code.

## 36. Hygieneplan

Der Hygieneplan ersetzt die Papierliste „Hygieneplan“ (Blätter „Gruppe“ und „Küche“): Die Einrichtung hat **Bereiche**
mit **Aufgaben**, jede mit einer **Häufigkeit** – täglich, wöchentlich, monatlich, vierteljährlich, halbjährlich oder
nach Bedarf. Es gibt **eine Liste für alle Gruppen** der Einrichtung (keine eigene je Gruppe). Abgehakt wird am
Kita-Tablet mit Name und PIN; im Büro stehen die Monate wie auf dem Papier, und Vergessenes lässt sich dort nachtragen.

### Bereiche und Aufgaben (Mehr → Hygieneplan → „Bereiche und Aufgaben“)

- Jede Einrichtung bekam beim Update (und bekommt beim Anlegen) einmal die Vorlage des Papierplans: **Gruppe** (24
  Aufgaben) und **Küche** (22 Aufgaben), mit den Texten und Häufigkeiten von dort („vierteljährlich und nach Bedarf“
  als vierteljährlich, „nach Benutzung“ als nach Bedarf). Wer alle Bereiche entfernt, bekommt die Vorlage **nicht**
  wieder.
- **Bereich hinzufügen**, **Umbenennen**, mit ▲/▼ sortieren, **Bereich entfernen** (mit allen seinen Aufgaben).
- **Aufgabe hinzufügen** (Text und Häufigkeit), **ändern** (Text, Häufigkeit, auch in einen anderen Bereich
  verschieben – dort ans Ende), mit ▲/▼ sortieren, **entfernen**.
- Entfernen heißt: verschwindet vom Tablet und aus künftigen Monaten. **Was schon abgehakt wurde, bleibt** in den
  alten Monaten (die entfernte Aufgabe steht dort mit „(entfernt)“). Jedes Häkchen behält den **Text der Aufgabe, wie
  er beim Abhaken war** – eine spätere Änderung des Textes ändert alte Häkchen nicht.
- **Achtung:** Die Zeile der Monatsübersicht zeigt immer den **heutigen** Text, die heutige Häufigkeit und den heutigen
  Bereich der Aufgabe – auch in alten Monaten. Wer eine Aufgabe von wöchentlich auf monatlich stellt oder in einen
  anderen Bereich schiebt, ändert damit, wie alte Monate (und ihr Ausdruck) aussehen und was dort „offen“ ist. Für eine
  wirklich andere Aufgabe besser die alte entfernen und eine neue anlegen.
- Dazu braucht es das Recht **„Hygieneplan bearbeiten“** (Rechte und Rollen, Bereich Verwaltung; voreingestellt
  Leitung und Träger). Unter *Einstellungen → Einrichtung* führt die Karte „Hygieneplan“ dorthin.

### Abhaken am Tablet

- Auf der Startseite des Tablets die Kachel **„Hygieneplan“**: Namen antippen, PIN eingeben, **„Hygieneplan
  öffnen“**. Das Tablet wird dafür **nicht aufgeschlossen** (die Kinderdaten bleiben zu). Öffnen darf jede Person, die
  heute mit PIN auf der Liste des Tablets steht – auch Aushilfen aus einer anderen Einrichtung, die heute hier
  eingeplant sind. Eine falsche PIN zählt wie beim Stempeln (nach 5 falschen Versuchen ist die PIN gesperrt). Öffnet
  eine andere Person den Hygieneplan, endet ein Aufschließen der Kinder, das noch auf der Startseite stand.
- Oben die Bereiche als Reiter, darunter die Aufgaben nach **Heute**, **Diese Woche**, **Diesen Monat**, **Dieses
  Vierteljahr**, **Dieses Halbjahr** und **Nach Bedarf**. Die Zeiträume sind Kalenderzeiträume: die Woche von Montag
  bis Sonntag, der Monat, das Quartal (Januar–März …), das Halbjahr (Januar–Juni, Juli–Dezember).
- **„Erledigt“** hakt die Aufgabe jetzt ab; wer sie früher erledigt hat, trägt vorher die **Uhrzeit** ein (nicht in
  der Zukunft). Danach steht dort „Erledigt von ‹Kürzel›, 9:40“ (das Kürzel der Person, ohne eigenes Kürzel die
  Anfangsbuchstaben wie „A.B.“). Über dem Uhrzeit-Feld steht sichtbar „Uhrzeit (optional, leer = jetzt)“. Eine Aufgabe
  mit Zeitraum lässt sich darin **nur einmal** abhaken; was noch fehlt, steht mit „offen“. **Nach Bedarf** lässt sich
  beliebig oft abhaken und ist nie offen. Hat jemand anderes (z. B. an einem zweiten Tablet) die Aufgabe gerade
  abgehakt, kommt ein Hinweis und die Liste zeigt sofort, wer es war.
- **Zurücknehmen:** das eigene, am Tablet gesetzte Häkchen am selben Tag; jedes Häkchen, wer selbst ein aktives
  Konto mit „Hygieneplan bearbeiten“ in dieser Einrichtung hat (das kein neues Passwort setzen muss). Im Büro nimmt die
  Leitung ein Häkchen in der Monatsübersicht zurück (Kürzel antippen). Ein zurückgenommenes Häkchen **zählt nicht mehr**
  und verschwindet vom Tablet und aus dem Ausdruck. In der Monatsübersicht im Büro bleibt es sichtbar: in den Details
  der Zelle grau mit „zurückgenommen von ‹Name› am ‹Datum›“, eine sonst leere Zelle zeigt dafür ein graues „↺“. Es
  geht mit derselben Löschfrist.
- Der Hygieneplan schließt mit **„Schließen“**, **„Start“** und nach **2 Minuten ohne Berührung**; der Server will
  die PIN spätestens nach 15 Minuten wieder. Das Öffnen merkt sich der Server (je Tablet eines); nach dem Schließen,
  einer neuen PIN der Person oder dem Öffnen durch jemand anderen gilt es nicht mehr. Ohne Netz geht er nicht (anders als das Stempeln).
- Im **Zugriffsprotokoll** steht jedes Öffnen als „Am Tablet mit PIN geöffnet“ mit „Hygieneplan geöffnet (Name und
  PIN)“ und jede falsche PIN – nicht jedes einzelne Häkchen.

### Monatsübersicht und Ausdruck (Mehr → Hygieneplan)

- Monat wählen; je Bereich eine Tabelle: eine Zeile je Aufgabe (nach Häufigkeit gruppiert), eine Spalte je Tag.
  Wochenenden, Feiertage und Schließtage sind grau. In der Zelle steht das **Kürzel**; antippen zeigt Name, Uhrzeit
  und den Text der Aufgabe beim Abhaken (und „Zurücknehmen“).
- **Nachtragen:** ein **leeres Feld** mit „+“ antippen öffnet „Nachtragen für ‹Tag›“. Das „+“ steht nur dort, wo ein
  Häkchen noch möglich ist: heute oder ein früherer Tag, den die Löschfrist noch aufhebt (ältere Tage: „So weit zurück
  kann nicht nachgetragen werden …“), nicht bei entfernten Aufgaben und nicht in einer Woche/einem Monat …, die schon
  erledigt ist. Auf Tablets und Handys ist das „+“ blass zu sehen, am PC erscheint es beim Darüberfahren. Mit der
  Tastatur ist je Zeile ein „+“ erreichbar, die Pfeiltasten wandern weiter. Der Dialog:
  **„Erledigt von“** (eine Person der Einrichtung, die in dem Monat beschäftigt ist),
  **Uhrzeit (optional)**, **„Speichern“**. Das Häkchen zeigt das Kürzel der Person wie am Tablet; antippen zeigt dazu
  „nachgetragen von ‹Name› am ‹Datum›“. Es gilt dieselbe Regel wie am Tablet: je Zeitraum nur ein Häkchen („Das ist in
  diesem Zeitraum schon erledigt.“), nach Bedarf beliebig oft. Dafür braucht es „Hygieneplan bearbeiten“.
- Wochen, Monate, Quartale und Halbjahre **ohne Häkchen**, die schon begonnen haben, sind **gelb** und stehen in der
  letzten Spalte („offen: KW 50, KW 51“). Tägliche Aufgaben werden nicht als offen markiert (an Schließtagen wird ja
  nicht geputzt). **Nicht offen** ist ein Zeitraum, der endete, bevor es die Aufgabe gab (beim Update kommen also die
  Wochen davor nicht gelb), einer, der vor dem Ältesten beginnt, was die Löschfrist noch aufhebt, und einer, an dem
  die Einrichtung an **jedem** Tag zu hatte (Wochenende, Feiertag, Schließzeit – z. B. die Weihnachtswoche). Eine Woche
  über den Jahres- oder Halbjahreswechsel zählt ganz: ein Häkchen am Montag, 28.12., gilt auch in der
  Januar-Übersicht.
- **„Drucken / PDF“**: A4 quer, **jeder Bereich auf einer eigenen Seite** mit der Überschrift „Hygieneplan: ‹Bereich› –
  ‹Monat Jahr› – ‹Einrichtung›“ und der Legende „Kürzel = Name“. Ein ganzer Monat passt auf die Breite; lange
  Aufgaben und „offen: …“ brechen um.

### Datenschutz und Löschen

- Ein Häkchen speichert Aufgabe (Text), Tag, Uhrzeit und wer (Name, Kürzel), nachgetragen auch das Konto, das es
  eingetragen hat, und zurückgenommen, wer und wann. Es steht in der **Datenauskunft** der Person unter „Eigene
  Bearbeitungen“ (abgehakt, nachgetragen, zurückgenommen). Wird eine ausgeschiedene Person ganz gelöscht, bleiben ihre Häkchen mit dem
  Namen stehen (wie die Teilnehmenden einer Teamsitzung), bis die Frist sie löscht.
- **Löschfrist „Hygieneplan“** (voreingestellt **2 Jahre** nach dem Ende des Monats, je Einrichtung einstellbar unter
  *Mehr → Datenschutz & Löschen → Fristen*). Die Vorgabe ist ein Vorschlag – das Gesundheitsamt oder der eigene
  Hygieneplan können eine andere Aufbewahrung verlangen. Fällige Monate stehen unter „Jetzt löschbar“ als „alter
  Hygieneplan“; die App löscht nichts von selbst.
- Die Datensicherung enthält den Hygieneplan wie alle anderen Daten.

## 37. Kinder aus einer Excel-Liste übernehmen

Leitung und Träger legen viele Kinder auf einmal an: **Kinder → „Kinder übernehmen“** (neben „Kind anlegen“, nur im
Büro, nie am Kita-Tablet; Recht `children.manage` „Kinder abmelden, Archiv, Belegung …“ in der aktiven Einrichtung). Die Seite
`/children/import` hat vier Schritte (fünf bei einer Excel-Datei mit mehreren Blättern):

1. **Datei hochladen:** Excel-Datei (.xlsx) oder CSV (UTF-8 mit oder ohne BOM, sonst Windows-1252; Trennzeichen
   Semikolon, Komma oder Tabulator; Anführungszeichen und Zeilenumbrüche in Zellen wie bei den Schulbezirken). Eine
   Zeile pro Kind (im Hauptblatt), die erste Zeile mit mindestens zwei Werten unter den ersten fünf sind die
   Überschriften (Titelzeilen darüber fallen weg) – je Tabellenblatt. Bei einer .xlsx werden **alle Tabellenblätter**
   gelesen (in der Reihenfolge der Arbeitsmappe `xl/workbook.xml`, nicht der Beziehungen oder Dateinamen; höchstens
   20 Tabellenblätter, sonst wird die Datei abgelehnt), eine CSV-Datei ist ein Blatt.
   Die Datei wird **nur im Arbeitsspeicher gelesen und nie gespeichert**. Alle Zellen werden in Unicode-NFC gebracht
   (ein „ü“ als „u“ plus Trema aus Mac-Exporten ist dasselbe „ü“, für den Doppelten-Vergleich und beim Speichern).
2. **Blätter auswählen** (nur wenn mindestens zwei Blätter Zeilen haben oder eines abgelehnt ist): jedes Blatt mit Namen
   und Zahl der Zeilen; angehakt sind die Blätter mit Zeilen, die Excel nicht ausblendet (ausgeblendete sind meist
   Auswahllisten). Ein Blatt über einer Grenze **nur dieses Blatts** (über 2000 Zeilen, über 100 Spalten, eine Zelle zu
   lang) steht mit dem Grund da und ist nicht wählbar – die anderen gehen; bleibt kein Blatt mit Zeilen, wird die Datei
   mit dieser Grenze abgelehnt. Blätter ohne Arbeitsblatt dahinter (Diagrammblätter, fehlende Teile, eine Beziehung, die
   auf den Teil eines früheren Blatts zeigt) fallen weg; doppelte Namen werden „Name (2)“.
3. **Spalten zuordnen:** je Blatt und Spalte „wird zu …“ ein Feld oder „nicht übernehmen“. Bei mehreren Blättern ist
   eines das **Hauptblatt** (Vorschlag: das erste gewählte mit Name und Geburtsdatum): jede Zeile ein Kind, nötig Vor- und
   Nachname (oder „Name“) und Geburtsdatum. Jedes andere Blatt braucht eine **Zuordnung zum Kind**: das Feld
   „Kind-Nummer (nur zum Zuordnen)“ (wird nie gespeichert), wenn auch das Hauptblatt eine Kind-Nummer hat, sonst Vor- und
   Nachname des Kindes (oder „Name“); die Seite sagt je Blatt, was fehlt, und „Weiter“ geht erst dann (der Server
   lehnt dasselbe mit `child_import_sheet_unmatched` und dem Blattnamen ab). Auf einem Blatt, dessen Name nach
   Bezugspersonen klingt („Eltern“, „Kontakte“, „Abholberechtigte“ …), werden „Name“, „Telefon“, „Handy“, „Beziehung“ …
   als Bezugsperson 1 vorgeschlagen. Vorschlag nach der Überschrift (ohne Groß-/Kleinschreibung, Umlaute, Leer- und
   Satzzeichen: „Geb.-Datum“, „Geburtstag“, „Name Kind“, „PLZ“, „Tel. Mutter“, „Handy Vater“, „Bezugsperson 3
   E-Mail“, Kurzname einer Einwilligung …). Die letzte Zuordnung je Einrichtung
   wird nach Überschrift gemerkt (Einstellung `child_import_mapping:<Einrichtung>` in `app_settings`: Paare aus
   Schlüssel und Feld, die neuesten zuletzt, höchstens 300; „-“ steht für ein „nicht übernehmen“, das eine Entscheidung
   war – ein vorgeschlagenes Feld wurde abgewählt –, eine Spalte ohne Vorschlag wird nicht gemerkt; ältere Einträge mit
   leerem Feld halten Felder, die es damals noch nicht gab, nicht zurück (`namesLaterField`); Schlüssel ist die gefaltete Überschrift, bei einem Blatt
   von Bezugspersonen neben dem Hauptblatt „bezugspersonenblatt|gefaltete Überschrift“ – dort ist „Name“ ein
   Elternteil, nicht das Kind –, das Hauptblatt gewinnt bei gleicher Überschrift; **nie ein Blatt- oder Dateiname**,
   der den Namen eines Kindes tragen kann, ältere Schlüssel mit Blattnamen fallen beim Lesen weg) und beim nächsten Mal
   vorgeschlagen. **Keine Daten:** Gemerkt werden nur Überschriften, die ganz aus Wörtern bestehen, die der Import kennt
   (Namen der Felder, „Mutter“, „Telefon“, „1EP …“, Wörter der eigenen Einwilligungsfragen; `isKnownHeading`). Jeder andere
   Text könnte ein Name oder eine Angabe zu einem Kind sein; so eine Spalte (z. B. „Lieblingsessen“) ordnest du jedes Mal neu
   zu. Früher gemerkte andere Einträge löscht die App beim nächsten Lesen einer Datei.
   Sieht eine Überschrift wie ein Wert aus (ein Datum, eine E-Mail-Adresse, eine IBAN,
   eine Zahl oder Telefonnummer ab vier Ziffern), hat das Blatt wohl keine Überschriften – die Seite weist darauf hin,
   bietet je Blatt „Die erste Zeile ist schon ein Kind“ an (die Zeile wird dann die erste Zeile der Daten, die Spalten
   heißen „Spalte A“ …), und gemerkt wird von so einem Blatt nichts. Ohne zugeordnete Spalte „Eintritt“ (auf keinem
   Blatt) weist die Seite darauf hin, dass die Kinder danach unter „Planung“ stehen (ein Vertragskind ohne Eintritt), in
   der Vorschau steht es je Kind, nach dem Übernehmen mit der Zahl und einem Knopf „Zur Planung“.
4. **Vorschau prüfen:** eine Zeile je Kind des Hauptblatts, mit allem, was die anderen Blätter ergänzen (Spalte
   „Angaben“, z. B. „Allergien · 2 Einwilligungen · ergänzt aus „Eltern““). **Zuordnung der Zeilen:** Haben das
   Hauptblatt und das Blatt eine Kind-Nummer, zählt die Nummer (wie Namen verglichen, „007“ = „7“; steht in der Zeile
   auch ein Name des Kindes, muss er passen); eine Zeile ohne Nummer, oder ein Blatt ohne Nummer, geht über Vor- und
   Nachname (Unicode-NFC, getrimmt, ohne Groß-/Kleinschreibung) und – wenn die Zeile ein Geburtsdatum hat – das
   Geburtsdatum. Eine Zeile, die zu keinem Kind passt (oder mit unlesbarem Geburtsdatum), oder zu mehreren, wird
   **übersprungen** und gelb mit Blatt, Zeile und Grund aufgelistet (die ersten 200, gezählt alle); nannte sie ein
   Kind – gleicher Name mit anderem Geburtsdatum, seine Kind-Nummer mit anderem Namen –, steht das auch beim Kind
   (höchstens drei je Kind). Mehr als **50 Zeilen anderer Blätter** für ein Kind machen es rot (der Rest wird nicht
   gelesen, so bleibt das Zusammenführen auch bei 10 000 Zeilen für ein Kind schnell). **Zusammenführen:** Jeder
   Abschnitt einer Bezugsperson einer Zeile (Bezugsperson 1–3) wird eine Bezugsperson, in der Reihenfolge Hauptblatt,
   dann die Blätter und ihre Zeilen – mehrere Zeilen eines Kindes auf einem „Eltern“-Blatt also mehrere
   Bezugspersonen, höchstens 10 je Kind (bei der elften ist das Kind rot und es wird nicht weiter gelesen); **derselbe
   Vor- und Nachname** (wie Namen verglichen, mindestens zwei Wörter) ist dieselbe Person: ihre Angaben werden ergänzt
   – ein Name aus einem Wort („Sonne“, „Mama“) wird nie mit einem anderen zusammengeführt; eine Beziehung, die die
   Überschrift nennt („Mutter“), zählt dabei wie eingetragen. Die Vorschau nennt je Kind jede Bezugsperson mit
   Beziehung und – bei mehreren Blättern – Blatt und Zeile, zusammengeführte mit „aus N Zeilen zusammengeführt“.
   Felder mit einem Wert
   (Stammdaten außer Name/Geburtsdatum/Kind-Nummer, die auf den anderen Blättern nur zuordnen, Gesundheit,
   Einwilligungen) nehmen den ersten Wert; ein **anderer** Wert für dasselbe Feld desselben Kindes (aus zwei Zeilen
   oder Blättern) ist ein **Fehler** mit beiden Stellen – gleich heißt hier: Daten und Ja/Nein wie gelesen
   (03.05.2021 = 2021-05-03, x = ja), sonst wie Namen; leer ist nie ein Widerspruch. Fehler in Werten anderer Blätter
   nennen Blatt und Zeile. Die Vorschau zeigt neue Angaben so, wie sie gespeichert werden („Staatsangehörigkeit: deutsch,
   türkisch“, bei Bezugspersonen Anrede, Anschrift, Beruf …), eine IBAN nur verdeckt – auch in Fehlermeldungen.
   Zellen mit „-“, „k. A.“ oder „keine Angabe“ gelten als leer. **Rot** = Fehler, wird übersprungen (Vor-/Nachname oder Geburtsdatum
   fehlt, kein Datum, Geburtsdatum in der Zukunft, unbekannte Gruppe oder Betreuungsform – verglichen ohne
   Groß-/Kleinschreibung –, Ja/Nein-Wert unlesbar, Geschlecht nicht Mädchen/Junge/w/m, mehr als zwei
   Staatsangehörigkeiten, Zahl der Geschwister über 30, IBAN ungültig, Text zu lang, Bezugsperson mit Telefon,
   E-Mail … aber ohne Namen (nur Anrede, Beziehung oder Anschrift ohne Namen: keine Bezugsperson), oder was der Dienst beim Anlegen ablehnen würde, z. B. ein Kind, das wegen erreichtem Schulstart sofort
   abgemeldet würde – geprüft einmal für alle Zeilen nach dem Anlegen, mit der Auswahl des Abmeldelaufs, statt je Kind
   alle Kinder neu zu lesen). Eine Liste mit wenigen Spalten ist auch mit 2000 Zeilen in etwa zwei Sekunden geprüft; mit
   allen 77 Spalten eines anderen Programms dauern 300 Kinder etwa 3 Sekunden, 2000 etwa 20.
   **Zeilen ohne Angaben:** Steht in einer Zeile nur die Kind-Nummer oder etwas in Spalten mit „nicht übernehmen“
   (vorbereitete, nummerierte Zeilen), wird sie auf jedem Blatt still ausgelassen und nicht mitgezählt; die Vorschau
   nennt nur ihre Zahl. Die Zeilennummern der anderen bleiben die von Excel. Hat das Hauptblatt nur solche Zeilen, kommt
   statt der Vorschau eine Meldung (`child_import_only_numbers`).
   **Gelb** = Doppelt: gleicher Vor- und Nachname und gleiches Geburtsdatum wie ein Kind der
   Einrichtung (auch archiviert oder Vormerkung) oder wie eine frühere Zeile der Datei – wird **nicht** angelegt. Ebenfalls
   gelb: ein Entlassdatum bis heute („schon entlassen am …“), das Kind wird ausgelassen, auch wenn sonst etwas fehlt. Die
   übrigen Kinder sind angehakt und können abgewählt werden. Die Vorschau legt die Kinder probeweise in einer
   Transaktion an, die immer zurückgerollt wird (so prüft sie mit denselben Diensten wie das Anlegen), und faltet
   danach das Write-Ahead-Log (`wal_checkpoint(TRUNCATE)`, auch nach einem Fehler und nach einer abgelehnten
   Übernahme), damit keine Seite davon liegen bleibt.
5. **Übernehmen:** Der Server prüft alle Zeilen aller gewählten Blätter noch einmal, ordnet sie neu zu und führt sie
   neu zusammen (nichts vom Browser wird ungeprüft übernommen) und legt die gewählten Kinder **in einer Transaktion**
   an – über dieselben Dienste wie „Kind anlegen“ (Vertrag, Gruppe in der
   Gruppenhistorie, Abschnitts-Stempel der Person), Bezugspersonen, Gesundheit und Einwilligungen. Ist eine gewählte
   Zeile inzwischen nicht mehr anlegbar, wird **nichts** angelegt (Meldung mit der Zeile) und die Vorschau ist neu zu
   prüfen. Danach sagt die Seite, bei wie vielen der angelegten Kinder die Gruppe fehlt und niemand als sorgeberechtigt
   oder abholberechtigt eingetragen ist – das ist von Hand nachzutragen.

**Felder:** Stammdaten (Vorname, Nachname oder „Name“ mit beidem – „Nachname, Vorname“ oder der letzte Teil als
Nachname –, Geburtsdatum, Kind-Nummer – nur zum Zuordnen, nie gespeichert; vorgeschlagen nur für Überschriften mit
„Kind“ wie „Kind-Nr.“, nicht für „Nr.“ oder „ID“, damit keine fremde laufende Nummer Kinder falsch zuordnet
(„Lfd. Nummer“ nur bei einem einzigen Blatt) –,
Geschlecht, Adresse oder Straße/PLZ/Ort zusammengesetzt als „Straße, PLZ Ort“ – Straße und Hausnummer in einer Spalte
oder in zweien, sind alle drei da, gewinnt die gemeinsame, die Nummer steht nie doppelt („Hauptstr. 12“ und „12 a“ wird
„Hauptstr. 12 a“), eine Hausnummer ohne Straße fällt weg –, Eintritt, Gruppe und Betreuungsform
nach Namen, Notiz, Geburtsort, Staatsangehörigkeit – eine Spalte mit „deutsch / türkisch“ wird an „/“, „,“, „;“, „&“, „+“ und „und“
geteilt, „Bosnien und Herzegowina“ und „China, Volksrepublik“ bleiben ganz, „keine“ und „nein“ gelten als leer –, zweite
Staatsangehörigkeit, Familiensprache – auch „Muttersprache“ und „Sprache“ –, zweite Familiensprache, Herkunftsland,
Konfession, Stadtteil, „Wohnhaft“, „Angemeldet am“, Kommentar zum Betreuungswunsch, Entlassdatum – nach heute wird es die
geplante Abmeldung –, Betreuungszeit – heißt eine Betreuungsform so, wird es diese, sonst steht „Betreuungszeit laut
Liste: …“ im Kommentar zum Betreuungswunsch; eine unbekannte **Betreuungsform** bleibt rot), Familie („Eltern sind“ aus
„Familienstand“, z. B. „verh.“, „getr. lebend“, „LG“, „ledig, zusammenlebend“; ein Wort, das zu keiner Auswahl passt, wie
„ledig“ allein, hält das Kind nicht auf: „Familienstand laut Liste: ledig“ steht dann im Kommentar zur Familie, die
Vorschau sagt es; „Alleinerziehend“ ja füllt „Eltern sind“ nur, wenn der Familienstand leer ist; Anzahl der Geschwister und
davon in der Kita – „keine“ und „nein“ sind 0, ein anderes Wort wie „ja“ steht wie „ledig“ mit Hinweis im Kommentar, mehr
Geschwister in der Kita als insgesamt ist nur ein Hinweis –, ausländisches Herkunftsland eines Elternteils, Kommentar), Bezugsperson 1–3 (Name oder Vor- und
Nachname, Anrede, Titel, Anschrift, Geburtsdatum, Konfession, Staatsangehörigkeit, Beruf, Beziehung – ohne Spalte „Mutter“/„Vater“ aus der
Überschrift der Namensspalte –, Telefon, Handy, Telefon Arbeit, E-Mail – eine ungültige
Adresse ist rot –, Abholberechtigt, Sorgeberechtigt – beides wird nie abgeleitet, ohne Spalte dafür sagt die Vorschau es einmal –; auf einem
Blatt der Bezugspersonen sind „Nationalität“, „Konfession“ und „Adresse“, „Straße“, „Hausnr.“, „PLZ“, „Ort“ die der Person
(„Adresse Kind“ und „KOrt“ die des Kindes), „Stadtteil“, „Geburtsort“, „Muttersprache“,
„Familienstand“ und „Alleinerziehend“ werden dort nicht vorgeschlagen, „Familienstand der Eltern“ schon), Bankdaten
(Zahlweg, Kontoinhaber, IBAN, BIC, Bank, Debitorennummer, Mandatsreferenz, Mandat gültig ab), Gesundheit (Allergien,
Gesundheitshinweise – auch „Gesundheit“; „keine“ oder „nichts bekannt“ gilt als leer –, Kinderarzt und Telefon, Krankenkasse – auch
„Krankenversicherung“ und „KK“, nicht auf einem Blatt der Bezugspersonen –, Masernschutz
ja/nein oder ein Datum, Datum des Nachweises, Medikamente) und je **sichtbarer** Einwilligungsfrage eine Spalte
(ja/nein/leer; leer = keine Angabe; ein Wert mit „?“ ist unklar und rot, auch bei den anderen Ja/Nein-Feldern).
**Mama / Papa:** Bei einer Frage mit „Mama / Papa auswählen“ darf die Spalte auch
„ja (Mama)“, „ja (Mama, Papa)“, „x Papa“, „Mama“, „Papa“ oder „beide“ enthalten (= ja mit den Häkchen), und es gibt je
Elternteil ein eigenes Feld „Einwilligung: <Frage>: Mama“ / „…: Papa“ (ja/x/1/✓ oder das eigene Wort „Mama“ bzw.
„Papa“ = angekreuzt, leer oder nein = nicht – ein „nein“ gegen „ja (… Papa)“ der Antwortspalte ist rot mit beiden Stellen;
vorgeschlagen für Überschriften wie „Fotos WhatsApp Mama“, nicht für ein „WhatsApp Mama“, das zwei Fragen meinen
kann). Ein Häkchen bei leerer Antwort ist ein ja; bei „nein“ ist das Kind rot („Mama / Papa nur bei ja“), ebenso
„ja (Mama)“ bei einer Frage ohne den Schalter. Die Vorschau zeigt sie unter „Angaben“ („Fotos WhatsApp: ja (Mama)“),
angelegt wird wie in der Akte (`updateChildConsents` mit `mother` / `father`). Daten: 03.05.2021, 3.5.21, 2021-05-03, 03/05/2021 (Tag zuerst) oder Excel-Datumszellen
(auch das Datumssystem 1904); zweistellige Jahre bis zehn Jahre voraus in diesem Jahrhundert. Eine Datumszahl in einer
Zelle **ohne** Datumsformat wird immer nach dem Datumssystem 1900 gelesen (in einer alten Mac-Datei mit 1904 wäre sie
vier Jahre daneben – selten; die Zelle als Datum formatieren). Telefonnummern, die Excel als Zahl speichert, haben ihre
führende 0 schon in der Datei verloren (nur Formate aus lauter Nullen wie „00000“ werden aufgefüllt); das Handbuch rät
deshalb, sie als Text einzugeben. Zeilennummern einer CSV-Datei zählen die Einträge (leere Zeilen und Umbrüche in
Zellen nicht mit).

**Liste aus einem anderen Programm:** Die Überschriften eines verbreiteten Exports mit 77 Spalten werden ohne Zutun
zugeordnet: „K…“ ist das Kind („KNachname“, „KOrt“ – das K fällt nur weg, wenn der Rest ein Feld des Kindes ist,
„Konfession“ und „Kontakt“ behalten es), „1EP …“ und „2EP …“ (auch „EP1“, „1. EP“, „Erziehungsperson 1“) sind Bezugsperson 1
und 2, dazu Bank, Geschwister und Familie; „ID Extern“ wird nicht übernommen. **Rechte:** Felder, die in der Akte nur mit
`children.manage` im Büro zu sehen sind, und die Bankdaten (`children.bank` und `children.edit`) bietet der Server nur dem an,
der das Recht hat, und lehnt sie sonst ab (403, `importAccess`). Der Eintrag im Zugriffsprotokoll nennt auch die Zahl der
Kinder mit Bankdaten.

**Grenzen:** Datei höchstens 5 MB (vor dem Lesen am `Content-Length` geprüft), 20 Tabellenblätter, je Blatt 2000 Zeilen
(im Hauptblatt also 2000 Kinder) und 100 Spalten, 2000 Zeichen je Zelle; **alle Blätter zusammen** höchstens
10 000 Zeilen, 400 000 Zellen (Zeilen × Spalten) und 3 Mio. Zeichen; Vorschau und Übernahme höchstens 12 MB (der Server
prüft die Summen der gesendeten Blätter noch einmal). Die .xlsx wird ohne Bibliothek gelesen
(`server/lib/xlsxReader.mjs`: zentrales ZIP-Verzeichnis, nur Arbeitsmappe, Beziehungen, gemeinsame Texte, Formate und
die Arbeitsblätter; je Teil höchstens 20 MB entpackt, alle Teile zusammen 60 MB, höchstens 2000 Einträge; ZIP64,
Verschlüsselung und fremde Kompression werden abgelehnt, die CRC-32 geprüft). Das XML wird **ohne reguläre Ausdrücke**
in einem Durchgang vorwärts gelesen: Fehlt ein schließendes `>`, Anführungszeichen, `?>`, `-->` oder `]]>`, ist die
Datei kaputt – nie wird von einer späteren Stelle neu gesucht, so bleibt auch eine präparierte Datei (z. B. 20 MB
„`<row>`“, gepackt wenige KB) linear schnell (unter einer Sekunde). Keine DTD, nur die fünf vordefinierten Entitäten.
Zusätzlich läuft das Lesen in einem **Worker-Thread** (`server/lib/xlsxWorker.mjs`, gestartet von `server/lib/xlsx.ts`)
mit Zeitgrenze 10 Sekunden (sonst „hat zu lange gedauert“) und 192 MB Heap (darüber „zu viele Daten“) – für alle Blätter
zusammen. Schon im Worker zählt er Zeilen, Zellen (auch die leeren links von einem Wert) und Zeichen aller Blätter (die
Summen oben plus Überschriften und Titelzeilen; darüber „zu viele Daten“), sodass er nie mehr an den Server übergibt –
auch nicht, wenn viele Zellen auf einen langen gemeinsamen Text zeigen; ein Blatt über seiner eigenen Grenze gibt seine
Zeilen zurück. Die Liste der Blätter wird ebenfalls nur vorwärts gelesen und bricht beim 21. Blatt ab. Unerwartete
Fehler des Lesers (kein Ablehnungsgrund, z. B. ein Programmfehler) stehen einmal im Log, ohne Inhalt der Datei. Immer
nur eine Datei zugleich (eine zweite bekommt „Gerade wird schon eine Liste gelesen“). Der Server antwortet währenddessen
weiter. Derselbe Worker liest auch Word-Dateien (.docx) für die
Einarbeitungs-Checklisten (`server/lib/docxReader.mjs`, gleiches ZIP-Verzeichnis und gleiche Grenzen).
Das Dockerfile kopiert alle drei .mjs-Dateien nach `/app/server/lib`; fehlen sie, meldet der Server das einmal im
Log, und .xlsx-Dateien werden mit einem Hinweis abgelehnt (CSV geht weiter). Alte .xls-Dateien und Dateien mit Passwort
werden mit dem Hinweis abgelehnt, sie als .xlsx zu speichern.

**Zugriffsprotokoll:** je Übernahme **ein** Eintrag „Kinder aus einer Liste übernommen“ mit der Zahl der Kinder (bei
mehreren Blättern auch der Zahl der Blätter, z. B. „12 Kinder angelegt aus 3 Tabellenblättern“; keine Namen),
geschrieben in derselben Transaktion wie die Kinder. Einzelne Einträge „Kind angelegt“ gibt es dabei nicht: wer ein
übernommenes Kind angelegt hat, steht im Import-Eintrag und in den Abschnitts-Stempeln der Akte. Hochladen und
Vorschau schreiben nichts.
