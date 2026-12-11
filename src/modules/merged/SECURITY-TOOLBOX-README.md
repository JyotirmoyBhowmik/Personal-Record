# Security Toolbox (Merge D)

Unifies **Phishing & Link Checker**, **Secrets Scanner**, and **8 browser-only security/network utilities** into one `security-toolbox` workspace.

- **Phishing & Link Checker:** Preserves static inspection + SSRF-protected `/api/analyze-url` and persists results to `security_toolbox_audits` (`audit_kind = 'phishing'`).
- **Secrets Scanner:** Preserves browser-only secret detection and masked findings persistence (`audit_kind = 'secrets'`).
- **8 Browser-Only Utilities (`src/modules/merged/securityToolboxEngine.ts` — zero server calls):**
  1. **CIDR & VLSM Calculator** (network/broadcast/usable host range + VLSM subnet allocator)
  2. **Subnet Overlap Checker** (pairwise overlap/containment across CIDR lists)
  3. **JWT Decoder** (header/payload decoding + `exp`/`nbf`/`iat` clock checks; no verification keys stored)
  4. **Hash & Encoding Tools** (Base64, Hex, URL encode/decode, WebCrypto SHA-256)
  5. **PEM, CSR & Certificate Decoder** (pure-JS ASN.1/DER parser for X.509 certificates & PKCS#10 CSRs: subject, issuer, serial, validity, SANs, public key algorithm/bits, SHA-256 fingerprint)
  6. **Regex Tester** (live matches, capture groups, and index spans)
  7. **Cron Expression Explainer** (plain-English schedule summary + next 5 upcoming run timestamps)
  8. **Password Strength Checker** (entropy bits, crack-time estimate, character-set coverage, and pattern warnings)
- **Migration (`0036_merge_security_toolbox_unified.sql`):** Creates `security_toolbox_audits`, backfills `phishing_inspections` and `secret_scan_audits` preserving UUIDs, and freezes legacy tables read-only for 1 release.
- **Redirects & Aliases:** `/professional/network-security/phishing-checker` -> `/professional/network-security/security-toolbox?tab=phishing`, `/professional/network-security/secrets-scanner` -> `/professional/network-security/security-toolbox?tab=secrets`; API slugs `phishing-checker`, `secrets-scanner`, and `security-toolbox` all resolve cleanly to `security_toolbox_audits`.
