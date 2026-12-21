# Live office and iPhone release

1. Keep the company login, permissions and review flows intact. Use the approved roster and the existing authenticated office and dashboard feeds. Include partial and stale states, record times in Riyadh, and never simulate attendance.
2. Make three linkable views. Lay out four private offices, an open floor, reception, meeting room and support spaces. Give every employee an accessible desk, a work file and a route to the relevant records. Surface the chairman's priorities and team workload separately. Retain counter drilldowns and room links.
3. Use a standalone launch from the iPhone Home Screen. Expose only install metadata, the worker and artwork. Replace cached private responses with a generic disconnected page. Replace the iOS demo entry with a SwiftUI client using the same site, device authentication, native summaries, confirmations and explicit network failure states.
4. Exercise navigation, employee selection, data updates and failure modes with browser fixtures at phone and desktop widths. Run the full repository checks. Check the Xcode project on macOS when available, and distinguish simulator, signing and installation.
5. Compare the deployed tree and launch URL to the reviewed changes. Verify unauthenticated routing, icons and manifest on the live origin. Do not create work or approve decisions as a test.

For Apple simulator SDK 18.5 only, use the 18.4 deployment target workaround for [WebKit issue 293831](https://bugs.webkit.org/show_bug.cgi?id=293831). The iPhone device deployment target remains 17.0. The gated job builds for physical devices without signing and launches on a simulator. To install a native build, open the CandyAgents project in Xcode, choose the signing team and the paired device, then run the scheme. No provisioning material belongs in Git. For immediate web access, open /iphone.html in Safari.

## Desk roles

1. Use the approved staff register for job titles and responsibilities. Fit a concise Arabic title in the same clickable label as each name. Preserve the full title in the accessible name and the directory even during active work.
2. Keep the floor arrangement and status indicators. Open responsibilities with the existing employee file. Preserve all assignment and decision behavior.
3. Check every seat with touch and desktop sizes in both themes, including zoom, status changes, active work, the owner and the longest titles. Run the release checks and confirm the published build.
