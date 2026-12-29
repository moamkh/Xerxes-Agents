<!-- Modified for the Windows edition. -->
# Desktop workspace

When both builds support reconnect leases, the desktop preserves its owned turn
for up to 30 seconds after a socket or SSH tunnel drops. Retry rebuilds the
transport, reclaims the same owner, and restores the session and unanswered
permission requests. Expired leases and daemon shutdown still cancel work;
Retry never silently resubmits a cancelled instruction. Older runtimes retain
their immediate disconnect cancellation until updated.

The desktop client renders locally and uses the same daemon and persisted sessions as the terminal client. Start a development build with `bun run --cwd xerxes build:desktop`, then `bun run --cwd xerxes desktop` (requires Electron and Bun).

## Working in the app

- **Local XERXES** accepts screenshots and copied images with **Ctrl+V**. You can also paste files copied in File Explorer, use the paperclip or drop files anywhere on the composer. Remove a file with **×**. Send with or without text. While XERXES is working, **Enter** queues the message and **Ctrl+Enter** stops the current turn and sends yours. Hub and Satrap chats are text only.
  Choose PNG, JPEG, GIF (first frame) or WebP up to 24 MiB, or MOV or MP4 up to 128 MiB. Convert HEIC first. A vision model is required. Install ffmpeg and ffprobe and add both executables to PATH before using video features. XERXES shares a budget of four images and 512 KiB across stills, sampled video frames and later media tools in the same turn. Media is treated as untrusted data.
  Unsent selections expire after an hour. Sent videos appear by name. Desktop keeps up to 128 private image previews for seven days, then shows the filenames.
- **Sessions** opens existing conversations and creates new ones. The composer sends real turns; approvals, questions, cancellation, model selection, and session search use the daemon.
  With a configured local Superagent and Autopilot off, Superagent gets the first chance to answer routine questions from private native desktop tasks, including tasks it started. It can only answer the specific pending question. The conversation shows its answer. If it needs your judgment or cannot reply within 45 seconds, the original question appears with **Superagent needs your input**. Screen access, external ACP questions and ordinary tool permissions stay with you.
- **Plan ready** on a private native task: choose **Ask XERXES to review** to delegate just this card. You can still decide while it reviews; the first decision wins. Continuing restores the existing permission policy. Sending it back gives the task feedback and leaves it in plan mode. **Decided by XERXES** shows the result in chat. With Auto on, a new plan starts a review automatically. Watch-only records a proposal for you instead; with Autopilot off there is no automatic review. A missing plan, an external agent or a request to change modes still needs your decision.
  A moving outline marks a question, approval, or plan waiting for your reply, even if the agent is still running. It stays still with reduced motion enabled. From Superagent or another workspace page, choose **Review request** in the header to return to the question. The desktop checks reply access automatically. If only the original connection can answer, choose **Recover turn…** to review your options. **Stop only** ends the waiting turn. **Stop and ask again** also sends a new message asking the agent to repeat its question. Neither action resends your earlier answer.
