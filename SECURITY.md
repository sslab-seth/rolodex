# Security policy

Rolodex handles people's professional networks, so privacy bugs are security bugs.

## Reporting

Please don't open a public issue for a vulnerability. Use GitHub's private vulnerability reporting on this repository ("Security" tab, "Report a vulnerability"). Expect an acknowledgement within a week.

## In scope

- Data leaving the machine without the user's opt-in.
- Data in a Space readable by anyone other than the members and apps the UI says can read it.
- The local database written with permissions wider than owner-only (0600).
- Message bodies or other content stored when only metadata should be.
- OAuth scopes broader than rolodex needs.

## Supported versions

Only the latest release (1.0.0) and the latest commit on `main` are supported.
