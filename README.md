# [р] pilot study app

A small web app for the pilot study on the Russian trill [р] in Namibian learners. It covers:

1. **Participants**: register each speaker by code (P01, R01…, never a name), with group, stage, home language, Afrikaans level, months of Russian study and years in Russia. Recording is blocked until written consent is ticked.
2. **Record**: the browser records each word of Table 3 in its carrier phrase (*Я говорю …* / *Ek sê …*), in a random order fixed per participant, twice. Echo cancellation, noise suppression and automatic gain are switched off so the audio is suitable for phonetic analysis. Native speakers record the Russian words only (32 tokens); learners record Russian and Afrikaans (48 tokens).
3. **Score (blind)**: raters see the word but not the participant or group. A zoomable waveform with slow playback helps count tongue-tip contacts; dragging on it measures duration. The 0–3 score is suggested from the realisation and contacts, and the rater can change it.
4. **Results**: Table 2 (hard [р] by group), hard vs soft [р'], results by position with the Afrikaans baseline, results by stage, a per-participant comparison of Russian with the speaker's own Afrikaans /r/, and Cohen's kappa between two raters.
5. **Export**: one CSV row per token and rating, plus all audio as a ZIP for Praat.

Scoring scale: 0 = no tongue-tip contact ([л], [ɹ] or uvular); 1 = single tap; 2 = trill with two contacts; 3 = trill with three or more contacts.

The word list, groups and stages are in `src/config.js`.

## Run locally

```bash
npm install
APP_PASSWORD=choose-a-password npm start
# open http://localhost:3000 (user name: anything, password: the one above)
```

Browsers allow microphone access only on `localhost` or over HTTPS.

## Put it on GitHub

```bash
git init
git add .
git commit -m "r-study app"
git branch -M main
git remote add origin https://github.com/<your-account>/r-trill-study.git
git push -u origin main
```

Make the repository **private**. The code holds no recordings, but there is no reason to publish it.

## Deploy on Coolify

1. In Coolify: **+ New → Application → Private Repository (with GitHub App)** or **Public Repository**, and choose this repository and the `main` branch.
2. **Build pack:** Dockerfile. **Port:** 3000.
3. **Environment variables:** add `APP_PASSWORD` with a strong password.
4. **Persistent storage:** add a volume mounted at `/data`. The database and every recording are kept there. Without it, all data are lost at the next deployment.
5. **Domain:** set a domain and keep HTTPS on, because the microphone does not work without HTTPS.
6. Deploy, then open the domain. The browser asks for the password; the user name can be anything.

Health check: `GET /healthz`.

## Data protection

- Use participant codes only. Keep the list linking codes to names on paper or offline, never in this app.
- Recordings and the database stay on your server in `/data`. Back up that volume (Coolify can schedule backups) and delete it when the study ends, as described in your consent form.
- Raters work blind to group and participant.

## Notes on method

- The waveform is a help for counting contacts, not a replacement for Praat. Check uncertain tokens in Praat using the ZIP export.
- Re-recording a word replaces its audio and deletes earlier ratings of that token.
- With a few participants per stage, the stage table is descriptive, not a statistical test.
