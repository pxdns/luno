# Security policy

luno is pre-release. Please report vulnerabilities privately via GitHub Security Advisories
(Security → Report a vulnerability) rather than public issues. Browser-automation, permission,
Space-locking and sandbox bypasses are treated as **critical**.

The security model and its known gaps are documented in docs/AI-SECURITY.md.
CI runs the permission/MCP/isolation suites on every PR (`.github/workflows/security.yml`).
