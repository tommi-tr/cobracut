# CobraCut: guida per il fotografo

CobraCut prende i tuoi shot, trova i volti e taglia il maggior numero di clip con i personaggi, senza mai ripetere un momento. Ogni clip esce orizzontale e verticale, a velocità normale e slow motion, a 30 fps.

## Installazione

**Mac** (macOS 13 o successivo). Prima controlla il processore in menu Apple > Informazioni su questo Mac.

- Chip Apple (M1, M2, M3…): `CobraCut-1.0.1-mac-arm64.dmg`
- Processore Intel: `CobraCut-1.0.1-mac-x64.dmg`

1. Apri il file .dmg e trascina CobraCut in **Applicazioni**.
2. Apri CobraCut. La prima volta il Mac lo blocca, perché l'app non è firmata con un certificato Apple.
3. Vai in **Impostazioni di Sistema > Privacy e sicurezza** e premi **"Apri comunque"**. Succede solo la prima volta dopo l'installazione.

**Windows** (64 bit)

1. Avvia il file `CobraCut-1.0.1-win-x64.exe`.
2. Se compare l'avviso SmartScreen, premi **"Ulteriori informazioni"** e poi **"Esegui comunque"**.

## Il primo lavoro in 3 passaggi

A destra, sotto **Evento**, compila **Nome dell’evento**, **Città**, **Paese**, **Data** e **Fotografo**: servono per didascalie e metadati. Sotto **Salva in** scegli la cartella di destinazione.

**1. Shot.** Trascina file o l'intera scheda nella finestra, oppure usa **Scegli i file** / **Scegli una cartella**. Poi premi **Trova i volti**.

**2. Volti.** Alla domanda **Chi sono i personaggi?** cerchia i volti giusti (quelli più probabili lo sono già; gli altri sono in **Altre persone**) e scrivi **Nome e cognome**. Se la stessa persona compare due volte, dai lo stesso nome a entrambe. Poi premi **Crea le clip**.

**3. Clip.** Le clip compaiono man mano che sono pronte. **Apri la cartella** ti porta ai file. **Ferma** interrompe il lavoro; **Nuovo lavoro** svuota tutto per il prossimo.

Se sotto **Personaggi** scegli **Automatico** invece di **Scelgo io**, il pulsante diventa **Trova i volti e crea le clip**: il programma sceglie chi è al centro degli shot e chi è in rubrica e va fino in fondo. Ricontrolla sempre chi ha scelto.

## Cosa trovi nella cartella

Ogni lavoro crea una cartella con data ed evento (per esempio `2026-09-03_Festival-di-Venezia`), senza sovrascrivere quelle già consegnate. Dentro ci sono **Orizzontali**, **Verticali** e `didascalie-getty.csv`.

Esempio di nome: `C0012_clip03_Monica-Bellucci_V_slomo.mp4`

| Pezzo | Significato |
|---|---|
| `C0012` | nome dello shot originale (se due shot si chiamano uguale: `C0012-b`, ecc.) |
| `clip03` | terza clip di quello shot |
| `Monica-Bellucci` | personaggio (più persone unite da `-e-`; manca se non hai scritto il nome) |
| `V` | verticale (`H` = orizzontale) |
| `slomo` | rallentata (se non c'è, velocità normale) |

Con uno shot 4K (3840×2160) l'orizzontale è 3840×2160 e il verticale 1216×2160: il verticale è un ritaglio, senza ingrandimenti.

`didascalie-getty.csv` contiene, per ogni file, titolo, didascalia in inglese, parole chiave, nomi, evento, luogo, data, credito e punto dello shot da cui viene la clip. **Serve per copiare o importare le didascalie: non è un modello ufficiale Getty. Controlla nomi, didascalie, data e luogo prima di inviare.**

## Rubrica: preparala prima dell'evento

Premi **Rubrica** > **Aggiungi da foto** e scegli una foto per persona, con un solo volto ben visibile. Il nome del file è il nome del personaggio: `Monica Bellucci.jpg`. In seguito viene riconosciuto da solo. La rubrica si riempie anche quando dai un nome ai volti (con **Ricorda i personaggi nominati** attivo). I volti restano solo su questo computer.

## Slow motion in camera (S&Q / HFR) e profili Log

- Lo slomo richiede uno shot girato con molti fotogrammi: a 100 fps ottieni il 30% (rallentato del 70%). Con 120 e 240 fps, se è attivo **Sempre fluido**, ottieni il 25%; con 50 fps il 60%; con 60 fps il 50%. Con 25 o 30 fps lo slomo non è possibile.
- Se la macchina ha già rallentato il video in ripresa (S&Q, HFR), controlla nella riga dello shot **Velocità di ripresa** e scegli quella reale, per esempio **Girato a 100 fps**.
- Colore: con **Colore automatico** il programma converte S-Log3, HLG e PQ quando la macchina lo scrive nel file. Per C-Log, F-Log, N-Log, V-Log, o se i colori restano piatti, scegli il profilo nella riga dello shot o in **Impostazioni > Colore**. Per una tua LUT scegli **LUT personale (.cube)** e poi **Scegli il file .cube**.

## Impostazioni che conviene conoscere

- **Durata minima** (5 s) e **Durata massima** (10 s): abbassando la minima ottieni più clip.
- **Formati** e **Velocità**: togli una versione se hai fretta o poco spazio.
- **Audio nelle clip a velocità normale**: lo slomo è sempre muto.
- **Formato file**: lascia **H.264 (.mp4)** se non ti serve altro; ProRes occupa circa 7 volte di più.
- **Qualità**: **Massima**, **Alta** o **Leggera**.
- **Grandezza minima del volto**: abbassala se i personaggi sono lontani.

## Se qualcosa non va

| Messaggio o problema | Cosa fare |
|---|---|
| "Non ho trovato volti in questi shot" | Controlla che i soggetti siano visibili e a fuoco; abbassa **Grandezza minima del volto**. |
| "Nessun momento continuo di almeno … s" | Cerchia altri volti o riduci **Durata minima**. |
| "Non sono riuscito a capire da solo chi è il personaggio" | Cerchia tu i volti e premi **Crea le clip**. |
| "…file danneggiato o registrazione interrotta" | Ricopia il file dalla scheda. |
| "File non più raggiungibile" | Ricollega disco o scheda e riprova. |
| "Disco pieno" / "Spazio insufficiente" | Libera spazio o cambia **Salva in**, poi premi **Crea le clip**. |
| "…il file .cube non è stato indicato o non esiste più" | Sceglilo di nuovo in **Impostazioni**. |
| "Ignorati perché non sono video" | Normale per foto e altri file. |
| Tempo previsto più lungo del girato | Togli una versione nelle impostazioni. |
| Programma chiuso a metà lavoro | Riaprilo e premi **Riprendi**. |

## Aggiornamenti e report

CobraCut cerca aggiornamenti da solo, poco dopo l'avvio e poi ogni 6 ore. Puoi farlo anche con **Impostazioni > Cerca aggiornamenti**. Quando una versione è pronta premi **Riavvia e aggiorna** (non durante un lavoro). Su Mac l'app deve stare in **Applicazioni**.

Se qualcosa si rompe, il report si crea da solo. **Invia report** (o **Impostazioni > Report dei problemi > Crea e invia**) apre una mail e la cartella con il file: **allega tu il file evidenziato**, scrivi l'indirizzo di chi ti assiste e invia. **Apri** mostra tutti i report. Non contengono volti o filmati, e nomi e percorsi vengono tolti.
