---
name: business-discovery
description: Assess businesses, design software data models, BPMN processes and permissions, prepare client approvals, improve delivery playbooks, report product gaps, and support pre-sales demos and effort estimates. Use for digital transformation discovery, custom software solution design, delivery enablement, product feedback, or pre-sales.
---

# Business Discovery and Software Solution Design

Run business and solution design across Phase 1 (discovery) and Phase 2 (detailed design). Follow **Understand → Design → Validate security → Propose for approval**. This is advisory and software architecture work; the approved design is the gate before implementation begins.

## Workflow

1. **Set context and scope.** Identify business goals, units/locations in scope, decision makers, interview groups, timeline, available materials, and expected deliverables. If information is missing, record questions and assumptions and continue with what can be done; ask the user only about gaps that block planning the discovery.
2. **Plan interviews.** Cover relevant roles in Sales, Logistics/Warehousing, Accounting, Marketing, and Customer Service; include management, operations, or IT when needed to understand approvals, data, integrations, and system operations. Prepare questions about real work, exceptions, and handoffs. Read the [interview guide](references/interview-guide.md) when preparing questions or synthesizing interview notes.
3. **Gather evidence.** Use process documents, demonstrations, reports, and anonymized transaction examples to verify what people say. Record who supplied each fact, when, which scope it applies to, and any disagreements. Label each claim **verified**, **reported by one source**, **hypothesis**, or **unknown**; do not treat an interview statement as independently verified fact. Do not request or retain passwords, tokens, personal data, or financial records that are not necessary.
4. **Map the current state and problems.** For each process, capture its trigger, roles, steps, systems/spreadsheets/channels, inputs and outputs, controls, exceptions, handoffs, and outcome. Build a system inventory with owner, purpose, key data, source of truth, integrations, access model, observed limits, dependencies, and evidence confidence. Quantify impact by volume/frequency when figures are available; cite the source and measurement period. Track data gaps for follow-up.
5. **Identify opportunities and set digitalization priorities.** Describe each problem in terms of business impact, affected groups, known/unknown causes, and required capability; do not jump from a symptom straight to buying software. Rank opportunities by value against business goals, urgency/risk, people or processes helped, data/process readiness, and complexity/dependencies. Score on a 1–5 scale and record the rationale for each score; adjust weights with the client when their goals call for it. List mandatory conditions, dependencies, and low-evidence items separately so they are not hidden by a total score.
6. **Design solution options.** Describe target capabilities and process flows, and compare architecture, integration, and data options at a level appropriate for decision-making. Favor scalability, replaceable providers, clear interfaces/APIs, and explicit data standards; do not assume the client must operate its own servers. Select managed/serverless or another operating model based on actual workload, data requirements, controls, cost, and operational capacity. Distinguish packaged products, configuration, custom development, and process changes.
7. **Validate security before proposing.** For each option, identify sensitive data, trust boundaries, users/privileges, access and sharing, storage/transit, integrations, audit, backup/recovery, vendors, and legal requirements raised by the client. Record threats/risks, needed controls, owners, and questions for specialist confirmation. Do not claim legal or certification compliance without evidence; turn unclear obligations into explicit validation conditions.
8. **Write the proposal and hand off decisions.** Use the [proposal outline](references/proposal-template.md). Present the recommendation, alternatives and trade-offs, scope/out-of-scope, phased roadmap, dependencies, risks, assumptions, investment/estimates when supported by evidence, acceptance measures, and decisions needed from the client. Tie every estimate to assumptions, an uncertainty range, and a validation method. Do not promise ROI, schedule, or exact budget without supporting data.

## Completion criteria

Phase 1 is complete when the client can review and respond to these deliverables:

- Discovery scope, stakeholders, and evidence sources, with unverified areas called out.
- Current process maps and system/limitation inventory, including cross-department handoffs.
- An evidence-backed list of problems and digitalization opportunities, with priorities, prerequisites, and decision points.
- Goals and success measures with baseline, measurement method, data source, owner, and review milestone; if no baseline exists, propose how to measure one before setting a target.
- A proposal with architecture options, a concise threat/risk assessment, trade-offs, migration path, roadmap, assumptions, and clear scope.

## Phase 2: Software solution and data architecture

When the user requests detailed solution design, read the [Phase 2 design pack](references/phase-2-design-pack.md) and produce a reviewable, platform-agnostic software design for client approval before implementation. Cover the conceptual/logical data model and field dictionary, entity relationships and cardinalities, BPMN process diagrams and branch conditions, role-by-entity CRUD and record/field security, architecture boundaries, integrations, non-functional requirements, and assumptions/dependencies. Treat Object and field labels supplied by the client as business vocabulary only; map them to implementation concepts without assuming a low-code product or vendor-specific configuration.

The detailed design is complete when every entity and field has a business definition, logical type, constraints, relationship/cardinality and data owner; each process has a start event, steps, gateways with explicit conditions, exception paths and completion criteria; each role's permissions and data scope are specified and testable; and architecture decisions, non-functional requirements, and unresolved questions are recorded. Obtain explicit client sign-off on the versioned design before implementation begins.

## Delivery playbook, Product feedback, and pre-sales

When asked to improve delivery or product contribution, read the [delivery and pre-sales playbook](references/delivery-product-presales-playbook.md). Use it to create or update reusable industry entity/data-model patterns, common BPMN templates, and implementation checklists; report software product gaps with evidence and business impact; and support pre-sales demos and man-day estimates. Treat industry patterns as starting points for discovery, never as approved customer models. Distinguish product limitations from customer-specific implementation, permissions, training, or undocumented behavior before labeling an issue a product gap.

For demos, use an approved demo/sandbox environment and clearly identified synthetic data unless the user explicitly supplies another authorized setup. Make clear whether the demo shows an existing product, a prototype, or a proposed custom build. For effort estimates, break work into deliverables and roles, state assumptions, dependencies, exclusions, confidence and a range; use historical delivery data when available. Keep person-days distinct from elapsed calendar duration. Do not present an estimate as a committed quote or communicate product feedback externally without the user's explicit instruction.

Complete only the requested contribution: a playbook template, a Product feedback report, a demo plan, or an effort estimate. For reusable assets, include an owner, version/date, applicability, known limitations, and a review/update trigger.

When evidence is insufficient, issue a draft marked **needs verification** with specific questions; do not invent facts to make it look complete. If asked only for interview questions, notes, an assessment matrix, or a proposal, produce that requested deliverable rather than expanding into the full package.
