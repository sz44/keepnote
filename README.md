# Keepnote

Keepnote is a private, single-user alternative to Google Keep for writing and finding plain-text notes. It uses a minimal, Apple Notes-style list and editor. The goal is to keep typing, saving and searching responsive even when the network is slow or unavailable.

**Current status** — The interactive prototype runs entirely in the browser. Cloud sync, authentication and backups are still planned.

## Run the prototype

Open [index.html](index.html) in a browser. No installation, build step or Cloudflare account is required. The first launch includes sample notes.

**Use sample data while testing.** The prototype saves edits in the current browser’s `localStorage`. Clearing browser data, switching browsers or moving the HTML file may make notes unavailable. “Saved locally” only confirms a browser save. There is no remote copy yet.

## Features and requirements

| Area | Prototype behavior |
| --- | --- |
| Writing | Create, read, edit and delete plain-text notes. Titles are optional. Press Enter in the title to move to the body. |
| Autosave | Save locally after a 200 ms pause in typing. Flush pending edits when switching notes or leaving the page. |
| List | Show the title, a text preview and the last edit time or date. Group pinned notes first and sort each group by most recently edited. |
| Pinning | Pin or unpin the open note from the toolbar. Pinned notes stay visible in matching search results. |
| Search | Filter all notes as you type. Highlight matches in list titles and previews, show a result count and keep the query when opening a result. |
| Deletion | Allow ten seconds to undo the most recent deletion. |
| Layout | Show the note list beside the editor on desktop. Hide the sidebar for focused writing. On phones, open a note in a separate view with a back button. |
| Appearance | Switch between light and dark themes. |
| Keyboard | Press `/` outside text fields to focus search. Press Escape to clear a search or leave the mobile editor. |

### Search behavior

Search must find a **case-insensitive, literal substring** anywhere in the title or full body, including text beyond the visible preview. It must work locally without a server request.

- Search for `yot` in the sample notes. Both *A weekend in Kyoto* and *Film rolls* should appear. One matches in the title and the other in the body.
- Search for `YOT` to get the same results.
- Search for `coffee station` to match that continuous phrase. Words separated by other text do not match.

### Scope

Keep the code small and readable with standard HTML, CSS and JavaScript. The app is for one person. Shared workspaces, collaboration, tags, reminders, checklists, rich text and migration from Google Keep are outside the current scope. The primary view is a list. A card grid is unnecessary.

## Planned local-first architecture

The browser should accept edits immediately, save them on the device and synchronize them in the background. Opening, editing and searching locally available notes must never wait for Cloudflare.

```text
Browser
  Plain HTML, CSS and JavaScript
  Local note storage and substring search
            |
            | Background sync when connected
            v
One Cloudflare Worker
  Static assets, private notes API and scheduled backup job
            |
            +-- D1   Synced notes and metadata
            +-- R2   Private, dated backup snapshots
```

| Component | Responsibility |
| --- | --- |
| Browser | Render the list and editor, search the local collection and keep pending changes across reloads. IndexedDB is the proposed replacement for prototype storage. |
| Cloudflare Worker | Serve the frontend and handle authenticated reads and writes in one deployment. Run scheduled backups in the same Worker. |
| D1 | Store the synchronized copy of each note. Local search covers the primary use case. Any future D1 full-text search must preserve partial-word matches such as `yot` in `Kyoto`. |
| R2 | Keep dated snapshots in a private bucket. The proposed format is JSON containing note text and metadata so restoration can rebuild any search index. |
| Access control | Restrict both the deployed app and API to the owner. The proposed approach is Cloudflare Access with an email allowlist and token validation in the Worker. |

### Sync and recovery requirements

1. Save each change locally before attempting a network write. Keep enough information to retry failed changes after a restart.
2. When connected, send pending edits and retrieve changes from other devices. Keep local save status distinct from cloud sync status.
3. Synchronize pin changes and deletions along with note text. Prevent stale copies from silently overwriting newer edits or bringing deleted notes back.
4. Keep backups separate from sync so an accidental deletion can be recovered. Test restoring a snapshot before relying on it.

The proposed note record includes a stable ID, optional title, body, pin state, creation and modification times, a version for detecting conflicts and a deletion timestamp for propagating deletes.

### Decisions still open

- How to present conflicting edits when two devices change the same note offline.
- Whether to cache the app itself for a cold start without a network connection.
- Backup frequency, retention and whether to add a longer-lived trash view beyond the prototype’s undo window.

## Before using real notes

Verify that edits survive an offline reload, sync resumes after reconnection, unauthorized requests cannot read or change notes, and a backup restores note contents and pin state. The public source repository should contain only code, documentation and sample data. Keep personal notes, credentials and backup files out of Git.
