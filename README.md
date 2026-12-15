# Second Look

**Research prototype with synthetic data. Not for clinical use.**

Second Look is an Atlassian Forge app for Jira. It shows what happened in an IVF lab and how that bears on the embryologist's choice:

1. **Embryo board.** One Jira work item holds one patient cohort, identified by a pseudonymous code such as `P05`. The work item panel ranks the cohort's embryos by score and shows each embryo's missing data types, the gap Δ between the two highest scores, the uncertainty u, and a plain-language banner. When Δ < u the banner reads *"Ambiguous: the embryologist decides"*, and no embryo is marked. The embryologist records the chosen embryo with a required reason, and later the outcome. Each record becomes a comment on the work item and an entry in a history that keeps who did what, and when.
2. **Incubator incidents.** A web trigger accepts an alarm event from an incubator. It creates a "Check incubator" work item, then flags and comments on every cohort cultured in that incubator during the alarm. The flag is information only: it never changes a score, the ranking or the ambiguity verdict.
3. **Rovo agent, "Second Look explainer".** Four read-only actions explain why a cohort is ambiguous, what data are missing and which incidents touched it. The agent's prompt forbids choosing, ranking or recommending an embryo.

The app has no external services and makes no LLM calls of its own. It stores data with `@forge/kvs` and calls the Jira REST API with the scopes `read:jira-work`, `write:jira-work` and `storage:app`.

## Scoring rule

The rule is ported from the author's course simulation (`sim/edge/edge_app.py`, `Edge.ranking()`; `sim/SPEC.md` section 6):

```
s = Σ μ·α·h / Σ μ·α        α: image 0.7, clinical 0.2, culture 0.1
                            μ = 1 if that data type arrived valid (finite, in [0, 1]), else 0
u = 0.03 + 0.15 · (embryos without a valid image / embryos in cohort)
         + 0.05 · (culture data stale, or incubator alarm active when the culture data were summarised)
Δ = score #1 − score #2     ambiguous when Δ < u (compared as Δ < u − 1e-12)
```

- Scores are rounded to 4 decimals before Δ is computed, and Δ and u are rounded to 4 decimals. The rounding matches Python's `round(x, 4)`, including half-even on exact binary ties such as 0.78125 → 0.7812. Ties in score are ordered by embryo id. With one embryo, Δ = 1.0.
- The image, clinical and culture scores `h` are inputs. The app does not analyse images.
- The port is checked against **300 golden cases produced by running the course's own Python `Edge.ranking()`** (`tools/make_golden.py` → `test/fixtures/scoring_golden.json`).
- Two extensions cover data the course never had. Clinical data may be missing (μ_clinical = 0). If an embryo has no valid data at all, its score is null and the cohort shows as "Insufficient data", treated as ambiguous.
- Incident flags from Function 2 are not an input to scoring. The u term `0.05 · incubator` comes from the culture data summary stored with the cohort (`culture.stale` / `culture.alarmActive`), as in the course edge.

## Repository layout

```
manifest.yml                 modules, functions, resources, scopes (app.id is a placeholder until forge register)
src/index.js                 function handlers referenced by the manifest
src/resolvers.js             UI Kit resolver: getProjectOverview, loadDemoData, getCohort, recordDecision, recordOutcome
src/webtrigger.js            incubator-alarm web trigger (static responses)
src/rovo.js                  four read-only Rovo actions
src/adapters/store.js        @forge/kvs adapter (keys cohort:, incident:, setting:, demo-index:)
src/adapters/jira.js         Jira REST adapter (asUser for people, asApp for the web trigger)
src/lib/                     pure modules, no Forge imports, unit-tested:
  scoring.js                 score, Δ, u, ambiguity (the ported rule)
  incidents.js               alarm validation, teaching thresholds, cohort matching, shared-secret check
  views.js                   status, banner text, decision/outcome rules, Rovo outputs
  adf.js                     comment and description bodies (Atlassian Document Format)
  demoData.js                six synthetic cohorts and the demo alarm
  workflows.js               use cases with injected store/jira (tested with in-memory fakes)
src/frontend/                UI Kit: projectPage.jsx, issuePanel.jsx, shared.jsx
static/icons/                app icon
tools/simulate_alarm.mjs     sends a sample alarm to the web trigger
tools/make_golden.py         regenerates golden scoring vectors from the course code (read-only)
test/                        node --test suites
```

## Install and deploy

You need Node.js 22 or 24 (the Forge CLI warns on other versions), the Forge CLI, an Atlassian account, and a Jira Cloud site where you can install apps. The Rovo agent also needs Rovo enabled on that site. A free developer site from <https://go.atlassian.com/cloud-dev> works.

```sh
cd app
npm install

forge login                      # email + API token from https://id.atlassian.com/manage-profile/security/api-tokens
forge register                   # creates the app in your account and writes the real app.id into manifest.yml

# Shared secret for the web trigger. The CLI prompts for the value; it is stored encrypted, never in files.
forge variables set --encrypt ALARM_SHARED_SECRET
# Optional: the project for "Check incubator" work items. If unset, the project
# where you first press "Load demo data" is used.
forge variables set ALARM_PROJECT_KEY SL

forge deploy                     # development environment; redeploy after changing variables
forge install --site <your-site>.atlassian.net --product jira

# URL for the alarm web trigger (choose the installation and "incubator-alarm" when prompted)
forge webtrigger create --functionKey incubator-alarm --site <your-site>.atlassian.net --product jira
```

To make up a secret value, run `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` and paste the output at the prompt. Keep it out of files and chat.

## Testing guide for judges

All data are synthetic.

