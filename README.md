# 36 Fragen zum Verlieben

**Zur App: <https://casparjones.github.io/36-question-love/>**

Die 36 Fragen nach Arthur Aron (1997) als Webapp für zwei Geräte. Beide gehen
gemeinsam durch die Fragen; weiter geht es erst, wenn beide bestätigt haben. Am
Ende läuft ein gemeinsamer 4-Minuten-Timer für den Blickkontakt, der mit einem
Gong endet.

Reines HTML/CSS/JavaScript ohne Build-Schritt. Bibliotheken und Schriften liegen
im Repository, es wird nichts von fremden CDNs geladen.

## Ablauf

1. Gerät A öffnet die Seite, gibt (optional) einen Namen ein und öffnet einen Raum.
2. Gerät B scannt den QR-Code – oder öffnet die Seite und tippt den Code ein.
   Das funktioniert zwischen Handys genauso wie zwischen PC und Handy.
3. Beide bestätigen jede Frage mit „Beantwortet – weiter“. Im Kreis der Person,
   die bestätigt hat, erscheint ein Daumen.
4. Nach Frage 36 klicken beide „Bereit“, dann läuft der Timer auf beiden Geräten.

Verlässt jemand die Runde, schließt den Tab oder verliert die Verbindung, sieht
das andere Gerät ein zerbrochenes Herz mit einem Hinweis. Nach einem Neuladen
oder einer kurzen Unterbrechung geht es an derselben Stelle weiter.

## Lokal ausprobieren

```sh
python3 -m http.server 8000
```

Dann `http://localhost:8000/` in zwei Tabs öffnen. Mit `?t=10` dauert der Timer
nur 10 Sekunden, z. B. `http://localhost:8000/?t=10`.

Damit ein Handy den QR-Code öffnen kann, muss die Seite unter einer Adresse
laufen, die das Handy erreicht (GitHub Pages oder die LAN-IP des Rechners).

## Synchronisation

Es gibt zwei Wege; welcher aktiv ist, entscheidet `config.js`.

### Direktmodus (Standard)

Ist `firebaseUrl` leer, synchronisieren sich die Geräte über einen öffentlichen
MQTT-Broker (HiveMQ, als Ausweichmöglichkeit EMQX und Mosquitto). Dafür ist
kein Account nötig. Übertragen werden nur der Name, der Fortschritt und der
zufällige Raumcode – keine Antworten. Öffentliche Broker geben keine Garantie
für Verfügbarkeit.

### Firebase Realtime Database

1. In der Firebase-Konsole ein Projekt mit einer **Realtime Database** anlegen.
2. Unter „Regeln“ den Zugriff auf die Räume freigeben:

   ```json
   {
     "rules": {
       "rooms36": {
         "$room": { ".read": true, ".write": true }
       }
     }
   }
   ```

3. Die Datenbank-Adresse hinterlegen, z. B.
   `https://mein-projekt-default-rtdb.europe-west1.firebasedatabase.app`:
   - **über GitHub:** Repository → Settings → Secrets and variables → Actions →
     Variables → `FIREBASE_URL`. Der Workflow schreibt sie beim Deployment in
     `config.js`.
   - **oder direkt** in `config.js` bei `firebaseUrl` eintragen.

Die App spricht Firebase über die REST-Schnittstelle an, ein SDK oder API-Key
ist nicht nötig. Alte Räume bleiben unter `rooms36` liegen und können in der
Konsole gelöscht werden.

## Veröffentlichen auf GitHub Pages

1. Repository auf GitHub anlegen und nach `main` pushen.
2. Settings → Pages → Source: **GitHub Actions**.
3. Der Workflow `.github/workflows/pages.yml` veröffentlicht bei jedem Push.

Ohne die Variable `FIREBASE_URL` läuft die Seite im Direktmodus.

## Aufbau

| Datei | Inhalt |
|---|---|
| `index.html`, `css/style.css` | Oberfläche |
| `js/app.js` | Ablauf, Ansichten, Timer |
| `js/sync.js` | Synchronisation (MQTT und Firebase) |
| `js/sound.js` | Gong per Web Audio |
| `js/questions.js` | Die 36 Fragen |
| `config.js` | Einstellungen |
| `vendor/`, `fonts/` | MQTT.js, qrcode-generator (beide MIT), Fraunces und Bricolage Grotesque (beide OFL) |
