# Linger Integration Checklist (kan-linux v0.3.5)

## Background & Decision

- **Decision**: Bundle the Linger desktop client in kan-linux v0.3.5 as the
  user-facing agent-first experience layer. kan-agent remains the system
  orchestration layer.
- **Division of labor**: Linger = human/agent collaboration (Rooms, Computer
  Use, memory, voice; user-level). kan-agent = system component build / audit /
  rollback (root gate).
- **Security audit (2026-12-04, source-based)**: no telemetry/analytics/crash
  reporting; no home-directory data collection; no keyboard logging. Diagnostics
  upload is per-file consent-gated and multi-layer redacted. Update chain is
  Ed25519-signed manifests with per-artifact SHA-256 verification.

## 1. Distribution Packaging

- [ ] Ship only official Linux x64 releases **>= 0.1.16** (includes the
      close-button / residual-process fix, commit `775d6584`). Do not ship
      0.1.14: known bug where closing the setup wizard or main window leaves a
      resident process on Linux without a system tray.
- [ ] Use official signed builds. Do not rebuild from source in a way that
      replaces the update module (the baked-in Ed25519 public key must match the
      upstream-signed manifests).
- [ ] License compliance (modified Apache 2.0): keep the LOGO and copyright
      notices in the frontend intact; do not offer Linger as a hosted/managed
      service to third parties; ship the NOTICE file with the package.
- [ ] Keep `resources/app` complete (installer, Computer daemon, computer
      tools, bundled runtime).
- [ ] Desktop entry / icons follow kan-linux conventions; verify CSD/SSD window
      decoration behavior under Wayland/Hyprland.
- [ ] (Optional) Pin the packaged version and sync upstream release notes into
      the kan-linux repository.

## 2. First-Run Posture (align defaults with local-first)

- [ ] Default to **local inference** (Pi + local model). Cloud runtimes
      (MiMo / Codex / Claude / BYOK) are an explicit choice in setup.
- [ ] The first-run flow states where inference happens: local vs cloud, and
      that voice audio leaves the machine only after a cloud ASR key is
      configured.
- [ ] Voice cloud ASR disabled by default (no Soniox/xAI key -> local ASR).
- [ ] Diagnostics upload stays opt-in (the app already requires explicit
      per-file confirmation); document this in the distro docs.
- [ ] Agree with upstream that kan-linux customization goes through
      configuration, not patches, so the package can track upstream updates.

## 3. Privilege Boundary

- [ ] Keep system defaults: `/opt` is root-owned and root-writable only
      (`root:root 755`). Any user-writable system directory is treated as a
      distro defect to fix. (A test machine where `/opt` had been chowned to the
      user allowed a Linger agent to replace Firefox without root — a
      configuration accident, not an agent capability.)
- [ ] Linger and its local daemon run as a regular user. No sudoers, pkexec or polkit rules are granted by default. When Linger explicitly requests elevated privileges, the user decides whether to approve the request --- similar to Kan‑Agent.
- [ ] All system-level install / upgrade / rollback goes through the kan-agent
      privilege gate with per-operation approval.
- [ ] (Recommended) Pre-wire a narrow Linger-agent -> kan-agent interface:
      declarative operations (install/upgrade/rollback) with an allowlist and
      per-call confirmation. Never pass through an arbitrary root shell.
- [ ] Add a regression test: replay the Firefox-upgrade scenario on the fixed
      permission model. The agent must fail to write `/opt` and be routed to
      kan-agent instead.

## 4. Updates & Trust

- [ ] Use Linger's own official update feed (GitHub Releases layout:
      Ed25519-signed `manifest.json` + per-artifact SHA-256; the host is not
      part of the trust chain).
- [ ] Trust anchor note: the holder of the upstream signing key can push
      updates to users. This is the same trust scope as bundling Linger at all.
      With section 3 in place, a malicious update's blast radius is the user
      session, not the system.
- [ ] Keep auto-update user-toggleable. Optional: pin the version per kan-linux
      release and let users trigger updates manually.
- [ ] Changelog / what's-new comes from the upstream feed; cross-reference it in
      kan-linux release notes.
- [ ] (Optional) Supply-chain watch: subscribe to upstream releases/security
      advisories; validate major versions in a kan-linux test channel before
      rolling them out.

## 5. Upstream Collaboration Agreement

- [ ] Roadmap alignment: upstream has stated its future focus is local
      inference; kan-linux v0.3.5 defaulting to local inference matches it.
- [ ] Release cadence: rule for aligning kan-linux release windows with Linger
      releases (e.g. v0.3.5 pins >= 0.1.16; re-evaluate upgrades at the next
      window).
- [ ] Branding & attribution: how Linger is described in kan-linux materials
      (user experience layer) and license attribution.

## Appendix: Audit Summary (2026-12-04)

| Question | Verdict |
|---|---|
| Telemetry / analytics / crash reporting | None. Only silent traffic: hourly signed-manifest update check |
| Uploads of user home data | None. Diagnostics = Linger's own logs only, per-file consent, redacted, credentials excluded |
| Keyboard monitoring / keylogging | None. Only synthetic key injection during agent tasks; typed payloads never persisted |
| Network egress | User-initiated (attachments -> own TeamHub; voice -> cloud ASR only with user keys; updates -> signed feeds) |
| Update integrity | Ed25519-signed manifests, SHA-256 per artifact; signature + checksums, not the host, decide trust |
