# Phase 2 — Software Solution and Data Architecture Design Pack

Use this reference for a platform-agnostic custom software design that the client can review and approve before implementation. Terms such as Object, Normal Lookup, and Dependency Lookup may be retained when they are part of the client's business vocabulary, but map them to logical entities, relationships, and lifecycle semantics. Do not assume a low-code product, vendor-specific field catalog, or configuration workspace.

## 1. Design inputs and traceability

Start from approved discovery processes, priorities, glossary, success measures, and evidence. Assign stable IDs to requirements (`REQ-*`), entities (`ENT-*`), attributes (`ATR-*`), processes (`PRC-*`), roles (`ROL-*`), and integrations (`INT-*`). Map each design element to a requirement and source. Record version, date, author, reviewers, open decisions, assumptions, and change history. Keep verified facts, client decisions, design proposals, and unknowns distinct.

## 2. Data model

Model business entities, identity, lifecycle, and invariants before designing screens or automation. Identify authoritative data owners and systems of record. Avoid duplicate masters unless a bounded context or synchronization contract makes ownership explicit.

### Entity catalog

| ID | Entity / business name | Purpose | Lifecycle/status | Identity/key | Data owner/system of record | Sensitivity | Requirements |
|---|---|---|---|---|---|---|---|

### Attribute dictionary

| Attribute ID | Entity | Name | Business definition | Logical type | Required/nullability | Uniqueness | Validation/range | Unit/timezone/currency | Sensitivity/retention | Source/owner | Derived rule | Requirements |
|---|---|---|---|---|---|---|---|---|---|---|---|---|

Choose logical types by meaning and behavior, not by the limited options of a UI component. Consider identifier, short/long text, boolean, integer/decimal, money with currency, percentage, date, instant/timestamp with timezone, duration, enum/reference data, collection, URL, binary/document reference, and derived/calculated values. Specify precision, units, normalization, allowed values, null vs unknown vs empty, defaulting, validation, and mutability. Treat phone numbers and postal codes as identifiers/text, not arithmetic numbers. Never place secrets in ordinary business attributes.

For every field, also decide whether it is user-editable, system-assigned, derived, searchable, reportable, exportable, audited, encrypted/tokenized, or subject to retention/deletion. Mark options that require implementation or provider capability confirmation.

### Relationships and lookup semantics

| Relationship ID | From entity/attribute | To entity | Relationship meaning | Cardinality | Optional/required | Ownership/lifecycle | Delete/reparent behavior | Integrity rule |
|---|---|---|---|---|---|---|---|---|

Map **Normal Lookup** to a reference between independently meaningful entities, with explicit foreign-key/reference cardinality and referential-integrity behavior. Map **Dependency Lookup** to a composition/child relationship only when the child lifecycle is genuinely bound to a parent. Specify whether children may be moved, what parent deletion means, whether historical references must remain, and how orphaned data is prevented. Do not infer cascade deletion from a label.

For many-to-many, use a join entity when the association has attributes, approvals, timestamps, audit, or an independent lifecycle. Draw an ER diagram and show cardinalities and optionality. State database constraints and transactional invariants separately from user-interface behavior.

### Storage and architecture decisions

Record the context/module boundaries and who owns each write. Define read/write flows, API/event contracts, source-of-truth and synchronization rules, consistency expectations, idempotency, versioning, and failure recovery. Select storage based on access patterns, integrity/transaction needs, scale, availability, retention, portability, operational capability, and cost. Prefer managed services where they meet the requirements, while keeping data export and provider migration feasible. Do not assume self-managed servers or a particular cloud vendor.

Specify non-functional requirements with measurable targets or label them open: expected/peak volume and growth, latency, availability/recovery targets, concurrency, accessibility, localization, observability, backup/restore, data residency, and operational ownership. Mark estimates and load assumptions with their evidence source.

## 3. BPMN process design

Use BPMN with named pools/lanes, start and end events, user/service tasks, gateways, sequence connectors, and message/timer/error events where relevant. A Mermaid or text diagram may accompany the design for readability, but label it explanatory unless it is valid BPMN source accepted by the intended implementation tool.

### Process specification

| Process ID/name | Business outcome | Start mechanism | Start event/condition | Triggering actor/data/event/time | Participants/lanes | Permissions | Completion criteria | Requirements |
|---|---|---|---|---|---|---|---|---|

