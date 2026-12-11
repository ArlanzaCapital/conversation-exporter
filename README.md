# Conversation Exporter

Experimental JavaScript tool for preserving conversation content available through a browser's Document Object Model (DOM).

**Version:** 1.1.3  
**Status:** Experimental

## Overview

Conversation Exporter is an independent open-source project by Arlanza Capital SL exploring the local preservation of conversation content exposed through browser interfaces.

The current implementation was developed around a specific ChatGPT DOM structure. It is not an official export mechanism and may become incompatible with interface changes.

The tool produces a structured JSON representation of observed content, including message identities, ordering information, diagnostics and unresolved conflicts.

## Platform compatibility

Version 1.1.3 is designed specifically around the browser-based ChatGPT DOM structure.

Claude, Gemini, Grok, DeepSeek and other conversation platforms are not currently supported.

Native desktop applications, mobile applications and command-line tools such as Codex CLI and Claude Code are outside the scope of this implementation.

Browser compatibility beyond the tested synthetic Chrome environment has not been established.

Technical compatibility does not imply contractual authorization to use the software on a live service.

## Authorized use

This project is intended for synthetic test environments and other environments where the relevant access and extraction methods are expressly authorized.

Access to conversation content does not necessarily authorize its automated or programmatic extraction.

The contractual assessment conducted for this version reached an unfavorable conclusion regarding execution against the live ChatGPT interface under the standard Business and European individual terms examined.

This project does not recommend execution against that service under those conditions.

For real conversations, prioritize the service provider's official export mechanisms or other authorized methods.

## Evaluating the project

Start by reviewing the source code, its assumptions and documented limitations.

For practical evaluation, use a controlled synthetic environment with representative DOM structures and fictional conversation data, or an environment where the relevant access and extraction methods are expressly authorized.

Assess the generated JSON against known test content, paying particular attention to coverage, ordering, diagnostics and unresolved conflicts.

No ready-to-run test environment is included in this release.

Successful evaluation in a synthetic environment does not establish completeness, compatibility or contractual authorization on live services.

## Configuration options

These options apply to evaluation in synthetic or expressly authorized environments only.

- `maxMs`: maximum capture time budget in milliseconds. The default is 1,800,000 (30 minutes). Accepted values are safe integers from 250 to 3,600,000 (60 minutes), inclusive. A value of `0` is invalid; it does not disable the time limit.
- `includeSupersededObservations`: optionally retains previously recorded observations that have been superseded. Disabled by default (`false`); set to `true` to retain them. This does not recover variants that were never observed.

Example values for `maxMs`:

| Minutes | Milliseconds |
| ---: | ---: |
| 10 | 600000 |
| 20 | 1200000 |
| 30 (default) | 1800000 |
| 40 | 2400000 |
| 50 | 3000000 |
| 60 | 3600000 |

Increasing the time budget does not guarantee complete conversation recovery or establish contractual authorization to use the software on a live service.

## Limitations

Conversation Exporter:

- Observes content available through the DOM rather than retrieving a complete server-side conversation record.
- Cannot guarantee complete coverage, chronological ordering or preservation of all message variants.
- May produce partial results or unresolved conflicts.
- Records attachment references without recovering the underlying attachment files.
- Cannot independently verify the overall completeness of an export.
- Depends on interface structures that may change without notice.

Scrolling may trigger the application's normal loading activity and associated network traffic.

A successfully generated JSON file does not establish that the conversation has been fully recovered.

## Privacy and security

The exporter prepares its output locally in the browser.

The resulting files may contain confidential information, personal data, message identifiers and sensitive conversation content.

Local processing does not eliminate privacy, confidentiality or contractual obligations. Any authorized processing, storage and subsequent disclosure must respect the applicable requirements.

Do not disclose exported conversations, credentials or other sensitive material without the necessary rights and permissions.

## Development and provenance

The software was developed using ChatGPT and Codex under human direction and supervision.

Version 1.1.3 was evaluated through synthetic test scenarios and independent technical review. These results do not establish completeness on live services or contractual authorization to use the exporter against them.

The file `conversation-exporter.js` preserves the reviewed candidate without changes to its contents.

**SHA-256:**

`00621bbe38592c249c0f05979926a80577d40d1f5e6b010197947115f1b9dd5d`

## Independence

Conversation Exporter is not affiliated with, endorsed by or an official product of OpenAI.

References to ChatGPT identify the interface for which the current implementation was developed.

## License

MIT License. See [LICENSE](LICENSE).

Copyright (c) 2026 Arlanza Capital SL

The license applies to the rights legitimately available to the licensor. It does not constitute a claim of exclusive human authorship over all AI-generated material.

The software license is separate from the terms governing access to third-party services and the rights applicable to conversation content.

## Support

This is experimental software. Compatibility, maintenance and future development are not guaranteed.