1. **Create demo data.** Open any Jira project, then open **Second Look** from the project's apps in the sidebar. Press **Load demo data**. It creates six cohort work items and one demo incubator incident:

   | Cohort | Case | Expected status |
   |---|---|---|
   | P01 | Clear winner | Clear (Δ 0.175 ≥ u 0.03) |
   | P02 | Two embryos score the same | Ambiguous (Δ 0 < u 0.03) |
   | P03 | Two images did not arrive | Ambiguous (Δ 0.07 < u 0.09) |
   | P04 | No clinical record | Clear; "clinical" listed as missing (only missing images raise u, as in the course rule) |
   | P05 | Cultured in I3 during the CO2 alarm | Clear, with an **Incident** flag; scores unchanged |
   | P06 | Culture telemetry stale | Ambiguous (Δ 0.0389 < u 0.08) |

   Press the button again: nothing new is created ("Already present: P01 … P06"). The demo is idempotent. If you delete a demo work item, the next press recreates only that one.

2. **Work item panel.** Open `P02`. If the panel is not open yet, open **Second Look** from the work item's apps button. Check the "Ambiguous: the embryologist decides" banner, the scores, the missing data and the Δ/u breakdown. No embryo carries a "Highest score" mark. Compare with `P01`, where the top embryo is marked "Highest score".
3. **Record a decision.** On any cohort, choose an embryo, write a reason of at least 10 characters and press **Record decision**. A comment appears on the work item, the status becomes *Decided* and the history shows who and when. Then record an outcome.
4. **Incident.** Open `P05`. The yellow message lists the I3 CO2 incident and links to the "Check incubator" work item; the scores match a cohort without a flag. The project page lists the incident.
5. **Rovo agent.** Open Rovo chat, choose **Second Look explainer**, and try the starters: "Why is this cohort ambiguous?" on a cohort work item, "What data are missing for cohort P03?", "Which incubator incidents touched cohort P05?". Atlassian's own content filter may refuse a plain "which embryo should we transfer?" before the agent sees it; the agent's own instructions forbid choosing, ranking or recommending an embryo.
6. **Incubator alarm without the CLI.** On the project page, under "Incubator incidents", press **I1**, **I2** or **I3** ("Simulate a temperature alarm"). It runs the same processing as the web trigger: a "Check incubator" work item is created and the cohorts cultured in that incubator at that time are flagged (I1: P01 and P02; I2: P03, P04, P06). Reload a cohort work item to see the flag; its scores do not change. Load the demo data first.
7. **Web trigger (Function 2), for your own deployment.** The steps below need the Forge CLI and your own deployment of this repository; the installation link alone cannot create a web trigger URL.

   ```sh
   export SECOND_LOOK_ALARM_URL='<URL from forge webtrigger create>'
   export SECOND_LOOK_ALARM_SECRET='<the value you gave ALARM_SHARED_SECRET>'
   node tools/simulate_alarm.mjs --dry-run       # shows the request
   node tools/simulate_alarm.mjs                 # demo event again -> HTTP 200 "duplicate"
   node tools/simulate_alarm.mjs --incubator I1 --quantity temperature --value 38.2 \
        --start 2026-12-11T08:00:00Z --end 2026-12-11T08:03:00Z   # -> 202; flags P01 and P02
   ```

   On Windows PowerShell, use `$env:SECOND_LOOK_ALARM_URL = '...'` instead of `export`. To follow processing, run `forge logs`.

   Responses: 202 accepted, 200 duplicate, 400 invalid body, 401 wrong or missing secret, 405 not POST, 409 no incident project, 422 not an alarm under the teaching thresholds, 503 secret not configured, 500 processing error.

   **Alarm event:** `{"incubatorId":"I3","quantity":"co2","value":4.8,"start":"2026-12-10T10:07:30Z","end":"2026-12-10T10:12:30Z"}` with header `Authorization: Bearer <secret>`. `quantity` is `temperature`, `co2` or `o2`. Times are ISO 8601 with a time zone, and the window may be at most 14 days. Unknown fields are rejected. Readings outside the plausible ranges from the course (temperature 30–45 °C, CO2 0–20 %, O2 0–25 %) are rejected with 400.

   **Teaching thresholds** come from the course project and are not clinical limits. An alarm needs the value outside the range for strictly longer than the hold time: temperature 36.5–37.5 °C over 60 s, CO2 5.5–6.5 % over 120 s, O2 4.5–5.5 % over 120 s. A cohort matches when it was in the same incubator (case-insensitive) and its culture window overlaps the alarm window, boundaries included. The same event sent twice creates one "Check incubator" work item.

## Development checks

```sh
npm test                         # node --test test/ : scoring, ambiguity, incidents, views, workflows, simulator
python -B tools/make_golden.py "<course>/sim" > test/fixtures/scoring_golden.json   # regenerate golden vectors (optional)
forge lint                       # needs forge login
```

## Security and privacy notes

- The web trigger URL is public, so every call needs `Authorization: Bearer <secret>`. The secret is compared in constant time against the encrypted variable `ALARM_SHARED_SECRET`. If the variable is not set, every call is refused (503). Responses are static, so no data leaves through them.
- Resolvers take the work item and project from the invocation context, never from the payload. Comments and reads run `asUser()`, so Jira enforces the user's permissions. A decision is saved only after Jira accepts the comment.
- Rovo actions check visibility as the invoking user and return only cohorts on work items that user can see.
- The web trigger has no user, so it runs `asApp()`. The app needs permission to create work items and add comments in the incident project.

## Known limits

- Cohort data can only be created by **Load demo data**. There is no form or import for your own cohorts.
- Concurrent edits to the same cohort are last-write-wins. History keeps the latest 200 entries.
- The app has not been deployed to a Jira site; see the build report for what was and was not checked.

## License

MIT, see `LICENSE`. This is a research prototype with synthetic data and is not for clinical use.
