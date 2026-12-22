# CobraCut

App desktop (Mac e Windows, Electron) per un fotografo di eventi che lavora con Getty Images: dagli shot in 4K ricava clip con i personaggi, orizzontali e verticali, normali e slow motion, con didascalie in CSV. L'elaborazione è locale.

Guida per chi la usa: [docs/GUIDA.md](docs/GUIDA.md).

## Sviluppo

Serve Node 22 o successivo.

```sh
npm ci
npm run fetch-ffmpeg   # scarica ffmpeg/ffprobe in vendor/
npm start
npm test               # test unitari
npm run test:e2e       # prove complete, lente
```

Installer in locale: `npm run dist:mac` o `npm run dist:win` (risultato in `dist/`).

## Mappa del codice

| File | Cosa fa |
|---|---|
| `src/main/main.js` | finestra, avvio e riavvio del motore, dialoghi |
| `src/main/preload.js` | ponte sicuro tra finestra e programma |
| `src/main/updater.js` | aggiornamenti (Windows: electron-updater; Mac: scarica, verifica, sostituisce) |
| `src/main/reports.js` | report anonimizzati |
| `src/main/log.js` | log |
| `src/renderer/index.html`, `app.js`, `style.css` | interfaccia |
| `src/engine/worker.js` | processo separato del motore |
| `src/engine/studio.js` | stato, impostazioni, analisi, creazione delle clip, ripresa sessione |
| `src/engine/probe.js` | lettura dei file e metadati della macchina |
| `src/engine/analyze.js` | ricerca e inseguimento dei volti |
| `src/engine/faces.js` | rilevamento (YuNet) e riconoscimento (SFace) |
| `src/engine/cluster.js` | raggruppa i volti e propone i personaggi |
| `src/engine/book.js` | rubrica |
| `src/engine/planner.js` | tagli senza sovrapposizioni e velocità dello slomo |
| `src/engine/framing.js` | ritaglio orizzontale/verticale che segue il soggetto |
| `src/engine/render.js`, `encoders.js`, `ffmpeg.js` | codifica video |
| `src/engine/color.js` | LUT Log/HDR verso Rec.709 |
| `src/engine/naming.js`, `getty.js` | nomi file, didascalie, CSV |
| `scripts/` | download di ffmpeg, firma ad-hoc Mac, icona |

## Pubblicare una nuova versione

1. Aumenta la versione: `npm version 1.0.1 --no-git-tag-version` (aggiorna anche `package-lock.json`).
2. Aggiorna `docs/NOVITA.md` (diventa il testo della release, compresi i nomi dei file da scaricare) e i nomi dei file in `docs/GUIDA.md`.
3. Fai push su `main`. Il workflow `.github/workflows/build.yml` prova, compila e crea la release `vX.Y.Z`. Se la versione esiste già non pubblica nulla. Le modifiche ai soli `.md` non avviano il workflow.

Attenzione: il workflow parte e può pubblicare anche dai rami `claude/**`.

## Aggiornamenti automatici

L'app legge le release del repository indicato in `package.json` (`cobracut.updateRepo`) e in `electron-builder.yml` (`publish`): devono coincidere. **Il repository deve essere leggibile pubblicamente**, altrimenti gli aggiornamenti non funzionano. `cobracut.supportEmail` è il destinatario dei report: se è vuoto, l'utente deve scrivere l'indirizzo a mano.

## Aggiungere un certificato di firma

Oggi il Mac ha solo una firma ad-hoc e Windows nessuna: per questo compaiono gli avvisi al primo avvio.

1. Esporta il certificato in `.p12`/`.pfx`; salvalo nei segreti del repository come `CSC_LINK` (in base64) e `CSC_KEY_PASSWORD`. Per certificati diversi su Windows si usano `WIN_CSC_LINK` e `WIN_CSC_KEY_PASSWORD`.
2. Nel workflow passa i segreti al passo `npm run` e togli `CSC_IDENTITY_AUTO_DISCOVERY: "false"`.
3. Per il Mac **togli `identity: null`** da `electron-builder.yml`. `scripts/after-pack.js` salta la firma ad-hoc quando `CSC_LINK` è presente, quindi imposta quella variabile solo per la piattaforma giusta.
4. Per eliminare l'avviso su Mac serve un certificato "Developer ID Application" e anche la notarizzazione (account Apple Developer).

## Licenze di terze parti

| Componente | Licenza |
|---|---|
| ffmpeg / ffprobe 6.1.1 (eseguibili separati, non modificati) | GPL v3 |
| YuNet (modello di rilevamento volti) | MIT |
| SFace (modello di riconoscimento) | Apache 2.0 |
| Inter (carattere) | SIL OFL 1.1 |
| Electron, onnxruntime | MIT |
