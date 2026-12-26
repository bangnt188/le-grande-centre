# Delivery Playbook, Product Feedback, and Pre-sales

Use this reference when contributing reusable implementation guidance, reporting product gaps, or supporting a sales opportunity. Keep materials versioned and evidence-based. Generic templates accelerate design; they do not replace client discovery, target-environment verification, security review, or approval.

## 1. Reusable delivery playbook

Each playbook asset should state its name, industry/use case, intended audience, owner, version/date, last reviewed date, applicability, prerequisites, source/evidence, known limitations, and review trigger. Separate verified capabilities of the selected software stack from recommended business design and optional patterns. Use synthetic examples and avoid customer identifiers or production secrets.

### Industry entity/data-model pattern template

| Object | Business purpose | Object kind | Record name/identifier | Owner/system of record | Lifecycle |
|---|---|---|---|---|---|

| Attribute | Business definition | Logical data type | Required/unique/collection | Validation/options | Sensitivity | Source/owner |
|---|---|---|---|---|---|---|

| Relationship | Source attribute | Reference/composition/join | Target | Cardinality | Ownership/delete/reparent rule |
|---|---|---|---|---|---|

For every pattern, include a dependency-order diagram, key invariants, example records using synthetic data, reporting needs, security implications, migration notes, and decisions that must be confirmed for a customer. Mark optional extensions separately from the minimum viable model. Check for existing canonical entities and authoritative customer systems before proposing duplicate masters. For many-to-many relationships, model a join entity when the relationship carries its own attributes or lifecycle.

Suggested pattern families to develop when supported by real engagements:

- Retail/commerce: Product, Price List, Customer, Order, Order Line, Payment, Fulfillment, Return.
- Distribution/warehouse: Product, Warehouse, Location, Stock Balance, Stock Movement, Purchase Order, Receipt, Transfer.
- Service/support: Customer, Contact, Case, Case Activity, SLA Policy, Assignment, Resolution.
- Professional services: Client, Engagement, Project, Work Item, Time Entry, Expense, Invoice.
- Marketing/sales: Lead, Account, Contact, Opportunity, Campaign, Activity, Quote.

These are candidate vocabularies, not ready-made schemas. Validate identity, lifecycle, accounting/inventory rules, localization, data ownership, existing systems of record, and integration boundaries before publishing a pattern as reusable.

### Common BPMN template library

Maintain diagrams with a companion specification. Every template should identify the business goal, start mechanism, pools/lanes, start/end conditions, user and system tasks, gateway conditions/default route, data read/write, permissions, SLA/timers, exception/retry paths, audit evidence, and compatibility with the target BPMN engine/toolchain.

Potential patterns:

| Pattern | Typical stages to validate | Branches/exceptions to capture |
|---|---|---|
| Lead qualification | Capture → deduplicate → qualify → assign → follow up → convert/close | Invalid/duplicate, qualification fail, no response, reassignment |
| Sales order fulfillment | Submit → validate customer/price/stock → approve if needed → reserve/pick/ship → invoice/close | Credit/discount approval, backorder, cancellation, partial shipment, return |
| Purchase-to-pay | Request → budget/vendor check → approval → order → receipt → invoice match → payment | Approval rejection, partial receipt, price/quantity mismatch, duplicate invoice |
| Inventory replenishment | Threshold/review → propose replenishment → approve → purchase/transfer → receive/reconcile | Supplier unavailable, stock discrepancy, over/under receipt |
| Customer support case | Intake → classify → assign → diagnose → resolve → confirm/close | Missing details, SLA breach, escalation, reopen, duplicate case |
| Employee request/approval | Submit → validate → manager approval → specialist action → notify/close | Incomplete request, delegate, rejection, withdrawal, deadline breach |

Keep the process start mechanism separate from BPMN connectors such as Sequence Flow. Check supported BPMN elements against the selected implementation engine/toolchain. Do not claim that a generic pattern is executable or importable unless it has been validated in the target stack/version.

### Implementation checklist template

#### Before implementation

- Confirm approved design version, scope, target environment, named approvers, and change window.
- Verify selected stack/version capabilities and existing data models, schemas, rules, integrations, and dependencies.
- Confirm data owner/source of truth, retention, migration approach, test dataset, and rollback/recovery plan.
- Confirm least-privilege admin access and approved handling of credentials/secrets.

#### Object and data setup

- Implement entities in dependency order; review existing systems of record before creating duplicate masters.
- Implement schema attributes, stable identifiers, type-specific validation, requiredness, uniqueness, options, defaults, and sensitivity.
- Implement relationships, cardinality, ownership, composition/join behavior, reparent/delete semantics, and related views.
- Implement derived values/aggregations only after validating inputs, nulls, rounding, aggregation, and refresh behavior.
- Build layouts and client-side validation as user experience; enforce authorization and validation at trusted service/data boundaries.

#### Process setup

