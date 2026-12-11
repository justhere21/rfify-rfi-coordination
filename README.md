# RFIfy: AI-Assisted RFI Triage and Status Tracking

RFIfy is Team 5's INFO 492 capstone project. It explores whether an AI-assisted pre-routing review and a shared status view can reduce avoidable delays as a Request for Information (RFI) moves from a subcontractor to a general contractor (GC) and then to the design team. AI findings are recommendations only; people retain authority over routing, design, cost, schedule, safety, and approval decisions.

Website: [https://rfify-rfi-coordination-k6vd8o7z5-rfi-fy.vercel.app/site/]
Demo Video: [https://rfify-rfi-coordination-k6vd8o7z5-rfi-fy.vercel.app/site/demo.html]

## Final thesis verdict

The current evidence does **not** validate the original target of reducing average RFI response time by at least 20%. The team's Demo 4 comparison reported 3:58 for a manual workflow, 3:35 in RFIfy, and 3:04 with a general-purpose LLM. RFIfy was 23 seconds, or 9.7%, faster than the manual workflow but below the 20% target. This was a small task-time comparison, not a measurement of the full construction RFI response cycle.

## Deliverables

| Deliverable | Location | Status |
| --- | --- | --- |
| GTM claims table | [`CLAIMS.md`](CLAIMS.md) | Current landing-page and linked-analysis claims audited; reconcile the final video and page before handoff |
| Final application / Demo 5 | [`demo4/app/`](demo4/app/) | Runs locally; no verified public deployment URL is recorded |
| Demo 1–4 artifacts | [`docs/`](docs/), [`demo2/`](demo2/), [`demo3/`](demo3/), [`demo4/`](demo4/) | Included |
| RFI Lab artifacts | [`demo2/data/`](demo2/data/) and [`eval/evaluation-lab-writeup.md`](eval/evaluation-lab-writeup.md) | Included |
| Code and tests | [`src/`](src/), [`scripts/`](scripts/), and [`tests/`](tests/) | Included |
| Data and provenance | [`data/`](data/) and [`demo4/`](demo4/) | Included |
| Agent prompt | [`prompts/triage_prompt.txt`](prompts/triage_prompt.txt) | Included |
| Dependencies | [`package.json`](package.json) and [`package-lock.json`](package-lock.json) | Pinned |
| Deployment guidance | [`DEPLOY.md`](DEPLOY.md) and [`vercel.json`](vercel.json) | Documented; hosted release not verified |
| Stakeholder interview evidence | [`docs/stakeholder-interview-transcript.md`](docs/stakeholder-interview-transcript.md) and [`docs/stakeholder-interview-evidence.md`](docs/stakeholder-interview-evidence.md) | Question-organized interview record and analysis included; raw transcript/audio not available |
| Data and reproducibility note | [`docs/data-and-reproducibility.md`](docs/data-and-reproducibility.md) | Included |
| Link audit | [`docs/link-check-2026-12-03.md`](docs/link-check-2026-12-03.md) | Included |

## Demo history

| Demo | Question and implementation | Evidence in this repository | Main limitation |
| --- | --- | --- | --- |
| Demo 1 | Can a pre-check identify missing details, conflicts, and related RFIs? | [`docs/demo-note.md`](docs/demo-note.md), [`data/synthetic/`](data/synthetic/), and [`docs/data-justification.md`](docs/data-justification.md) | Synthetic cases do not measure real response time |
| Demo 2 | Can the system detect conflicts, suggest a reviewer, and preserve a human approval gate? | [`demo2/`](demo2/) and the ten selected Lab cases | The answer-key vocabulary does not map cleanly to every model label |
| Demo 3 | Can the workflow connect project records, queue RFIs, and expose status across 25 benchmark cases? | [`demo3/`](demo3/) and 25 stored results | The answer key is a draft and stored outputs are not an independent validation of real-world accuracy |
| Demo 4 | Can role-based handoffs, source lookup, and review gates support a complete Sub → GC → Design workflow? | [`demo4/app/`](demo4/app/), [`demo4/README.md`](demo4/README.md), and the merged Raken exports | The timing comparison was small and measured task completion, not the full RFI cycle |
| Demo 5 | Final live demonstration of the culminating Demo 4 system | Start the app with `npm run demo4:app` and use the final presentation walkthrough | The live class demonstration and public demo URL must be confirmed by the team |

## Repository map

- `api/`: serverless entry point for the Vercel adapter.
- `data/`: public/proxy metadata, team-authored synthetic cases, prepared artifacts, and provenance notes.
- `demo2/`: RFI Lab and conflict/routing evaluation artifacts.
- `demo3/`: 25-case benchmark, stored results, schemas, and the earlier dashboard.
- `demo4/app/`: final role-based application, evaluation inputs, sample uploads, and UI.
- `demo4/`: Raken-derived daily-log exports and reproducibility scripts.
- `docs/`: project lens, data justification, evaluation planning, interview evidence, and final audit notes.
- `prompts/`: versioned triage prompt used by the application.
- `scripts/`: preparation, validation, interval, and handoff scripts.
- `src/`: application, routing, evaluation, storage, authentication, and model-integration code.
- `tests/`: offline data, metric, and application regression tests.

## Run the final application locally

Requirements: Node.js 20 or later, npm, and Python 3 for the Raken rebuild tests.

```sh
npm ci
cp .env.example .env
npm run demo4:app
```

Open <http://127.0.0.1:3000>. Set `INITIAL_GC_PASSWORD` in `.env` before the first start. The GC can set or reset passwords for the other seeded users from the directory view.

For a deterministic offline demonstration, set `RFI_FAKE_AI=1`. For a live Gemini review, set `GEMINI_API_KEY` and leave `RFI_FAKE_AI` unset. Never commit `.env` or API keys.

To load the provided sample sequence into a clean local state:

```sh
npm run demo4:seed -- --reset
npm run demo4:app
```

## Reproduce the data and checks

```sh
npm ci
npm run validate-data
npm run intervals -- --check
npm run prepare-demo2
npm run validate-demo2
npm run evaluate:team -- --check
npm test
```

Preparation and validation commands are offline. Commands that perform live model evaluation require an operator-supplied `GEMINI_API_KEY`. See [`docs/data-and-reproducibility.md`](docs/data-and-reproducibility.md) for dataset boundaries and metric formulas.

## Data provenance

The repository keeps different evidence types separate:

- **Public prebid/preconstruction metadata:** 17 distinct RFI records from the Lee-Whedon Memorial Library and Willis ISD projects. Sixteen have readable date pairs. These are useful project proxies, not measured GC routing events.
- **Team-authored synthetic data:** controlled RFI, email, and meeting-minute cases used to test validation and model behavior. Synthetic cases are not field observations.
- **RFI Lab cases:** ten team-provided text summaries with a separate answer key.
- **Demo 3 benchmark:** 25 cases with stored outputs and a draft answer key.
- **Raken-derived field-log exports:** 40 daily-log dates, 89 work-log rows, 12 notes, and 25 annotated coordination events across the two supplied periods. The logs mention RFIs and field conditions, but the underlying RFI records and complete approval histories were not supplied.

Original third-party PDFs are linked rather than redistributed. See [`data/README.md`](data/README.md), [`data/sources.json`](data/sources.json), and [`demo4/README.md`](demo4/README.md).

## Prompt, model, and human review

The main prompt is versioned at [`prompts/triage_prompt.txt`](prompts/triage_prompt.txt). The live integration uses the Google Gen AI SDK and reads the model name from `GEMINI_MODEL` when supplied. The system can flag information-quality issues and suggest a next reviewer, but a human must approve, request clarification, route, or answer the RFI.

## Dependencies

Runtime dependencies are pinned in `package-lock.json`:

- `@google/genai` for live Gemini requests;
- `ajv` and `ajv-formats` for schema validation;
- `dotenv` for local environment configuration.

No build step is required for the static frontend. The Node server serves the files in `demo4/app/public/` directly.

## System Design

RFIfy is a serverless web app built from  HTML, CSS and JavaScript pages in public/, which Vercel serves as-is with no build step. One Vercel function handles every request and can run for up to 300 seconds. Google Gemini (gemini-flash-latest) triages each RFI for conflicts, severity and missing information, and recommends how to route it. Each user group gets a role-specific dashboard, and the RFI detail page puts essential information at the top with the rest in collapsible sections. Contextual help boxes appear throughout, every RFI keeps its own timeline of documented correspondence, and the Notification Center alerts users when their attention is needed. App data lives in Upstash Redis under a single key, rfify:state. Uploads of up to 4 MB each go to Vercel Blob through Vercel's automatic OIDC tokens or a read-write token, and with a private store, files can only be opened through RFIfy. Passwords are stored hashed, and sign-in uses a signed cookie valid for 14 days. 

### Approval gates and role-based access
The approval gates keep people in control. Every AI recommendation needs explicit user approval, and no information is created, modified or changed without the appropriate user's consent, so the AI supports decisions and never makes them. AI answers are checked before they're shown, and a failed review is flagged to the GC and can be retried. The GC approves new accounts, roles come from the company type, and users see only the information relevant to their responsibilities. 

## Stakeholder evidence

The previous team repository contained a question-organized interview record from October 29, 2026, with Roland L., a general contractor who reported working in the field since 2006 or 2007. The interview emphasized a simple interface, dashboard organization by project and trade, visible status, optional deeper explanations, and human review before AI-assisted routing or submission. The source is included at [`docs/stakeholder-interview-transcript.md`](docs/stakeholder-interview-transcript.md), with its design implications summarized in [`docs/stakeholder-interview-evidence.md`](docs/stakeholder-interview-evidence.md).

The source file says the responses were organized by question and refers to separate original, unedited transcripts. Those raw transcripts and any audio recording were not present, so this repository labels the available record accurately rather than presenting it as a raw verbatim source.

## Team links

- [Team website](https://sites.google.com/uw.edu/ai-assisted-rfi-pre-routing/home)
- [Data page](https://sites.google.com/uw.edu/ai-assisted-rfi-pre-routing/data)
- [Shared presentation](https://docs.google.com/presentation/d/1uogy_w6I_XyHIMQvJlo3LRK1j2nPVc3sPa-Fc8xgctM/edit)
- [Final paper and coordination document](https://docs.google.com/document/d/1joIemOwicCKzblRu5HxrWZ8IHJ0tg_8Nd-k2Cllz11g/edit)

## Evidence limits

The repository supports a reproducible classroom demonstration, not a production construction platform. It does not establish a 20% reduction in full RFI response time, independently validated model accuracy, contract authority, or a causal reduction in project cost. Final presentation, live-demo, and submission links should be checked again immediately before Canvas submission.