Classify the start as user initiated, invoked/on-demand, scheduled, or event/condition triggered. A BPMN **Sequence Flow** connects nodes and defines their order; it is not itself a start mechanism. If client terminology uses “Sequence” as a process category, document that local meaning separately from the BPMN connector.

### Node and branch inventory

| Process ID | Node ID/type | Lane/assignee | Input/output entity or variable | Action/business rule | Gateway condition (explicit expression) | Next node(s) | Error/timeout/retry/duplicate behavior |
|---|---|---|---|---|---|---|---|

For each process, specify trigger filters, idempotency/duplicate behavior, task ownership/reassignment, approval thresholds, timers/SLA/escalation, cancel/reopen behavior, end states, audit evidence, and operational owner. At every gateway, define mutually exclusive conditions or explain intentional inclusive/parallel paths; include a default/else route. For integrations, state timeout, retry bounds/backoff, idempotency key, authentication owner, failure queue/manual recovery, and whether repeat delivery can cause duplicate side effects. Tie every data write to an entity/attribute, authorized actor, and validation rule.

## 4. Permission and data-security design

Separate application/navigation access, entity-level actions, record-level access, field-level exposure, and process permissions. A visible or hidden button is not an authorization boundary. Use least privilege, explicit deny/exception behavior, and separate human roles from service identities. Define authorization enforcement at the service/API and persistence boundaries, including tenant or organizational scoping where applicable.

### Role-by-entity CRUD matrix

| Role ID/name | Entity | Create | Read | Update | Delete | Record scope/ownership | Sensitive attribute limits | Export/API | Justification/approver |
|---|---|---:|---:|---:|---:|---|---|---|---|

Use `Allow`, `Deny`, or `N/A` with definitions, not ambiguous checkmarks. Define record scope (for example own, team, department, assigned, or all within a tenant) and field restrictions, not only CRUD. Document who can manage roles, grant sharing, export data, access audit/history, and administer configuration. Specify process permissions (start, view, act on tasks, cancel) separately. Include integrations and service identities with minimal entity/actions, credential ownership/rotation, and allowed data flows.

### Threat and verification matrix

| Threat scenario | Data/entity affected | Attacker or mistake | Preventive control | Detection/audit | Recovery/owner | Test: allowed case | Test: denied case |
|---|---|---|---|---|---|---|---|

Consider cross-role/cross-department and cross-tenant disclosure, unauthorized update/delete, reference enumeration, sensitive data in exports/reports/notifications, over-broad service identities, stale access after role change, workflow approval bypass, accidental bulk action, and sensitive data in logs/files. Verify record filtering and action authorization independently. Define a positive and negative test for each material rule. Record evidence and unresolved implementation/security limitations; do not describe UI hiding as access control.

## 5. Cross-layer consistency checks

Before sending for approval, trace:

- Every business requirement to entities, attributes, process steps, permissions, and success measures.
- Every process input/output to a defined entity attribute or process variable, with source and sensitivity.
- Every relationship to target entity, cardinality, ownership, integrity, and lifecycle behavior.
- Every role action to a business responsibility and a record/attribute scope.
- Every sensitive attribute to an access rule, retention/export decision, and process/report use.
- Every gateway branch to a condition, reachable destination, and outcome; no dead ends or unhandled error routes.
- Every automated action to an authorized identity, audit expectation, duplicate/retry policy, and failure owner.
- Every architecture decision to a requirement, trade-off, operational owner, and migration/exit path.

Mark each check **Pass**, **Fail**, or **Needs client validation**, with evidence or a named decision. Resolve security-critical unknowns and dead-end flows before asking for sign-off.

## 6. Client approval gate

Deliver a versioned package containing the entity catalog, attribute dictionary, ER diagram and relationship rules, BPMN diagrams plus node/condition inventory, role-by-entity CRUD and separate record/attribute/process access rules, architecture and integration views, non-functional requirements, threat/test matrix, assumptions, dependencies, open decisions, implementation/migration sequence, and acceptance criteria. Obtain written approval from the named business owner and security/data owner (or follow the client's documented approval process). Capture approver, role, version, date, approved scope, and exceptions. Changes after approval require a versioned change record and impact review. Start implementation only after explicit approval; this design request does not authorize production changes.
