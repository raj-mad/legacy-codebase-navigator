# Validation on real codebases

Results of running the scanner on public projects, compared with what a reader of the source can verify. Re-run these after analyzer changes.

## spring-petclinic

Source: https://github.com/spring-projects/spring-petclinic, commit `3be767b`. 30 main-source Java files after skipping tests. Scan time about 0.2 seconds.

| Check | Expected from the source | Result |
|---|---|---|
| HTTP endpoints | 17 method-level mappings (grep finds 19 annotation lines, including a class-level mapping and one comment) | 17 found, with correct composed paths such as `/owners/{ownerId}/pets/new` |
| JPA entities and tables | 6: owners, pets, types, visits, specialties, vets | 6 found with the right table names |
| JPQL query in `PetTypeRepository` | Reads table `types` | Reported as `types` (reported as the entity name `PetType` before the entity resolution fix) |
| Messaging | None | None |
| Module boundaries | Owners and vets are separate business areas, as in the hand-split spring-petclinic-microservices project | `owner`, `vet` and `system` |

### Problems the first run exposed

Each became a fixture and a test (`test/fixtures/java-realworld`).

1. Test classes were scanned and landed inside modules. Test sources are now skipped by default.
2. Module names were wrong for deep package prefixes (`samples`). The shared prefix is now removed.
3. A JPQL entity name was reported as a table. It is now resolved to the entity's table.
4. `BaseEntity`, `NamedEntity` and `Person` merged owners and vets into one module. Shared base types no longer link groups.

### Still wrong or missing

- `Person` has only two subtypes, so `Owner -> Person` remains and is reported as a dependency from `owner` to `vet`.
- The HTML templates and their link to controllers are not read.

### SQL schema files (goal 3)

The three dialect copies of `schema.sql` (H2, MySQL, PostgreSQL) give 7 tables once merged, with every foreign key and index, and 0 routines because petclinic has none. Two problems showed up and were fixed with tests: an index on `(owner_id, LOWER(name))` was recorded as a plain index on `owner_id`, and the same index appeared once per dialect under three names. The `vet_specialties` join table was reported as never touched by code, because it exists only in a `@JoinTable` annotation. It is now recorded from the annotation.

`claims-processing-ws` has one Flyway migration with one table, and the scan finds it with its seven columns.

## test/fixtures/legacy-shop

A hand-written retail monolith with shared database tables, a table written from two areas, stored procedures with their SQL, JMS, direct service calls and a reporting job that reads everything. See `test/fixtures/legacy-shop/ARCHITECTURE.md` for the full report.

Running it exposed two more problems, fixed with tests:

1. A qualified type such as `org.example.model.BaseEntity` was recorded as four dependencies, one per package segment. It is now one reference.
2. An order service that depends equally on customer and inventory services was merged into one of them. Groups that each own a table now need a stronger link to merge, unless the link is between entities or tables.

Adding the SQL files showed two things the Java alone hid: `sp_credit_check` reads invoices, so customer and billing depend on each other, and five foreign keys cross module lines. It also showed that using the new links as clustering edges breaks the grouping, which is why they are reported only.

Remaining judgment calls in this example: the report job is proposed as its own service because it reads four other modules. It may be better replaced by a data warehouse or read models. The report says what it reads. It does not decide.

## Rust: realworld-axum-sqlx

A 12 file axum and sqlx API with four SQL migrations. The scan found 19 routes, each with its full `/api/...` path as written in the `.route(...)` calls. The list was checked against the source by eye, not diffed one by one. The first run showed three problems, fixed with tests:

1. Names defined by `WITH inserted AS (INSERT ...)` were reported as tables (`inserted_article`, `deleted_comment`, and so on).
2. Every table in a statement got one operation, so the table inside a WITH insert showed as read only.
3. A quoted table, `from "user"`, was missed.

After the fixes the tables match the migrations. The grouping puts articles, comments and follows apart from the shared `http` module, which is a fair split for a small app and shows the coupling to the shared API types. It was run once, on one project, and the Rust analyzer has not been tried on a large workspace with several crates. Tuple-style router builders and routes added in macros are not followed.

## Other codebases

Stored procedure parsing has only been run on hand-written fixtures for Oracle, DB2, PostgreSQL and MySQL, not on a real Oracle or DB2 code base. Not yet run: spring-petclinic-microservices, jpetstore-6 (MyBatis XML, a known gap) and a large Spring monolith to check speed and noise.
