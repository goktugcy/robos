# Security policy

This development preview is intended for trusted operators on an isolated host or private network. No independent penetration test or physical safety assessment has been performed. Do not expose the development server, broker, device endpoints or camera on the public internet. Use private HTTPS.

| Permission | Viewer | Pilot | Administrator |
| --- | --- | --- | --- |
| View telemetry, diagnostics, live camera and clips | Yes | Yes | Yes |
| Drive simulator and emergency stop | No | Yes | Yes |
| Reset, modify devices, manage recordings, AI, rules and users | No | No | Yes |
| Physical motion or autonomy | No | No | No |

A viewer can download recordings. Finer-grained camera and archive permissions are outstanding. First registration is local-only by default. Non-loopback binds also require a server-side setup key. Never reuse passwords. User registration beyond the first account requires an administrator. Session tokens are random, stored as digests and sent via HttpOnly SameSite=Strict cookies. The Secure flag depends on the configured HTTPS origin. Sessions expire after 12 hours. State changes and WebSocket upgrades check Origin. Input limits and rate limits apply. Password hashing uses per-user random salts and scrypt with N=131072, r=8, p=1. See the [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [WebSocket security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) guidance.

Protect the data directory and volume backups. Treat model responses, ONNX files, recordings and telemetry as sensitive. Run trusted models only. Use authenticated service endpoints on isolated networks. There is no user recovery workflow. In a suspected compromise, isolate the host, preserve evidence, stop the service, invalidate sessions and rotate affected credentials before recovery.

Report security problems privately to the repository owner or via private security advisories when available. Include the revision and a minimal simulation-only reproduction. Do not include tokens, personal data, camera frames or real motor tests in public reports.
