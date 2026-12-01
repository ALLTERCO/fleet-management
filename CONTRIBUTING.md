# Contributing to Shelly Fleet Manager

Useful contributions include reproducible bug reports, documentation corrections,
device compatibility reports and focused code changes.

When using an AI coding assistant, read [AGENTS.md](AGENTS.md).

## Choose the right place

- Report bugs and request features in
  [GitHub Issues](https://github.com/ALLTERCO/fleet-management/issues).
- Submit code and documentation changes as a pull request against `main`.
- Send suspected vulnerabilities privately to
  [security@shelly.com](mailto:security@shelly.com). Follow
  [SECURITY.md](https://github.com/ALLTERCO/fleet-management/blob/main/SECURITY.md).

Search existing issues and release notes before opening a new report. For a
large change, describe the problem and proposed approach in an issue first.

## Make a bug report useful

Include the Fleet Manager release or commit, image digest if available, operating
system, CPU architecture, installation method and exact steps to reproduce.
State what you expected and what happened instead. For a device problem, include
the device model and firmware version, without its unique identifier.

For deployment issues, run `./deploy/deploy-public.sh doctor` and attach only
the relevant output after removing secrets and identifying information. Never
upload `deploy/state/`, credentials, private keys or unredacted configuration.

## Prepare a focused pull request

Keep one logical change per pull request. Link the issue, explain the user-visible
result, and state how you checked it. For a bug fix or new behavior, first show a
focused test failing for the intended reason, then passing with the change. If
the required test inputs are missing, report that gap before claiming the change
is verified. For interface changes, attach a
sanitized screenshot and describe keyboard and small-screen checks.

Use the existing components, contracts and installer. Avoid unrelated formatting,
dependency updates and new configuration options. Do not modify generated files
without their owning source and generation step.

## Run from source

Use a separate development clone with Node.js 24, Bash 4 or newer, Docker and
Compose. The source-development entry point is:

```bash
./deploy/deploy-public.sh up --env dev
```

Follow the release's
[development instructions](https://github.com/ALLTERCO/fleet-management#contributing).
Development mode is for local development only. It does not provide the normal
SSO and MFA setup. Keep development and normal installations in separate folders.

The private regression suites, browser tests and maintenance tools are not part
of the public source snapshot, so their package scripts are removed from it. Use
the build, lint and generate scripts that remain. If a check cannot run, include
the command and missing path in the pull request. Do not report skipped checks as passed or copy private
fixtures into the public repository. Describe the manual reproduction and the
checks that you could complete.

## Releases and review

This repository contains published community source snapshots. A change may
appear in a release without the original pull request being merged directly.
Use release notes and the released source to confirm whether a fix has shipped.
Include links to related work and preserve contributor attribution when adapting
someone else's patch.

Release timing depends on review and validation. An issue or pull request does
not guarantee an implementation date. Keep discussion specific and respectful,
and explain disagreements with reproducible examples.
