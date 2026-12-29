# Changelog

## Unreleased

- Pull requests run Linux checks without waiting for macOS runners. Run macOS compatibility checks on demand before release.
- Find USB MIDI port selection and message examples in the My Apps SDK reference.
- Follow the SDK guide to update an installed official App and verify its saved revision.

## 0.1.13

- Inspect and tap playlists and favorites in the foreground My Visuals library.

- Record synchronized screen clips while testing a device App or visual.

- Test touch gestures and timed pointer sequences on My Visuals and My Apps.

## 0.1.12

- Tap supported controls on built-in device pages after the owner grants Recovery control.

- Discard an unsaved visual draft after the user confirms and reopen the saved version.

- Launch and stop saved visuals, use their device controls, and capture the main screen and HDMI.

## Hosted 0.1.4 - 2026-12-11

- Discard an unsaved visual draft with the user’s confirmation, restoring its last saved version.
- Launch and stop saved visuals, operate their controls, and capture the device displays.
- Update the hosted WebSocket dependency to fix a memory exhaustion vulnerability.

## 0.1.11

- Invite AI once to the device’s My Visuals library and switch works within that session.

- Hosted connectors can discover Visuals tools before opening an invitation.

- Connect to Recovery, My Apps and My Visuals on the same device at once with the local MCP client.

- Use dedicated Visuals tools to create, import, edit, preview and save .visual works within the approved device scope.

- App authoring now explains K1 playback and the optional hold-to-open Menu shortcut.

- Hosted OAuth recovers automatically when a client metadata provider becomes reachable again.

## Hosted 0.1.2 - 2026-12-08

- Delete hosted authorizations, connections, operation receipts and browser approvals 90 days after their last use.
- Remix official Apps through AI and show progress before browser approval.
- Explain missing Preview workspace ids and browser disconnect causes.
- A Playground tab where the person asks for AI takes over its browser's connection from another tab of the same browser.
- Keep each authorized user's hosted request allowance independent, with retry timing when busy.
- Separate connector setup from daily App use and allow configurable browser onboarding capacity.
- Include the 0.1.10 App authoring guidance for K1 playback and the optional Menu shortcut.

## 0.1.10

- App authoring now explains K1 playback and the optional hold-to-open Menu shortcut.

## 0.1.9

- Observe the App running on the device with apps_observe (target device), and its picture on a second screen with role output; the local server now offers apps_observe too.

## Hosted 0.1.1 - 2026-11-10

- Observe the App running on the device, and its picture on a second screen, from hosted connections.

## 0.1.8

- Stay connected to several devices at once, each with its own events, Apps control and file uploads; resuming one device never disconnects another.

## Hosted 0.1.0 - 2026-11-06

- Release Vrch Synth with device-approved OAuth and verified production Preview editing.
- Explain asynchronous publication diagnostics and observation heartbeat state.
- Document the deployed service and compatible production client.

- Verify interrupted edits remain recoverable on busy hosts.

- Explain default App icons and missing-artwork warnings in the SDK reference.
- Require the client fix that keeps official App artwork from displaying twice.

- Prepare Hosted Remote MCP 0.1.0 with an explicit EA deployment preview.
- Keep reconnect release checks reliable on slower hosts.

- Return complete App source and SDK guidance to clients that read text content.
- Let busy Preview observations be retried without replaying edits or input.

- Keep App clicks working after pointer input.

- Explain one-step taps in the web Preview and browser Simulator so ordinary taps are not mistaken for long presses.

- Explain browser-local microphone, speaker and camera use in the Simulator and web Preview SDK reference.

- Observe the My Apps web Preview through its existing AI connection without screen sharing.

- Recover approved browser sessions after interrupted handshakes.

- Keep browser calls usable when the computer clock differs.

- Connect to independently approved browser Simulators and observe their actual DOM and Canvas layers.

- Notify existing remote conversations when their tool catalogue needs refreshing, keeping the original device authorization.

- Publish only to the current web Preview and observe a person-shared 2D frame with its actual revision.

- Show the current vrch.io logo in remote connector metadata and pairing tabs.

- Keep parallel AI authorization tabs independent and simplify pairing guidance.

- Accept Gemini’s complete set of Google OAuth callback addresses.

- Diagnose rejected connector registrations without logging secrets or account paths.

- Register Google web connectors automatically without manually entering OAuth credentials.

- Use the approved device terminal from web AI with existing control and privacy rules.
- Keep terminal output available when App tools run between terminal reads.

- Use /synth with separate SG test and EA production domains.

- Identify SDK reference content and explain how to resume a disconnected connection.
- Clarify hardware contracts and hosted event wait limits.

- Explain camera, audio, system and IMU APIs directly to web AI clients.
- Read completed operation receipts while offline and distinguish calls not sent.

- Pair through the current My Apps device without a fixed host list.

- Deliver source text, SDK help and screenshot details to structured-result clients.
- Queue parallel text reads and keep hosted control gestures in order.

- Report available hosted tools accurately, explain recovery, and provide an App SDK reference.
- Keep shared screenshots out of ordinary hosted editing results.

- Edit App source from web AI with conflict checks and recoverable writes, without shell tools.

- Accept Claude web pairing through its published OAuth identity.

- Allow standard SDK validation through a separate, explicitly enabled pairing client.

- Add a development Remote MCP service with device-approved pairing and explicit, recoverable connections.

- Prepare isolated, encrypted recovery credentials for hosted MCP connections.

## 0.1.7

- Let an approved AI authorize an App’s exact requested communication capabilities when launching it.

## 0.1.6

- Run credential prompts through device-confirmed Private Input, with isolated output and no secret argument.

## 0.1.5

- Let an approved AI cancel private input when requested, without reading or submitting it, and explicitly resume authorized editing.


## 0.1.4

- Operate the active device App’s Menu and Device settings through an explicit host-input tool, preserving human-only approvals.

- Point first-connection package verification to the release's correct checksum files.

## 0.1.3

- Pause and continue Recovery boot-image uploads from the device interface and retain their source through reconnects.
- Report completion and source-change failures after continuing an upload.

## 0.1.2

- Distinguish sent Terminal input from confirmed execution and surface later input refusals.

- Fetch short first-connection instructions directly and resume the existing Codex conversation after setup.
- Record the verified same-conversation first installation and its timing limits.

## 0.1.1

- Record the second invitation-only Opus test and its measured timing limits.

- Clarify first connection, approval waiting and invitation reuse after setup.
- Make event waiting and queued approval handling explicit; keep long-operation tuning optional.

## 0.1.0

- Record first-time Opus installation and the required host reload.

- Clarify verified host support and public-package upgrade behavior.

- Publish the first fixed local release with Linux/macOS CI and Codex-to-device acceptance.

## 0.1.0-rc.1

- Install the local VRCH MCP from a public, fixed-version package.
- Join approved Apps and terminal sessions with the existing collaboration tools.
- Read capabilities, report progress, transfer files, capture screens and control invited Apps.
- Use stable or dynamic tool discovery without changing device authorization.
