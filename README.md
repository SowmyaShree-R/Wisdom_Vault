# WisdomVault

WisdomVault helps artisans document a craft in their own words. Oral accounts can lose important details when they are passed on, especially when a technique has a local name or depends on a subtle visual cue. The goal is to keep the original account available, turn it into a searchable record and let contributors resolve questions before publication.

## How the demo works

1. A contributor records a microphone or browser tab, uploads a clip or writes an account.
2. The contributor checks the transcript against playback and can prepare an English translation.
3. Local models draft a record with a summary, relevant sections, supporting excerpts and questions.
4. A reviewer can request clarification. The contributor opens My knowledge, answers the questions and reviews proposed changes before resubmitting. Approval makes the record visible in Explore knowledge within this browser.

## Agentic workflow and architecture

The agent roles form a fixed workflow. Application code coordinates model calls and human decisions. There is no autonomous planner, independent agent messaging or training on submitted accounts.

| Role | Implementation | Decision or output |
| --- | --- | --- |
| Capture and speech | React, MediaRecorder, FastAPI, faster-whisper, Silero VAD | Sample voiced audio, suggest a language and retry repetitive passages |
| Translation | translation.py, NLLB via CTranslate2 | Produce an optional editable English version |
| Extraction and gap detection | summarizer.py, Qwen3 via llama.cpp | Structure the account and propose up to three clarification questions |
| Evidence and similarity | knowledge.py, multilingual E5 via ONNX Runtime | Retrieve source excerpts and flag possible overlap for review |
| Refinement | clarify.py and src/Clarifications.tsx | Propose changes from replies and retain answers as notes when checks fail |
| Review | Contributor and administrator dashboards | People decide what to submit, revise, approve or reject |

## Project structure and storage