- **Agents** opens project specialists. Select one to read or edit its instructions, choose **New** for a manual definition, or press **G** to describe a specialist and generate a draft with the current model. Generation requires a configured provider. Review and save the draft before it becomes available for delegation.
- **Extensions** shows installed skills and tools, their instructions, and plugin inventory. Plugin installation and enable/disable actions use the runtime. MCP configuration opens the existing settings editor.
- **Scheduled work** previews cron timing before creation. Schedules can be edited, paused, resumed, inspected, and removed. History comes from persisted runs. Example: `0 8 * * 1-5` runs at 08:00 on weekdays in the selected timezone.
- **Activity** shows running shells, monitors, agent and goal details, and terminal output. The top Activity control also shows live background counts and compaction progress. These indicators reflect daemon events, not assistant prose.
- **Tool sections in chat** appear from the first tool call, while it is still running. They start collapsed; click the header or focus it and press Enter to expand. Running status and failure counts remain visible when collapsed. Your expansion choices survive new tool calls and turn completion. Pending permission requests remain visible outside the fold.
- **Changes** reviews the working tree, including selectable untracked files. **Snapshots** captures file states, previews changes, and restores a reviewed file using the preview revision. Restore requests use the runtime's backup behavior.
- **Add context** searches project paths and inserts file mentions into the draft. Choosing a directory browses its children.
- **Preferences** retains provider, model, permission, MCP, personal agent preset, theme, and native notification settings.
- **Outputs** (a tab beside Files, and the top of **Artifacts**) lists every file the task wrote, by any tool or script, results first and scripts and scratch files after. A row opens the file in the Files viewer; file names a reply mentions in `code` open the same way.
- **Models & Providers** starts with how new tasks run: **Private** (local-model on this PC, nothing leaves during a run), **Hybrid** (a cloud model leads and checks; local-model does the file work on this PC, and your files never reach the cloud) or **Cloud**. Private and Hybrid offer to download and start local-model with live progress; Hybrid also picks the cloud model that leads. In Hybrid the composer shows how much of the task ran on this PC and how much in the cloud; click it for the model-by-model breakdown in **Usage**. See [Private, Hybrid and Cloud](configuration-guide.md#private-hybrid-and-cloud).

Dialogs support Escape, keyboard focus containment, visible errors, and narrow windows. Errors do not erase the conversation.

## Personalization

Open **Settings → Personalization** in a local workspace with a native Xerxes chat and an updated Desktop app and runtime. Remote workspaces and external agents aren’t supported. Both switches start off and work independently.

- **Recall saved notes** lets Xerxes include relevant approved notes in future model requests. To try it, select **Add note**, enter “I prefer concise explanations.”, choose **Global** for all projects or **This project** for this workspace only, and select **Save note**. Saving a note doesn’t turn recall on.
- **Suggest new notes** looks for preferences and corrections in new messages. Check them under **Review suggestions**. **Edit** the wording, category or scope, then **Accept** or **Dismiss**. If a suggestion conflicts with a saved note, compare them before choosing **Replace**. Pending suggestions aren’t recalled.

Both switches apply to every chat. After a turn with recall, **Used recently in this chat** shows the most recently recorded notes and matching reasons, not proof the model followed them. If you kept a chat off in an earlier version, choose **Use in this chat** to include it again. Choose **Edit** to change a saved note, or **Forget → Confirm forget** to remove it from future recall.

### Bring in existing notes

Select **Import**. This is a local review, not ChatGPT account sync. No sign-in or upload of your archive is needed.

1. To bring what ChatGPT or another AI knows about you, use **Bring from ChatGPT or another AI**. Choose **Copy prompt**, send it to that AI, paste the whole answer under **Paste the answer** and choose **Preview notes**. If the answer stops early, reply “continue” there and paste every part, one after another. Pasted notes start as **Global**; change **Use these notes in** to keep them in one project. You can also choose the answer as a `.txt` or `.md` file. **Search this PC** looks for notes in USER.md, Claude Code and Codex without modifying them.
2. Alternatively, select a ChatGPT export ZIP or its `conversations*.json` files. Choose chats and click **Review selected chats**. Only your messages are scanned for candidates. English pattern matching can miss or misinterpret details.
3. Choose **Import all** to save everything that is ready, or use **Select all**, **Clear all** and the checkboxes to choose notes. You can correct wording and scope first. Notes that are already saved, or that conflict with another note, are left for you to decide and list the reason. **Not imported** lists every line or sentence that was left out and why. A sentence with an email address or phone number is left out on its own, and the detail is masked in the list. Near a possible password or key, the sentences around it are left out too and their text is hidden. If a line has no clear sentence ends, all of it is left out. This filter is a best effort, so check the notes before you import. Nothing is saved before you choose an import button. **Cancel** leaves the profile unchanged. If the profile changed during review, **Refresh** and **Start over**.

Headings, lists, paragraphs, tables and text code fences are all read. A heading or parent item such as a project name is kept in front of the notes below it. There is no practical size limit for normal use. These bounds only protect the app: 10,000 characters in one note (a longer paragraph is split between notes), 2,000,000 characters in one paste, 8 MiB in one text file, and 10,000 notes or 12 MiB in the whole profile. ZIPs can be up to 512 MiB, with up to 64 conversations JSON parts totaling 64 MiB uncompressed. For larger exports, select fewer extracted parts. In a ChatGPT export, up to four notes are read from each of your messages, and a message over 64,000 characters is skipped. Both are reported. Use **Export JSON → Download JSON** to back up global and current-project saved notes, not suggestions or chats. Restore via **Import**. Project notes apply to the workspace where you import them.

With recall on, each message you send takes along the notes that match it: up to 20 notes and 6,000 characters of note text, about 2,000 tokens at most. A note over 2,000 characters is sent as its most relevant passages. Asking “What do you know about me?” can send up to 200 notes and 24,000 characters, about 9,000 tokens. Messages that match no note send none.

An earlier Xerxes version can open the profile while every note is 500 characters or less and there are at most 1,024 notes in 5 MiB, and no note uses wording that version refused, such as “The cost per token is important to me”. Otherwise it reports personal memory as unavailable and leaves the file unchanged. Update Xerxes to use the notes again.

**Privacy:** The local profile uses restricted file permissions, not encryption. Unrestricted programs running as your user can read it. Exports are also unencrypted. Your active provider, including a cloud provider, receives selected notes and the model may quote them. Turning memory off or forgetting a note doesn’t erase earlier requests, history, exports or source files, or change ordinary agent or project memory. Keep secrets out of notes.

## Follow-ups and previews

When you start a new thread, click the project name in the heading or under the composer to switch workspaces and keep your draft. To resume an existing conversation, select it in the sidebar.

Open the model picker to search **All models** across configured providers. Choose a provider icon to narrow the list. If an agent needs a connection to list its models, choose **Connect** for that agent.

Press **Enter** while a task is running to send a follow-up. If the agent needs to finish a step first, **Queued for next step** appears below your message until the agent receives it. You only need to send it once. To interrupt the step, hover over the queued message and select the play icon.

In Superagent, expand an approval summary to see the individual actions. Pending decisions and failures stay visible. Returning to a running turn shows its elapsed time.

Select a local HTML link in chat or Superagent to open it in Files. On the local desktop, the isolated offline preview runs JavaScript and loads supported local images. Choose **Static preview** to turn scripts off. Remote and VS Code previews start with scripts off.

Large screenshots load as you scroll to them. If a thumbnail fails to load, choose **Retry image** to request it again from the original message.

Use the marks on the left of the conversation to preview, bookmark or jump to earlier turns. Use the arrow keys to move between marks, or Home and End to reach the first and last.

## Working in multiple windows

Use **File → Open Workspace in New Window…** (Ctrl+Shift+O), or **Workspace → Open workspace in new window…**, to keep another project open alongside the current one. **File → New Window** (Ctrl+Shift+N) opens an unassigned window where you can select a local or SSH workspace. Each window owns its connection, session view, draft, reconnect and dictation state. Local windows share the global daemon; switching or closing one window does not retarget another window or stop its work. Use the native Window menu to switch between named workspaces. The app saves window arrangements, workspace targets and selected sessions for relaunch.

Session ownership is checked before initialization can replace a binding. A session from another workspace cannot be relocated by opening it under the wrong folder. If an older desktop build saved an invalid workspace/session pairing, startup opens a fresh session in the selected folder and explains that the original conversation remains unchanged. RPC validation, authentication and configuration errors are displayed as workspace problems rather than an offline daemon, and are not automatically retried as network failures.

## Local and SSH workspaces

The workspace control selects local folders or saved SSH workspaces. **Add remote workspace** can discover host aliases from the local SSH configuration, browse remote folders, and save the selected project. Connecting installs or updates the managed remote runtime, then forwards its Unix socket. The desktop renderer stays local.

Selecting SSH keeps the local conversation alive in a retained view inside the same window. The sidebar exposes **This computer** and other connected SSH hosts, including their saved chats and live working status. Selecting one returns to its existing view without reloading or cancelling work. Drafts and remembered sessions are scoped to the endpoint as well as the workspace, so identical paths on different machines cannot overwrite one another. Failed SSH setup leaves local navigation available; disconnected endpoints retain their last known chat list.

SSH uses existing authentication and known-host records. An unknown host key opens a verification dialog naming the host and its fingerprint; **Trust and connect** saves it to `~/.ssh/known_hosts`, and cancelling ends the attempt without opening a tunnel. Only a first-trust prompt is answered: password and passphrase prompts are never shown as host trust, and a changed key is never replaced automatically. Every step opens its own connection instead of reusing a cached `ControlMaster`, so a working terminal session cannot hide a missing known-host record. No provider credentials are copied to the remote machine. Configure providers there as needed.

If the SSH tunnel drops, automatic recovery and **Retry now** recreate the tunnel before retrying RPC calls. The existing renderer and session binding stay in place, preserving the draft. Concurrent requests share one recovery attempt; closing the view cancels it. Authentication and host-key failures remain visible.

Reconnect first probes the existing remote daemon and reuses its address. A live
daemon does not require a GitHub check or installation during Retry. Only a missing
or refused daemon socket falls back to remote setup; a stalled or invalid RPC reply
is surfaced as an error. Explicit runtime updates still check the managed release.

**Reconnect** retries the selected workspace. Reconnecting the same remote host and folder resumes the current session and reloads its transcript. **Cancel connection** stops the current setup attempt. A failed replacement connection preserves the previous workspace. Disconnecting the local tunnel does not delete remote sessions.

## Dictation

In chat or Superagent, tap the microphone or press **Ctrl+Shift+D**. The microphone and the outline around the composer respond to your voice. Tap the checkmark or use the shortcut again to finish. You can also hold the button or shortcut and release to finish. **Esc** discards the recording. Choosing **Send** during recording finishes and submits the message. Edits made during transcription stay in the draft for review.

**Settings → Voice** lets you try dictation without changing a chat, select an input and language, switch between tap and hold, or turn dictation off. Personal spellings and corrections such as `easy dell = EasyDeL` apply on this device. Optional English filler removal also runs locally.

Windows speech recognition uses an installed recognizer. Grant microphone access to desktop applications in Windows settings and choose a language available on this PC.

**On this device · Parakeet (English)** runs NVIDIA's Parakeet model locally. Choose it in **Settings → Voice**, then select **Download** (731 MB, once, from Hugging Face). Nothing downloads until you ask, and the file is checked against a fixed checksum before use. Audio stays on the device. Words appear as you speak. When you finish, the whole recording is read again to restore punctuation. The model unloads after five idle minutes. **Remove** deletes the download. The model is stored in `speech-models` in your Xerxes home folder and is covered by the NVIDIA Open Model License.

Recording continues for a fifth of a second after you finish, so the last word is not cut off.

To use an OpenAI-compatible transcription service, configure the desktop process environment and select **Configured provider** in Voice settings.

Set `XERXES_DICTATION_API_KEY` securely in the desktop process environment. In PowerShell, configure the endpoint and model, then run the app.

```powershell
$env:XERXES_DICTATION_BASE_URL = 'https://your-provider.example/v1'
$env:XERXES_DICTATION_MODEL = 'whisper-1'
bun run --cwd xerxes desktop
```

The default model is `whisper-1`. Recordings stop after five minutes and have an 8 MiB compressed size limit. Provider mode sends the audio only after recording stops, using separate dictation credentials.

## Windows permissions

Screen control starts off. Enable it under **Superagent → Controls → Safety**. An agent can inspect a named foreground window through Windows UI Automation. Use **Choose window → Share window** for physical keyboard and mouse input. Select a window you are comfortable sharing with your model provider. A changed window title requires a fresh selection.

A share lasts ten minutes. Each physical action needs a new confirmation. Keep the window restored and leave the keyboard and mouse idle while a gesture runs. **Stop sharing** ends the window-specific grant, while **Turn off** revokes screen control entirely. See [Windows computer control](computer-control-status.md) for action limits and troubleshooting.

## Verification scope

Automated desktop tests cover transport, session replay, RPC errors, specialist data, diff indexing, remote address validation, subprocess cancellation/timeouts, and transcription input validation. The local walkthrough uses an isolated real daemon. Live provider generation, remote-host setup, and microphone transcription also depend on external configuration and must be exercised in that configured environment.

## Build the Windows desktop app

From the repository root, run these commands in PowerShell.

```powershell
bun install --frozen-lockfile
bun ./node_modules/electron/install.js
bun run --cwd xerxes build:installer
```

Extract the entire `xerxes/dist/Xerxes-Agents-<version>-Windows-x64.zip` to a new folder. Open **Xerxes Agents.exe**. This local build is unsigned.

The packaged app includes the Bun executable used for the build and its upstream license notice. End users do not need a separate Bun installation or shell PATH configuration. Explicit `XERXES_BUN` / `XERXES_TUI_BUN` overrides still take precedence. Maintainers should keep the bundled license notice aligned with the Bun version used for packaging.

On first launch, choose a folder. The setup checklist then shows runtime connection and model selection, links to the existing provider credential editor, and offers tool-permission review. **Start working** becomes available only after a workspace, connected runtime, and model are present. This checks configuration, not provider authentication: setup never sends a paid test prompt. **Later** dismisses the checklist; **Preferences → General → Open setup checklist** brings it back.

To update manually, quit the desktop app after active work finishes and extract the complete new ZIP in a fresh directory. Keep the renderer, runtime and build ID together. The default profile and saved sessions live in `%USERPROFILE%\.xerxes` unless you configure `XERXES_HOME`.

The desktop automatically requests an update when its connected runtime is out of
date. The daemon's atomic idle guard checks all workspaces; a busy runtime stays
connected and the desktop retries after work finishes. Unsupported legacy updates
and setup errors remain visible and require attention rather than a forced stop.
An older desktop never automatically replaces a newer protocol/version daemon.

Managed SSH workspaces prepare the current remote release and use the same idle
guard before replacing a running daemon. The existing SSH tunnel and saved session
are reused. Build compatibility is checked against the release installed on that
host, which may differ from a local development checkout. Closing the workspace
cancels an outstanding SSH setup operation. Custom external sockets without a
managed updater still require an explicit host-side update.

Connection recovery keeps retrying transport failures (including certificate verification
failures) until the connection recovers or the turn is cancelled. Backoff grows from one
second to a maximum of 30 seconds. TLS verification remains enabled on every attempt;
incorrect certificate trust must still be repaired. Authentication, validation, and explicit
budget failures remain terminal. Retry events use `maxAttempts: 0` for unbounded network
recovery; HTTP provider errors retain their bounded retry policy.

First-run setup opens in a focused dialog. Later dismisses it, and Preferences can reopen
it. Opening provider or permission settings temporarily hides setup so the editor remains
accessible.

## Conversation-first desktop

New session and Ctrl+N open a blank conversation directly. The optional
plan-first control remains below the composer; provider and reasoning controls
remain beside the message input. Changing settings does not create a turn.

Skills & tools and Agents are main-workspace destinations. The skill catalog
has a searchable master/detail view; selecting Use in conversation inserts a
request into the current draft without sending it. Saved agents expose their
delegation name and the same draft insertion flow. Generate still invokes the
runtime generator and opens an editable draft before saving.

Files, Changes and Activity open as nonmodal task context. They do not replace
the conversation or skill/agent page. Close task context returns the space to
the conversation. On smaller windows the pane overlays the edge of the window.
Tracked and untracked diffs use the same runtime-backed review component.

Artifacts lists files changed during the current session and offers transcript
export; it is not a global artifact index. Scheduled jobs and workspace setup
remain focused dialogs. Creator mode remains available through the plugin
workflow rather than occupying primary session navigation.

## Shared runtime for desktop and terminal

Desktop and the TUI now connect to one local daemon per Xerxes home, regardless of workspace. Each workspace has independent skills, MCP connections, agent definitions and turn runners; sessions retain their own working directories, instructions, permissions and persisted history. Closing either client leaves the daemon available to the others.

Idle legacy project daemons migrate automatically through the atomic idle-restart endpoint. Busy project daemons stay attached while their work is running. The global runtime refuses to reopen a workspace still owned by a legacy daemon, so migration cannot overwrite running work. After an old runtime finishes and exits, its next connection joins the shared daemon. Explicit custom sockets and remote connections continue to select independent runtimes.

### Build while another copy is running

Set the output directory to a fresh folder in the current PowerShell session.

```powershell
$env:XERXES_DESKTOP_PACKAGE_DIR = Join-Path $env:TEMP ("xerxes-build-" + [guid]::NewGuid())
bun run --cwd xerxes build:installer
```

The packaged application and ZIP go into the selected folder. Intermediate files still use `xerxes/dist`. The running application and daemon remain in place.

## Loading long conversations

The desktop requests the latest 100 historical actions when opening a session and starts at the bottom. A message/reasoning entry or a complete tool call/result pair is one action. Scrolling near the top loads the preceding 100 actions; **Load 100 older actions** is also keyboard accessible. The visible reading position stays anchored while earlier content is inserted. Failed pages can be retried without replacing the conversation or draft, and results from a previously selected session are ignored.

Background session/fleet refreshes request metadata only. The daemon retains the complete working conversation for the model; paging limits what is sent to and rendered by the desktop. An older running runtime cannot honor server paging until safely updated; the desktop limits rendering and pages its legacy response locally in the meantime. Existing v35 clients retain the original response unless they request `history_limit`.

### Switching folders while work runs

**Add folder**, workspace headings and cross-project sessions switch retained workspace views
inside the same native window. Each view keeps its own daemon connection, draft, scroll position,
and live response while hidden. Returning to it does not reload it. **Open Workspace in New Window**
is the explicit alternative for another native window.

**File → Close** (Ctrl+W) closes the workspace view on screen and shows the one you used
before it; its session keeps running in the daemon and stays in the sidebar. When the window's own
page is on screen, it closes the window.

Explicitly opened local folders remain in `desktop.json` even without chats. Workspace views and
the active selection are restored together on relaunch; each window brings back its active view
and its most recently shown ones, up to ten. Quitting by closing the last window (the usual quit on
Windows) restores that window. Older saved workspace windows migrate into one window. New
explicitly opened windows retain separate window groups.

The sidebar refreshes live session state every five seconds, including tasks in other workspaces.
Running tasks use blue; a failed refresh preserves the last known state instead of declaring them idle.
