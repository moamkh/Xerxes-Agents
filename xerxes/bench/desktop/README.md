<!-- Modified for the Windows edition. -->
# Offline Windows desktop action checks

Run `bun xerxes/bench/desktop/cli.ts` from the repository root. The benchmark uses the real Windows computer-use host, session, and UI Automation backend. An in-memory runner replaces PowerShell, and a deterministic input timestamp replaces the system clock sample. No real mouse or keyboard events are sent. The checks require no model, credentials, or network.

The receiver records each requested target, actual delivery, and resulting checkbox state separately from the driver's reply. The simulated app exposes a checkbox for effect verification. The Superagent cases use a Notepad editor and the production prepare/execute path to check consent revocation and target movement during confirmation.

## Reading the results

- **Verified** requires a checkbox toggle on the same window and control. A driver acknowledgment alone leaves the effect **unknown**. The scorer rejects a false claim of success on an ignored click.
- **Paused** means the action was refused before any delivery. Cases include a changed window, moved or replaced control, ambiguous labels and identifiers, revoked consent, and changes in input activity before or during validation.
- **Cancelled** means the operation was interrupted before dispatch. A cancellation after delivery still records the click. The Windows host withholds its acknowledgment and reports an uncertain outcome, which the benchmark records as **unknown**.
- A deliberately redirected click must appear as one wrong delivery with an unknown effect. This measures a delivery fault. The benchmark fails on any other wrong event, unexpected state, or retry.

Each observation permits one input decision. The companion consent and Superagent tests cover the separate local confirmation path for an explicitly shared window and fresh UI Automation preflight. The Win32 input timestamp alone cannot identify who acted or eliminate a race after the final check. Real window sharing, OS permissions, and native input delivery require on-device validation.
