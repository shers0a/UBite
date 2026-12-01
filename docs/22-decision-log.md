# Decision Log

Decisions taken during the requirements session of 21 September 2026, with the reasoning behind
each. Recorded so that nobody re-argues a settled point, and so that a decision can be reopened
knowingly rather than by accident.

Format: **D-nn · Decision · Why · Consequence**

---

## Product

**D-01 · The dish is the unit of the model, not the meal package.**
Everything else — dietary filters, per-dish ratings, favourites, statistics — becomes possible
only if dishes are first-class entities. *Consequence:* a fixed catalogue is required, and the
canteen's small repeating rotation makes it viable.

**D-02 · Menu and crowding are public; accounts are requested at the point of need.**
The pilot needs 300 unique users in under three weeks. Every screen before the value costs a
share of them. *Consequence:* most users never create an account, which is also the better
privacy posture.

**D-03 · Do not build features that require canteen staff effort.**
Pre-ordering, real-time "sold out" marking, weekly menus and daily photos were all rejected on
this ground. *Consequence:* the single remaining staff dependency — entering the daily menu —
becomes the project's largest adoption risk and is managed as such.

**D-04 · Three crowding levels *and* an estimated wait in minutes.**
The three levels are contractual; the minutes are what a student actually needs.
*Consequence:* the system must convert people into minutes, which motivates D-06.

**D-05 · Student wait reports are collected in minutes, not as a three-way "how full is it".**
Minutes are directly useful and directly comparable to a camera count. *Consequence:* reports
become a calibration signal rather than merely a second opinion.

---

## Crowding module

**D-06 · Reports calibrate the camera-to-minutes conversion.**
A camera counts people; students report minutes. Pairing them learns the throughput instead of
guessing it. *Consequence:* R8's accuracy analysis is produced continuously and for free.

**D-07 · Nominal 70/30 camera/report weighting, scaled by each source's confidence.**
A single expression yields 70/30 when both are healthy, 100% reports when the camera is down,
100% camera when nobody reports, and history when neither exists. *Consequence:* no branching
logic, and the launch does not depend on hardware.

**D-08 · 20-minute half-life decay on reports, weighted median.**
Decay that is "not too fast", per the team, and a median because a public reporting feature will
contain nonsense. *Consequence:* one absurd report cannot move the published number.

**D-09 · Pre-trained detection; no model training on the critical path.**
Counting people needs no bespoke model. *Consequence:* removes weeks of work and removes the
only reason to store images. Fine-tuning remains possible later if measured accuracy demands it.

**D-28 · Count heads with a model trained on the digital twin; supersedes D-09 in part (4 Oct 2026).**
On the twin's feeds an off-the-shelf detector missed about a third of a peak queue and half of the
diners. Marius asked to train if needed. The model is trained on synthetic renders only, so D-09's
privacy reason holds: no image of a real person is stored. *Consequence:* the vision service needs
the trained weights (`models/ubite-n.onnx`, not in git) and a site file per camera layout; accuracy is
proven on the manual counts, not on the twin.

**D-10 · The queue is measured, not the room.**
Field evidence says tables are almost never all occupied, while the queue is a recurring
complaint. *Consequence:* one well-placed camera beats two poorly-placed ones, and the form's
"one camera" wording is honoured.

---

## Loyalty

**D-11 · Purchases are proven by photographing the fiscal receipt.**
The only mechanism that proves an actual purchase while requiring nothing from the canteen —
and it yields the receipt total and line items for free, which two other confirmed features
need. *Consequence:* depends on OCR quality; manual entry is the documented fallback.

**D-12 · One point per calendar day; receipts are globally unique.**
Enforced by database constraints, not application code. *Consequence:* defeats receipt sharing
and repeat photography without any manual moderation.

---

## Platform

**D-13 · React PWA, TypeScript everywhere, Express API, Python vision service, PostgreSQL.**
Two of three developers know Express; Python is the only serious vision ecosystem; Postgres runs
identically on a laptop, a free tier and a UB server. *Consequence:* migration between hosts is
a connection-string change.

**D-14 · The vision service is a separate, isolated service.**
It is the only component depending on hardware that may never arrive and approval nobody has
requested. *Consequence:* if it slips or is cancelled, nothing else moves.

**D-15 · Launch on free hosting; migrate to UB infrastructure when it exists.**
Server, SSO and domain are all verbal promises with no dates. *Consequence:* institutional
delay can no longer threaten the launch date.

