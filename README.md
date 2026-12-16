# [р] pilot study app

A web app for the pilot study on the Russian trill [р] in Namibian learners. It has two parts.

**Participant link (no password).** You send participants one link: `https://<your-domain>/join/<study key>`. On their phone or computer they:
1. read the information and give consent;
2. answer five questions (learner or native speaker, home language, Afrikaans level, stage of study, months of Russian, years in Russia);
3. check the microphone;
4. record each word of the study list once in its carrier phrase (*Я говорю …* / *Ek sê …*), in random order: 12 recordings for learners (hard [р], soft [р'] and Afrikaans /r/, each in four positions), 8 for native speakers.

Each person enters their name and gets an automatic code (P01, P02… for learners, R01… for native speakers). Names appear only in the researcher's participant list; scoring, results and exports use codes. If the page is closed, the same device resumes where it stopped. Learners with intermediate or fluent Afrikaans go into the "Oshiwambo + Afrikaans" group; the others go into the "no Afrikaans" group.

**Researcher area (password).** At `https://<your-domain>/`:
- **Participants:** copy the participant link, see who has recorded what, register someone in person, load or delete demo data.
- **Record:** record a participant yourself during an in-person session.
- **Score:** blind scoring. Raters see the word but not the participant or group. The page has a zoomable waveform, half-speed playback and drag-to-measure duration. The 0–3 score is suggested from the realisation and the number of contacts.
- **Results:** Table 2 (hard [р] by group), hard vs soft [р'], results by position with the Afrikaans baseline, by stage of study, per participant (Russian vs own Afrikaans /r/), and Cohen's kappa between two raters.
- **Export:** a CSV with one row per token and rating, and all audio as a ZIP for Praat.

Scoring scale: 0 = no tongue-tip contact ([л], [ɹ] or uvular); 1 = single tap; 2 = trill with two contacts; 3 = trill with three or more contacts.

## Demo data

"Load demo data" creates 9 **fictional** participants (D01–D09), synthetic recordings and two invented raters (DEMO1, DEMO2), so that you can try scoring and see the results tables. Demo data:
- are flagged in the database and never mixed with real data;
- appear only when "Dataset" is set to DEMO, under an orange warning banner;
- export only as files named `DEMO_fictional_…`.

**Never report demo numbers.** Delete the demo data before the real study ("Delete demo data"); real data are not affected.

## Configuration

| Variable | Purpose |
|---|---|
| `APP_PASSWORD` | Optional password for the researcher area. Leave it empty and the researcher area is open to anyone who knows the address. Set it to protect recordings and names. The user name can be anything. |
| `STUDY_KEY` | Optional. The secret part of the participant link. If not set, a random key is created once and kept in `/data/study_key.txt`. Change it to close the link. |
| `DATA_DIR` | Where the database and audio are stored (`/data` in Docker). |
| `PORT` | Default 3000. |

The word list, groups and stages are in `src/config.js`.

## Run locally

```bash
npm install
APP_PASSWORD=choose-a-password npm start
# researcher area: http://localhost:3000   participant link: printed in the console
```

Browsers allow the microphone only on `localhost` or over HTTPS.

## Put it on GitHub

```bash
git init
git add .
git commit -m "r-study app"
git branch -M main
git remote add origin https://github.com/<your-account>/r-trill-study.git
git push -u origin main
```

Make the repository **private**.

## Deploy on Coolify

1. **+ New → Application**, then choose your GitHub repository and the `main` branch.
2. **Build pack:** Dockerfile. **Port:** 3000.
3. **Environment variables:** optionally `APP_PASSWORD` (recommended) and `STUDY_KEY`.
4. **Persistent storage:** add a volume mounted at **`/data`**. Without it, all recordings are lost at the next deployment.
5. **Domain:** set a domain with HTTPS. The microphone does not work without HTTPS.
6. Deploy. Open the domain, enter the password, and copy the participant link from the Participants tab.

Health check: `GET /healthz`.

## Data protection

- Names are stored with each participant so you know who took part. They never appear in scoring, results or the CSV export. Without `APP_PASSWORD`, anyone who finds the address of the researcher area can see the names and play the recordings.
- Recordings and the database stay on your server in `/data`. Back up the volume and delete it when the study ends, as stated in the consent text.
- The consent text participants see is in `public/join.html`. Check it with your supervisor and adapt it to RUDN's requirements before sending the link.

## Notes on method

- The waveform helps with counting contacts; confirm uncertain tokens in Praat using the ZIP export.
- Re-recording a word replaces its audio and deletes earlier ratings of that token.
- Remote recordings vary in microphone and room. Ask participants to use a quiet room and, ideally, the same type of device; mention this as a limitation.
- With a few participants per stage, the stage table is descriptive, not a statistical test.
