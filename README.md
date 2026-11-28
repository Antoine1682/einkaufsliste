# Einkaufsliste

A shared shopping list for the supermarket. One list, no accounts. The page is in German and built for a phone: large rows, a drag handle to reorder, swipe into the cart, and a delete button fixed to the bottom.

Everyone who opens the site edits the same list. Changes are stored in SQLite and pushed to other open browsers over server-sent events, with a two-second refresh as a backup.

## Run

Node.js 22 or newer.

```bash
npm start
```

Open http://127.0.0.1:8741

The database file is `data/list.sqlite`. Set `PORT`, `HOST`, and `DATA_PATH` to change the defaults.

```bash
npm test
```

## Use

- **Artikel hinzufügen** adds a row to the shopping list and places the cursor in its label.
- Tap a row to select it (green). Tap the words or the pencil to rename it and set how many you need. The amount then sits beside the pencil.
- The total under the title is the sum of those amounts. The same total is on the cart and on each trip.
- **Kaufverlauf** is the round arrow at the top right. Each finished trip has its own **Löschen** button.
- Drag the grip on the left to change the order. It works with a finger or a mouse.
- Swipe a row left or right to put it in the cart. Swipe it there to send it back to the list.
- **Artikel löschen** moves the selected row into the trash for 24 hours. The trash icon sits next to the history arrow.
- **Einkauf beenden** in the cart clears the cart and the list, and saves the cart as a trip under **Verlauf**.

There is no login. Anyone with the address can change the list.

## Dauerhaft online

Die Liste braucht einen Rechner, der immer läuft, und eine Festplatte für `list.sqlite`. Ein kostenloser Server ohne Anmeldung gibt es dafür nicht. Der einfache Weg ist [Fly.io](https://fly.io): kleinstes Gerät plus 1 GB Speicher. Dafür ist ein Konto und eine Kreditkarte nötig. Die Rechnung für genau dieses Setup liegt unter 5 US-Dollar im Monat; Fly erlässt Rechnungen unter 5 Dollar. Ohne Karte stoppt ein Test-Server nach ein paar Minuten.

Einmalig, auf deinem Rechner, mit [flyctl](https://fly.io/docs/flyctl/install/):

```bash
fly auth login
# If the app name in fly.toml is taken, change the app = "..." line first.
fly apps create einkaufsliste
fly volumes create einkauf_data --region fra --size 1 --yes
fly deploy
```

Die Adresse ist danach fest, zum Beispiel `https://einkaufsliste.fly.dev`.

Die bisherige Einkaufsliste liegt nur auf der alten Arbeitsmaschine, nicht im Git. Nach dem ersten Deploy kann sie auf die Festplatte kopiert werden, solange die Datei `data/list.sqlite` noch da ist:

```bash
fly ssh sftp put data/list.sqlite /data/list.sqlite
fly machines restart
```

Wer ein Fly-API-Token erzeugt (Account → Access Tokens), kann den Deploy und dieses Kopieren jemand anderem überlassen. Das Token nicht ins Git legen.

Lokal mit Docker, wenn du einen eigenen Server hast:

```bash
docker build -t einkaufsliste .
docker run -d --name einkaufsliste -p 8741:8741 -v einkauf-data:/data einkaufsliste
```