- **src/** contains the React and TypeScript frontend, routes, CSS, browser storage and dashboard views. Vite forwards local API calls using vite.config.ts.
- **speech.py** and **speech_checks.py** handle transcription and retry decisions on port 8011.
- **knowledge.py** serves analysis, translation and clarification on port 8012. The supporting model modules are listed above.
- **backend.py** provides a separate account and draft API on port 8010. SQLAlchemy defines and creates profiles, sessions and drafts. SQLite is the default. PostgreSQL is optional. The browser demo uses IndexedDB independently.
- `check_*.py` and **`*.test.tsx`** cover Python services and frontend flows. **requirements.txt** and **package-lock.json** specify dependencies.

## Install on Windows x64

Use Python 3.12, Node.js 26 with npm, Git and PowerShell. The included llama.cpp setup targets Windows x64 CPUs. Allow several GB for dependencies and local models. Initial setup requires internet access. No cloud AI key is required.

```powershell
git clone https://github.com/SowmyaShree-R/Wisdom_Vault.git
Set-Location Wisdom_Vault
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
npm.cmd ci
```

### Environment configuration

All settings are optional. For Vite, copy .env.example to .env.local and set VITE_DEMO to true for the development demo or false for the account flow. Restart Vite after changes. Never put secrets in VITE_ variables. Python reads the process environment directly. It does not load .env.local. To override the API defaults set $env:DATABASE_URL and $env:COOKIE_SECURE in the API terminal before startup. Use 0 for localhost HTTP or 1 for HTTPS cookies.

### Run the demo

Run the commands below in separate PowerShell terminals from the repository root. On first use, complete the model downloads in **Local knowledge analysis** before generating records, **Local speech recognition** before using audio and **Reviewing multilingual recordings** before translating. The frontend alone is enough to browse sample screens.

```powershell
# Terminal 1
npm.cmd run dev -- --host 127.0.0.1
# Terminal 2
.venv\Scripts\python.exe knowledge.py
# Terminal 3
.venv\Scripts\python.exe speech.py
```

Open [Share knowledge](http://127.0.0.1:5173/share) or use the address Vite prints. Keep the same browser profile, hostname and port to access saved contributions. Use only material you have permission to share. Keep recordings, database files, model downloads and exports outside Git.

### Optional account development mode

Set VITE_DEMO=false as described above. Start the API and frontend in separate PowerShell terminals:

    .venv\Scripts\python.exe -m uvicorn backend:app --port 8010
    npm.cmd run dev -- --host 127.0.0.1

Vite proxies /api to port 8010. Open /login and create an account. Registration always creates a contributor.
To grant a specific existing account administrator access locally, replace USERNAME and run:

    .venv\Scripts\python.exe backend.py promote USERNAME

Refresh /app. The Users page reads real accounts. Archive examples, AI, settings and admin statistics remain demonstrations.
Private text drafts persist in vault.db. Keep this database private. For a fresh PostgreSQL database set DATABASE_URL to a SQLAlchemy postgresql+psycopg connection URL before starting the API and before running administrative commands. This creates tables on startup and does not migrate existing SQLite data.
Authentication uses local passwords and sessions. Supabase Auth is not configured. Keep this development setup local. Before deployment configure HTTPS, COOKIE_SECURE=1, login rate limits and a production reverse proxy.

Run checks with:

    .venv\Scripts\python.exe check_api.py
    npm.cmd run build

## Presentation mode

The Vite development server defaults to a local, login-free demo. Start with npm run dev -- --host 127.0.0.1 and visit /share. Use the workspace selector to switch dashboards. Submit a contribution, open Admin Dashboard and Verification queue, approve it, then return to User Dashboard and Explore knowledge. My knowledge lets you delete local recordings. Data stays in IndexedDB for this origin and browser profile. No server role changes occur.

For tab capture, select the source tab with audio enabled. Use only recordings you have permission to share. Transcribe uses the separate local Whisper Large V3 Turbo service below. Verify the text before submitting. Live agent conversations and agent statistics remain examples.

For the authenticated development flow described above, set VITE_DEMO=false in .env.local and restart Vite. Production builds always disable the demo.


## Local speech recognition

From the project directory install requirements.txt into the Python 3.12 environment. On a fresh installation, download the weights once with:

    .venv\Scripts\python.exe -c "from huggingface_hub import snapshot_download; snapshot_download('mobiuslabsgmbh/faster-whisper-large-v3-turbo',revision='0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf',local_dir='.runtime/turbo',allow_patterns=['*.json','model.bin'])"

Start the speech service in another terminal before using Transcribe:

    .venv\Scripts\python.exe speech.py

The Vite dev server forwards /api/transcribe to 127.0.0.1:8011. This separate loopback service runs one CPU job at a time, loads the model on first speech input, and uses local files only. No audio goes to a cloud transcription API. Requests queue while the CPU is busy. Cancel transcription closes the browser request and the speech service stops the active worker on disconnect. A running job times out after 30 minutes.

Share knowledge accepts up to 64 MB and ten minutes per transcription. Auto-detect identifies the main spoken language. Use the dropdown to correct it. The service skips silence with Silero VAD and flags likely repetition or uncertain passages. Verify names, terminology and timestamps against playback. Retry replaces the editor text on success. The original transcript and the edited text are both stored with the submitted recording in browser storage.

Run .venv\Scripts\python.exe check_speech.py to test silence and invalid inputs. Supply a short audio filename as an optional argument for a live transcription test.

During transcription the client polls the local /api/transcribe/progress endpoint with an anonymous per-request identifier. Audio position reflects completed segment timestamps, including any silence skipped before them. It can pause during decoding. Clips up to 30 seconds use one window, so the percentage may stay at zero until the result arrives. The elapsed clock measures wall time, including queuing. Run .venv\Scripts\python.exe check_progress.py path-to-recording.wav with Vite and speech.py running to verify the live path.

## Local knowledge analysis

Run .venv\Scripts\python.exe knowledge.py from the project folder in another terminal. Vite proxies /api/analyze to this localhost service on port 8012. For a fresh installation use the Python requirements and fetch the tokenizer and quantized model once:

    New-Item -ItemType Directory -Force .runtime/e5
    curl.exe -fsSL https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/tokenizer.json -o .runtime/e5/tokenizer.json
    curl.exe -fsSL https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/onnx/model_int8.onnx -o .runtime/e5/model.onnx

For a fresh Windows installation also run .\setup_summary.ps1 to install the checksum-verified llama.cpp CPU runtime and Qwen3 4B Instruct 2507 model (approximately 2.5 GB). The analysis service starts a loopback-only llama.cpp process on demand. The first request includes model loading time. Run .venv\Scripts\python.exe check_knowledge.py for offline regression tests.

After transcription, review the words and click Generate knowledge record. Qwen writes an editable summary, selects topic-dependent headings and proposes missing details as questions. The original account remains separate. E5 matches relevant excerpts to help with review. A matching excerpt does not prove the generated claims. Review quantities and steps before publication. Similarity checks compare the first 600 characters of up to 60 other non-rejected submissions. Human review is essential. This does not establish factual accuracy or resolve contradictory claims.

Earlier submissions can be reopened in My knowledge. For an existing pending record open Verification queue, select Generate summary preview, review or edit the output and choose Use this summary. Saving a preview does not approve it. Generating a revised record and submitting it sends it back to review, including previously approved records. The original recording stays attached unless you remove it. Reviewers can approve, request clarification or reject. Only approved records appear in Explore. Samples remain separate.



## Demo tabs

The local user and admin dashboards share the same browser database. Select the workspace switcher to change views. User settings set a display name for future submissions and the preferred transcription language. Admin settings persist the workspace label and analytics period. Users groups contributions by recorded names. Older records without a name are unattributed. This is a shared demo profile, with no account isolation.

In the admin dashboard, select a category, person, chart bar or graph node to explore matching records. Interviews includes recordings and timestamped transcripts. Agent control center can rerun local analysis as a preview. The activity list records saved submission, review and analysis events. Only submission and approval dates can be reconstructed for older records. Deleting a record removes its associated activity. Asking for clarification withdraws an approved record until it has been reviewed again.

Run node_modules/.bin/vitest.cmd run to test the demo and npm.cmd run build to check compilation.


## Reviewing multilingual recordings

In Share knowledge, choose Detect language to sample up to three parts of the speech. Confirm or change the suggested language in the dropdown before starting transcription. If you know the language, select it directly. For Kannada with English craft terms, select Kannada and check technical terms against playback. The service retries repetitive passages in shorter windows and flags remaining concerns.

Use Translate to English after correcting the transcript. Review the editable translation, especially measurements and craft terms. Generate record from selects which version drives the draft. Editing the source invalidates its translation.

The local knowledge.py service uses [Meta NLLB-200 distilled 600M](https://huggingface.co/facebook/nllb-200-distilled-600M) via [JustFrederik's int8 conversion](https://huggingface.co/JustFrederik/nllb-200-distilled-600M-ct2-int8) under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) for noncommercial use. On a fresh installation, download these files once from the project directory.

```powershell
.venv\Scripts\python.exe -c "from huggingface_hub import snapshot_download; snapshot_download('JustFrederik/nllb-200-distilled-600M-ct2-int8',revision='302d78f00e6fdb50a1064059df7c392b735e9d05',local_dir='.runtime/nllb',allow_patterns=['model.bin','tokenizer.json','shared_vocabulary.txt','config.json','README.md'])"
```