**D-16 · Email codes to `@s.unibuc.ro` rather than waiting for SSO.**
One day of work, no external dependency, verifies exactly what matters. *Consequence:* SSO can
be added later against the same accounts, because they are keyed on email.

**D-28 · Every UB address, not only `@s.unibuc.ro` (26 Sep 2026).**
The canteen serves employees as well as students, and staff mail lives on `g.unibuc.ro`,
`unibuc.ro` and the faculties' own subdomains (raised by Sergiu Nisioi after the first live
test). *Consequence:* `unibuc.ro` and any subdomain are accepted; the `student` role keeps its
name and means anyone from UB.

**D-29 · `ubite.acc.unibuc.ro` is the address (17 Nov 2026).**
ACC delegated the subdomain at Rareș Cristea's request. It replaces `ubite.hypha.ro`, lent by Sergiu
Nisioi. *Consequence:* the old addresses send pages on to it but keep serving the API, so apps
installed there keep working until students install the app again. Sign-in email still goes out
from `ubite.hypha.ro` until Brevo's DNS records exist in `acc.unibuc.ro`.

**D-30 · Signed images, pulled by the VM, deployed automatically outside lunch (17 Nov 2026).**
UB IT asked for an automated pipeline, so that the code in the repository is the code that runs.
CI signs the images it builds on `main` (cosign keyless). The VM pulls them, verifies the
signature and deploys after 17:30 on weekdays, or at once at other times. It rolls back when the
new version does not come up. *Consequence:* this supersedes "manual promotion to production"
(docs/12). The hold, the backup before each migration and the rollback do the job manual promotion
did. `/api/health` names the commit and the digest, so anyone can verify them (docs/24).

**D-31 · DCCAS can publish the menu (1 Dec 2026).**
The canteen does not enter the menu itself yet, and Andra Duțu, who publishes it from the canteen's
Excel, holds a DCCAS account, which could only read the dashboard. An account has one role, so
`dccas_admin` now also gets the canteen tools: menu, Excel import, catalogue, announcements and
reward codes. *Consequence:* the DCCAS dashboard is no longer read-only for the account, though
the report itself still is. The camera's live view stays with `tech_admin`.

**D-17 · Polling every 30 seconds, not persistent connections.**
Three levels do not change second to second, and polling survives weak Wi-Fi.

**D-18 · Analytics self-hosted and cookie-free, live from day one.**
R9, R11 and R12 cannot be reconstructed retroactively. *Consequence:* this is a launch blocker,
not a nice-to-have.

---

## Design

**D-19 · Custom design system, not a component library.**
The repository is public portfolio work; stock libraries make every app look the same.
*Consequence:* more work, and the crowding indicator is the component worth building first.

**D-20 · Dark mode from the start, through CSS variables.**
Retrofitting means rebuilding every component. *Consequence:* also makes a late UB palette
imposition a one-file change.

**D-21 · Home screen ordered by importance, with density increasing down the scroll.**
Crowding, then menu, then loyalty, then reporting, then prediction, then announcements.
*Consequence:* the two questions a student has are answered above the fold.

**D-22 · Own visual identity, not a UB sub-brand — but built on variables.**
Freedom now, compliance later if required.

---

## Process

**D-23 · Monorepo, GitHub Projects kanban, documentation in `docs/`.**
*Consequence:* both humans and AI assistants work from the same context.

**D-24 · Private repository until launch, then public under MIT.**
Protects credentials and camera details before DPO approval; good for portfolios afterwards.

**D-25 · Documentation in English; the summary for Andra in Romanian.**
Each document in the language of its readers.

**D-26 · The README is written by hand, not generated.**
An explicit team decision, recorded so it is not accidentally violated.

**D-27 · No de-scoping mindset. "Done" means everything confirmed.**
The team chose to aim high deliberately. *Consequence:* recorded as the primary schedule risk
rather than silently corrected — see R-04 in [16-risk-register.md](16-risk-register.md).

---

## Decisions deliberately deferred

| Question | Why deferred | Deadline |
|---|---|---|
| Who enters the menu if the canteen does not | Depends on the site visit | Before launch |
| Whether any calibration images are captured | Recommended: none | Before camera install |
| Licence of the counter's weights: Ultralytics AGPL-3.0 (publish the weights, repo otherwise MIT per D-24) or an Apache-2.0 model trained on the same twin data (RF-DETR, D-FINE; slower on CPU) | Needs the team | Before launch |
| Named owner for the vision module | Team conversation | This week |
| GitHub Organisation vs personal repository | Team chose to keep current arrangement; recorded as a risk | This week |
| Single or staged launch | Depends on build progress | This week |
