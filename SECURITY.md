# Security Policy

## Supported versions

The latest released version (`0.4.x` line) receives security fixes.

## Reporting a vulnerability

Please report privately: **security@feiniaojin.dev** (or open a security
advisory on GitHub via the *Report a vulnerability* button). Do **not** open a
public issue for suspected vulnerabilities.

You will hear back within 72 hours. We credit reporters in release notes unless
you prefer to stay anonymous.

## Scope notes

- **Secrets stay local.** wudao-harness never sends your API keys anywhere
  except the provider endpoint you configured. Credentials live in
  `~/.wudao/.credentials.yaml` (mode 0600).
- **The local UI server** binds to loopback only (`127.0.0.1`) and requires a
  per-boot token that rides the URL fragment — it never appears in a request
  line. Do not expose it beyond loopback.
- **Prompt injection** found in tool output is treated as data, not
  instructions (see the permission pipeline docs). Reports of bypasses in that
  boundary are in scope.
