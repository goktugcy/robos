# RobOS

- Use Node 24 LTS, pnpm, strict TypeScript, and small workspace packages. The Fastify modular monolith owns sessions, permissions and domain state. SQLite migrations are append-only.
- Check commands with Zod at the protocol boundary and at the device. Require fresh commands, a socket-bound exclusive lease and independent watchdogs. Stop immediately on loss of control. Never replay motion or route media through control.
- Simulation is the only default. Gate device features by verified capabilities. Document sources, unsupported features and hardware validation separately. Never flash, drive real motors, publish services or provision cloud resources without explicit approval.
- Keep the read-only bench group separate from simulation, control, AI, MQTT and automation. Only administrators may enroll, revoke or read bench media. Device secrets belong in bearer headers. Never log them or include them in assets.
- Keep English and Turkish UI strings together. Test desktop and touch widths, input loss and reconnect behavior.
- Run pnpm lint, pnpm typecheck, pnpm test, pnpm build and pnpm e2e. Update docs/development-status.md after each slice.
- When explicitly invoked with /graphify, use the graphify skill.