- Confirm start mechanism/event, trigger conditions, participants, assignments, and start/view/cancel permissions.
- Implement tasks and gateways with explicit conditions, default routes, end states, and no dead ends.
- Implement timers/SLA, escalation, reassignment, cancellation/reopen, error handling, retry bounds, duplicate protection, and audit.
- Validate external integration credentials, least privilege, timeout, idempotency, data minimization, and failure recovery.

#### Security and verification

- Configure application navigation, entity CRUD, record scope, attribute exposure, process rights, exports, and service identities separately.
- Test with allowed and denied roles, records across organizational/tenant boundaries, sensitive fields, reports/exports, and workflow actions.
- Validate normal, boundary, invalid, duplicate, concurrent/retry, and exception scenarios with synthetic or approved masked data.
- Review deployed behavior, capture evidence, compare against signed design, document deviations, and obtain acceptance before production release.
- Record monitoring owner, support path, backup/recovery expectations, user training, and change/rollback procedure.

Adapt the checklist to platform capabilities and project risk; mark each item **Pass**, **Fail**, **N/A with reason**, or **Blocked**, with evidence and owner.

## 2. Product feedback report

First classify the observed issue: verified product gap/defect; customer-specific implementation/configuration; permissions/security policy; data quality/integration; user training/usability; or documentation ambiguity. Verify in an available test environment or reproduce from evidence before calling it a product defect. Do not expose customer-sensitive data in the report.

### Product feedback item

| Field | Content |
|---|---|
| Title / affected product area | Concise and searchable |
| Classification / confidence | Gap, defect, usability, docs, or needs investigation; evidence level |
| Persona and business context | Who is doing what, in which process |
| Expected outcome | Observable user/business result |
| Actual behavior | Reproducible current behavior and product/version/environment context |
| Steps and evidence | Minimal repro, sanitized screenshots/logs, timestamps, records/roles using synthetic IDs |
| Frequency and reach | Occurrences, affected users/roles/tenants, workaround |
| Impact | Time/cost/error/compliance/security/revenue or customer experience, with source and period |
| Severity/urgency | Rationale, deadline/event, risk if unresolved |
| Workaround and cost | Current safe workaround and its burden |
| Suggested outcome | Capability or user outcome; keep implementation open unless product asks for a design |
| Dependencies/questions | Version, permissions, configuration, limits, data conditions to confirm |
| Reporter / follow-up owner | Named internal owner and next review date |

Prioritize using impact, frequency/reach, risk/urgency, and workaround cost. Keep evidence confidence visible. Group duplicate reports; do not turn one client's requested implementation into a universal roadmap commitment. If asked to report feedback, prepare the report for review; do not submit it externally unless explicitly instructed.

## 3. Pre-sales demo support

Build the demo around one prospect goal and one end-to-end story. Use only approved sandbox/demo environments and synthetic data unless the user specifies an authorized alternative. Label the demo as illustrative; distinguish available product behavior, configured prototype behavior, and proposed/future capability.

### Demo brief

- Prospect goals, personas, audience, timebox, and decisions sought.
- One end-to-end scenario mapped to discovery evidence; opening state, main path, one meaningful exception, and outcome.
- Objects/data/process/permissions used, with source and demo-environment verification.
- Synthetic dataset and reset method; no unapproved production records or credentials.
- Capability claims mapped to proof in the environment; known limitations and roadmap items labeled distinctly.
- Demo owner, technical dependencies, fallback screenshots/video, and Q&A follow-up owner.

Rehearse the normal and exception paths. Avoid implying that a static mock, scripted data, or unconfigured feature is live, production-ready, or contractually committed.

## 4. Pre-sales effort estimate

Estimate scope as deliverables and work packages, not a single guessed total. Use internal historical actuals and delivery standards when available; record the source/version. If no calibration data exists, provide a preliminary range with lower confidence and state what discovery or prototype would narrow it.

### Work breakdown template

| Work package/deliverable | Activities | Role(s) | Low MD | Expected MD | High MD | Basis/confidence | Dependencies/assumptions |
|---|---|---|---:|---:|---:|---|---|

Consider discovery/solution design, data model/schema implementation, BPMN/process implementation, permissions/security, data cleanup/import/migration, integrations, reports/notifications, testing/UAT, training, deployment/cutover, project management, and hypercare when they apply. For each item, state what is included and excluded. Account for client review/approval and third-party lead time separately as elapsed duration, not person-days.

State the local definition of one manday/person-day; if unknown, mark it as an assumption for confirmation rather than silently treating it as eight hours. Define the estimate's unit, currency/rate assumptions if relevant, effort range, confidence, target dates/elapsed duration assumptions, and quote validity/approval boundary if the user supplied one.

Explain major uncertainty drivers, for example unknown data volume/quality, number of Objects/process variants, environment count, integration/API limits, permission complexity, localization, approval latency, migration reconciliation, or client resource availability. Tie contingency to named risks and show it separately or explain how it is included; avoid an unexplained blanket buffer. Do not promise an exact budget or schedule from an early-stage estimate.

## Output selection

Produce only the requested artifact: one reusable template/checklist, one Product feedback report, one demo brief, or one effort estimate. If several are requested, keep them linked by shared scope/version and avoid duplicating source facts.
