# Copilot assignment — finish Sri Lanka R5

## Start here

Work in `WasanthaK/khrental` from current `main`. The [45-row checklist](R5-LK-CLOSURE.md) owns scope, pass conditions and status. This handoff supplies the execution order. Read the [engineering rules](../PROJECT_RULES.md) and [fixture boundaries](R5-SELF-HANDOFF-20261115.md#execution-and-safety-boundaries). Keep accepted evidence and existing deferrals. Use existing credentials only through their authorized environment.

**7 December release status.** Live monthly card checkout is open to eligible Sri Lanka owners. Row 45 awaits the first consenting customer payment and reconciliation. [Production verification](R5-LK-CLOSURE.md).

**1 December execution checkpoint.** Rows 01–43 passed. The owner recorded HOLD in row 44, accepted rollback ownership and authorized live-payment preparation. Row 45 remains blocked. Live charging is off.

**Continue only the next ready checklist row.** The consolidated commercial packet has already been sent once; do not repeat it or infer a decision from an acknowledgment. Apply only specific signed answers, keep independent engineering work moving, and present the single final release decision only after rows 01–43 are passed and indexed.

## Bootstrap and continuity

1. Fetch main, create an isolated branch or worktree from it and inspect open PRs linked to the same row. Resume matching work. In a GitHub-assigned Copilot branch, use that branch and sync it to current main. Use Node 22 and `npm ci`. For source changes run focused tests followed by `npm run lint`, `npm run test:authorization` and `npm run build`, as in [repository CI](../.github/workflows/deploy-container-apps.yml).
2. Read the linked artifact for the exact assertion before writing a test. If it already proves the row at its required layer, update the row with the link and take the next ready row. One run can close several rows. A successful harness PR only proves the checks it actually ran.
3. At kickoff, check access to Actions, an existing authorized release operator for protected workflows, the platform-admin sandbox role, two fixture organizations, the deployed browser and a controlled recipient mailbox. Use repository CI/OIDC and existing scoped identities. Keep role grants, environment protection and the production concurrency group intact. If an operator is needed, put the **reviewed commit, workflow, exact inputs and expected evidence** together in the PR. An authorized release operator can handle dispatch and merge. Only route this to the owner when no delegate has the required access.
4. For a deployed change, wait for reviewed code, the required checks and the correct serving build. For a harness-only change, run the merged harness against the verified serving build. Check the Actions run list before dispatch and retain the returned run ID. Dispatch once, monitor to conclusion, inspect the summary and cleanup. If dispatch is unavailable, queue those inputs for the operator and continue another ready row. Never create a fresh fixture merely because a run is slow to appear. Investigate a failed run and its cleanup before attempting a new run.
5. For each completed row edit its state in the checklist and append the immutable evidence link in the same row. Include tested SHA, environment, the observed business result and relevant isolation/cleanup. Record a redacted decision reference for a human-signed row. On handoff, leave the completed IDs, open count, pending run/PR, next ready row and any external dependency together. A later Copilot session can resume from that record.

GitHub cloud-agent PRs can require a writer to release Actions workflows and a maintainer to merge. The dispatch in the paid-inventory workflow runs only on main and uses the Production environment. Use an already-authorized operator or available approved integration for those steps. Ordinary engineering permissions may differ in an IDE session. [GitHub workflow approvals](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/use-cloud-agent-on-github) · [GitHub cloud-agent limits](https://docs.github.com/en/enterprise-cloud@latest/copilot/concepts/security-governance-and-network-settings/risks-and-mitigations)

## Work queue

The primary ID column assigns every row exactly once. Follow the checklist dependencies for closure. While a workflow runs or a decision is outstanding, take an independent ready row. Serialize deployed mutations using the existing workflow controls.

| Batch | Primary IDs | Execution instructions |
|---|---|---|
| A. Paid recovery and isolation | 01–07 | Start with the [paid inventory harness](../scripts/verify-deployed-paid-inventory.mjs), [quantity recovery](../src/api/managementBilling/recoveryQuantity.js), [publication routes](../src/api/managementBilling/router.js), [recovery SQL checks](../scripts/test-management-recovery-sql.mjs) and [worker](../src/api/managementBilling/recoveryWorker.js). For 02 exercise authorized platform-admin sandbox publication manually or through its authorized admin surface. For 03–07 use the existing SQL and signed-event fixtures, verify the relevant denial, scoped record counts, replay and audit against each exact checklist row. Preserve the existing worker scope. |
| B. Cessation and inventory screens | 08–13 | After 01, reuse the paid cessation harness for the approved/unsettled settlement and actual inventory change. Rows 10–13 can start independently. Use the [management billing browser suite](../scripts/verify-management-billing-browser.mjs) as the entry point for stock preparation, import, restoration and split. Capture the deployed screen and persisted outcome. Share row 10 evidence with 26 and 28. |
| C. Write enforcement | 14–18 | Reconcile existing coverage with the [deployed enforcement workflow](../.github/workflows/verify-deployed-http-enforcement.yml) and [management billing SQL suite](../scripts/test-management-billing-sql.mjs). For 14 use fixtures with confirmed dates. For 15–17 capture permitted and denied writes and database state for the named routes. After 01–17 close, use the existing release controls for 18, one fixture scope, rollback and independent health verification. |
| D. Rental QA | 19–28 | Use the [public browser checks](../scripts/verify-live-public-browser.mjs), [reservation harness](../scripts/verify-deployed-reservation-http.mjs) and [layout suite](../scripts/test-r5-layout-browser.mjs). Capture each of the five stock states separately. Use retained short-expiry evidence plus the matching rendered renter outcome for 24. For 25 use an authorized QA inbox and correlate the actual receipt to the send. An in-app notification is insufficient. For 26–28 capture the desktop, mobile and keyboard result with the specified dependencies. |
| E. Country billing before decisions | 30, 32, 33 | Work from the [pricing screen](../src/pages/ManagementPricing.jsx), [pricing contract](../src/api/managementBilling/contract.js), [issuer administration](../src/api/managementBilling/issuerAdministration.js) and existing migrations. Implement 30 using a labeled synthetic base fee. Exercise effective-dated issuer and collector/account assignments in sandbox. Verify historical invoice readback, platform-admin authority and continued support for existing billing records. Keep the actual LK base fee unset until approved. |
| F. One commercial review | 29, 34, 36, 38, 40–42 | Prepare the packet below while A–E run. First reuse existing signed records and provider references. Have the relevant role supply any missing evidence. Give the owner one consolidated packet of the remaining decisions, candidate wording and missing references. Record each valid response as it arrives. |
| G. Complete against approved inputs | 31, 35, 37, 39, 43 | Publish the actual dated LK sandbox price after 29/30. Apply the approved tax treatment after 34. Verify reactivation after 36. Match the sandbox purchase and disclosures after 31/32/33/35/38. After 42, use the [existing privacy request runbook](QUIXO-STRIPE-B02-B03-READINESS.md#cm025-prepared-request-handling-runbook-operational-proof-pending) with a controlled identity and the approved retention exceptions. Copilot can prepare the code, tests, invoice reconciliation and request fixture before review. |
| H. One release review and execution | 44, 45 | After 01–43 close, give the release owner one evidence summary and the activation instruction below. A signed go plus explicit authorization to execute the exact scope in the same reply suffices for both decisions. A release operator performs row 45 and records readback. A hold leaves the release open. |

### First engineering change

In the existing paid sandbox harness, use a fresh two-dwelling fixture and call the normal cessation service. Wrap its fixture Stripe client so the successful response from the **set_schedule_phases** write for the 2→1 schedule is discarded once after Stripe has applied it. Record the original command/key, remote schedule and initial stock. Before retry, verify SQL still shows the pending command and both managed dwellings. Retry under the original command after the supported recovery interval. Assert a single intended schedule change, one effective cessation, one recovery audit and stable exact retry. Use the existing protected-account comparison and teardown.

Add a named `cessation-response-loss` case only if the current harness still lacks equivalent coverage. Wire it into the workflow choice, shell and script allowlists, dispatch path and summary assertions. Add a check for each claimed result. Start with `node --check scripts/verify-deployed-paid-inventory.mjs`. When the reviewed scenario is available on main, the authorized operator can use the following from Bash. The operation ID belongs to this attempt. Keep it with the run record.

```bash
set -euo pipefail
repo=WasanthaK/khrental
workflow=verify-deployed-paid-inventory.yml
gh run list --repo "$repo" --workflow "$workflow" --branch main --event workflow_dispatch --limit 5
build_sha=$(curl -fsS https://app.quixo.homes/build-info.json | jq -er '.buildSha')
operation_id=$(node -p "require('node:crypto').randomUUID()")
echo "Row 01 fixture $operation_id, serving build $build_sha"
gh workflow run "$workflow" --repo "$repo" --ref main \
  -f expected_build="$build_sha" -f operation_id="$operation_id" \
  -f scenario=cessation-response-loss -f confirmation=VERIFY-PAID-INVENTORY
```

Record the run URL from dispatch or identify it in the manual run list by commit, time and the fixture in its evidence. Watch that run through cleanup. Keep this ID for diagnosis and use a fresh ID for any genuinely new fixture attempt. If the current workflow already has an equivalent case, use its published scenario name.

## Commercial decision packet — send once

Copilot prepares the actual wording, options and facts from the [country decision record](R5-LK-COMMERCIAL-READINESS-20261116.md). Reuse the approved 2% above LKR 25,000, vacant base-only rule, per-dwelling half-up rounding and initial Quixo Inc. (USA) issuer. Pre-fill from reliable records. Clearly mark proposals. Approvals made by finance, the merchant account holder or the privacy owner can satisfy their own rows. Route only unresolved choices to Wasantha. Where a decision blocks engineering, start the unaffected work immediately and apply that decision when received.

| Row | Ready-to-return answer | What Copilot prepares |
|---|---|---|
| 29 | Monthly base fee **Rs ___ per managed dwelling**. Pricing effective date **___** or named country admin to set it at publication. | Show one vacant and one Rs 100,000 rent example using the selected fee. |
| 34 | LK platform fee tax instructions approved by **role/reference ___**, effective **___**. For VAT and withholding record applicability, basis, rate or amount where applicable, and invoice/settlement treatment. | A short rule sheet for the adviser to correct or approve. Every figure must trace to the signed treatment. |
| 36 | Approve the proposed before/after-expiry terms, or supply replacement wording **___**. | Show the existing proposal for reusing paid capacity, accrued overdue balances, treatment of an inactive gap, and payment before resuming paid access. |
| 38 | Approved on 29 November. See [monthly billing terms](R5-LK-COMMERCIAL-PACKET.md#38-approved-monthly-billing-terms). | Use the approved wording to compare the checkout disclosure to the sandbox purchase in row 39. |
| 40 | Owner confirmed. | See [merchant and payout capability](R5-LK-COMMERCIAL-PACKET.md#40-merchant-and-payout-capability). |
| 41 | Closed by the privacy owner on 1 December 2026. | [Row 41 decision](R5-LK-COMMERCIAL-PACKET.md#41-privacy-facts-and-proposed-notice-edits). |
| 42 | The privacy owner approved the restricted schedule and row 43 exceptions on 1 December 2026. | [Row 42 decision](R5-LK-COMMERCIAL-PACKET.md#42-retention-schedule-and-controlled-request). |

For prelaunch KH Rentals testing, QA has standing approval to select any existing owner-controlled numbered email alias (`+nnn`) with the role the scenario requires. QA can reuse these accounts across runs. The actual addresses and sign-in details belong in the private QA channel.

**Access exceptions, only if actually missing.** In the same packet include the exact sandbox workflow/environment requiring its authorized operator (row 01), the authorized sandbox platform admin (02/31/32/33), a controlled mailbox holder for one redacted receipt (25), or an existing test account and permitted sign-in method (26). Prefer a delegate or a pre-existing authorized QA account. Ask for a reference or a named holder, never a password, token or MFA code in the tracker. An owner can nominate a delegate for the receipt and routine run approvals. A later external provider refusal or mandatory access approval may require follow-up. Track it once rather than repeatedly requesting the same action.

## Final release reply — after rows 01–43

The [closure checklist](R5-LK-CLOSURE.md) indexes the completed prerequisites for the release owner. The [verified deployment](https://github.com/WasanthaK/khrental/actions/runs/46685438317) served build `145f041e5e0eb4718e80297cbec98b81c28c20f3` on revision `0000563`.

**Owner decision recorded on 1 December.** HOLD for Sri Lanka paid activation. The release owner retains rollback authority. A later go must identify the live scope, effective time and operator. The next authorized work is preparation.

### Prepare the LK live payment settings

Use the operator command in a secure shell. Its provider operations are GET requests to Stripe. It has no deployment or payment command.

| Command | Inputs and result |
| --- | --- |
| `npm run billing:lk-live:prepare -- --price-draft` | Set `QUIXO_LK_LIVE_PRODUCT_ID` to the designated live management product. Prints a local price draft for LK v2, LKR 1,500 per dwelling per month. The service calculates the separate 2% excess at renewal under the approved rent rule. |
| `npm run billing:lk-live:prepare -- --inspect` | Set `QUIXO_LK_LIVE_ACCOUNT_ID`, `QUIXO_LK_LIVE_PRODUCT_ID`, `QUIXO_LK_LIVE_PRICE_ID` and supply `STRIPE_LIVE_READ_ONLY_KEY` through a protected environment. Use a restricted live key with read access to the merchant, product and price. The command reports matches, charge/payout capability flags and the first missing or mismatched binding. It exits unsuccessfully on incomplete evidence. |
| `npm run billing:lk-live:prepare -- --verify-delivery` | For a separately available fresh live delivery, supply the same expected account and restricted key with Events read access, plus the live endpoint secret in `STRIPE_LIVE_WEBHOOK_SECRET` and its Stripe-Signature header in `STRIPE_DELIVERY_SIGNATURE`. Pipe the exact raw body on stdin. This verifies the signature, time window, account and event against the provider without applying or acknowledging it. The serving application continues to accept sandbox events only. |
| `npm run billing:lk-live:prepare -- --verify-first-invoice` | After a separately authorized first purchase, use the catalog inputs and read access for Checkout Sessions and Invoices. Set `QUIXO_LK_LIVE_CHECKOUT_ID`, `QUIXO_LK_LIVE_INVOICE_ID`, `QUIXO_LK_ORDER_WORKSPACE`, `QUIXO_LK_ORDER_OPERATION` and `QUIXO_LK_ORDER_QUANTITY` from the approved order. The command compares the completed checkout and first paid invoice for that workspace, customer and subscription against the approved price and dwelling count. It returns a redacted result. Ledger posting, entitlement checks and bank payout reconciliation remain separate. |

A successful inspection verifies the specified live catalog only. Before activation the serving checkout and webhook must use isolated live billing records, reconcile invoices and entitlements with the designated merchant, and support stopping new paid enrolments while settling in-flight events. The Platform Administrator’s existing complimentary-access control applies to enrolled sandbox workspaces. A grant can expire on a date or continue until revoked. Existing subscription invoices and outstanding dues continue under their normal rules.

Copilot supplies the 43 evidence links or an indexed checklist, tested SHA/serving revision, approved LK issuer, price version/currency, collector and redacted account reference, deployment scope, effective time, verification steps and named rollback owner. Only then present one reply for the release owner:

> **GO / HOLD** for the attached Sri Lanka release scope. If GO, **authorize row 45 activation: yes / no**. Approved scope and time: ___. Release operator: ___. Rollback owner: ___. Decision reference: ___.

A go with activation authorized lets the operator execute once and verify the actual result. A go without activation authority leaves 45 pending. A material change to account, price, entity or scope requires fresh authorization for the changed release.

## Assignment text

> Execute docs/R5-COPILOT-HANDOFF.md against current main. Begin row 01 and assemble the commercial decision packet in parallel. Continue through ready rows without routine questions. Use docs/R5-LK-CLOSURE.md for the exact finish conditions and status. Consolidate missing human inputs, retain evidence and cleanup, and leave live activation for the scoped final go.

### Earlier single-workspace checkout preparation

The management subscription page selects live billing only for the server-designated workspace. Apply migration `20261201_01_lk_live_checkout` before configuring that workspace. It creates separate order, invoice and event records and leaves admission closed. Existing sandbox subscriptions retain their original billing records and webhook.

Supply the previously verified account, product and price through `QUIXO_LK_LIVE_ACCOUNT_ID`, `QUIXO_LK_LIVE_PRODUCT_ID` and `QUIXO_LK_LIVE_PRICE_ID`. The runtime reads `STRIPE_LIVE_BILLING_KEY` and `STRIPE_LIVE_WEBHOOK_SECRET` from the server secret store. Its restricted Stripe key needs merchant, catalog, discounts, events, invoices, invoice payments, PaymentIntents, charges read, Subscriptions write for an owner’s confirmed end-of-period cancellation, Checkout Sessions write and Invoice Items write for the approved renewal adjustment. Configure `QUIXO_LK_LIVE_TENANT_ID` only for the approved workspace. A private promotion can be selected with `QUIXO_LK_LIVE_PROMOTION_ID`. It must be limited to this product, one redemption and the first invoice.

The separate raw-body receiver is `POST /api/management-billing/live/webhook`. Configure its dedicated signing secret and `MANAGEMENT_LK_LIVE_RECEIVER_ENABLED=true` before admitting checkouts. Subscribe the merchant endpoint to checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.expired, invoice.created, invoice.paid, invoice.payment_failed, customer.subscription.deleted, charge.refunded and charge.dispute.created. Keep delivery enabled during an admission rollback. Invoice posting uses the merchant event, order, Checkout line, subscription, invoice payment and collected amount. Review refunds and disputes before restoring access.

Opening admission requires an approved workspace and release decision. The matching `management_live_release.checkout_open` row is absent or zero on HOLD. A Platform Administrator can stop admission with `POST /api/management-billing/admin/live/{workspace}/hold` and an empty JSON object. The stop commits before session expiry and a retry completes provider verification. Completed sessions continue to reconcile. An uncertain session creation is reported for provider reconciliation. Keep the live workspace binding and the receiver in place while settling open events. Record expiry, replay and in-flight payment evidence before considering a GO.

Use the protected **R5 genuine sandbox LKR renewal with disposable SQL** workflow and select **live-checkout-rehearsal** to exercise the new service with a test card and the account’s accepted LKR minimum. It uses a single-use, first-invoice test discount and separate temporary SQL records. A real customer payment can only be observed after an authorized launch.


### Sri Lanka monthly paid rollout

Production opened monthly card checkout on 7 December. The tax record, price and issuer passed the database checks. The nine-event live Stripe destination and webhook signature checks passed. KH Rentals showed **Start enrollment**, 9 managed dwellings and 0 billed. On the first owner-confirmed payment, match the Stripe event and paid invoice to the app’s payment record, access and settlement. [Tax record](https://github.com/WasanthaK/khrental/actions/runs/47853276801) · [Production release](https://github.com/WasanthaK/khrental/actions/runs/47853730203).

The 6 December approval covers active workspaces with a saved Sri Lanka monthly-card preference and at least one managed dwelling, all in Sri Lanka. The owner reviews the first payment and confirms the subscription at Stripe. The monthly base is LKR 1,500 per dwelling. Renewals add 2% of each dwelling’s agreed monthly rent above LKR 25,000. Prior sandbox accounts and customer complimentary records stay on their existing billing paths. Global Admin can grant complimentary access before a workspace starts checkout. An expired grant requires a separate access decision.

1. Deploy the accepted source build. In the GitHub Production environment set `STRIPE_LIVE_BILLING_KEY` and `STRIPE_LIVE_WEBHOOK_SECRET` from the Quixo Homes live account. Use the signing secret for destination `we_1UjexOLiLhw7y1tfVMsdP678`. Use a restricted live key. Allow read access to the merchant account, products, prices, customers, events, invoices, invoice payments, PaymentIntents, charges and webhook endpoints. Allow writes to Checkout Sessions, Subscriptions and Invoice Items. The separate named promotion path also reads promotion codes and coupons. Market-wide checkout does not use a promotion. Create the key in Stripe Dashboard under Developers → API keys. In Workbench → Webhooks, select the destination above and reveal its signing secret only when copying it into GitHub Production secrets. Market checkout accepts cards and uses the approved price without a pilot promotion.
2. Run **Sri Lanka monthly Stripe checkout → prepare**. This confirms the Stripe merchant, price and destination, binds Azure secret references and checks the public receiver with valid and invalid signatures. The probe creates no invoice or customer. Only the receiver is turned on.
   The [6 December production inspection](https://github.com/WasanthaK/khrental/actions/runs/47661843017) verified the price and issuer and found the tax rule missing. On 7 December the owner approved 0% VAT and 0% withholding for Quixo Inc.'s Sri Lanka management subscription fees, effective when recorded. The **record-approved-tax** operation records that decision once while checkout is closed and reports its effective UTC time. It stops if it finds a different Sri Lanka tax decision.
3. Enable the prepared Stripe event destination, then run **open** on the same serving build. Opening requires an effective Quixo Inc. (US) issuer assignment, the approved Sri Lanka price and tax terms, the enabled destination with all nine required events and a healthy receiver. Receiver preparation can finish while the issuer is in draft. Verify the owner review through Management subscription. Record actual Stripe-origin delivery and settlement separately when a consenting owner pays.
4. Run **pause** to stop new market checkout requests. Already issued Stripe URLs can still complete until they expire. For an immediate stop on an outstanding workspace session, use the Global Admin hold endpoint above. Keep the receiver running so in-flight payments, renewals, receipts and cancellations can settle.
