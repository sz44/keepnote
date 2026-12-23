# Keepnote

Keepnote is a private, single-user alternative to Google Keep for writing and finding plain-text notes. It uses a minimal, Apple Notes-style list and editor. The goal is to keep typing, saving and searching responsive even when the network is slow or unavailable.

**Current status** — The editor saves locally. A Cloudflare Worker serves the app and a private D1 API behind Access. The hosted app syncs in the background. A scheduled Worker saves daily snapshots in private R2 storage.

## Run the prototype

Open [index.html](index.html) in a browser. No installation, build step or Cloudflare account is required. The first launch includes sample notes.

**Use sample data while testing.** The prototype saves edits in the current browser’s IndexedDB. Clearing browser data, switching browsers or moving the HTML file may make notes unavailable. “Saved locally” only confirms a browser save. The standalone file never syncs.

## Android installation and navigation

Open the hosted site in Android Chrome, sign in, and let the first online load complete. In Chrome’s menu choose **Add to Home screen** and **Install** if offered. Launch the Keepnote icon for a standalone window. A plain shortcut may open a browser tab and may not appear in Android’s Share menu.

- Long-press the installed app icon for **Search notes** and **New note** on supported Android launchers. These shortcuts open Keepnote and also work offline after installation.
- Long-press a note for **Open**, **Pin** or **Unpin**, and **Delete**. Swipe left from inside a row until **Release to delete** appears. Slide back to cancel or use **Undo** within ten seconds of deleting.
- Pull down from the top of the list and release to sync immediately. The footer shows sync status.
- Blank new notes stay in memory until you enter text. Leaving an untouched or whitespace-only draft discards it. Clearing a previously saved note keeps the record.
- On phones, opening a note adds a history entry. Back returns to the list and preserves the search. Back again clears an active search. From the unfiltered list, Back leaves the app. Android may dismiss the keyboard first.
- On Android installations that support share targets, choose **Share → Keepnote** for text and links. Review the preview and select **Create note** or **Cancel**. Files and images are unsupported.
- After the first authenticated installation, the service worker opens the cached interface immediately and checks for updates in the background. A new profile or an evicted cache still requires an online login. It only caches the shell, manifest and icons. Online authentication errors are never cached as the app.
- Offline access depends on the browser retaining local data. Anyone with access to an unlocked browser profile can read and edit local notes online or offline, even after a Cloudflare session expires. Use a device lock and avoid shared profiles. Wait for **Synced** before clearing any site data.

## Local storage

On first use, Keepnote imports notes from the original browser’s `localStorage` into the `keepnote` IndexedDB database. Open the same file in the same browser profile for migration. Existing IDs and edit times are preserved. Imported notes use their last edit time as their creation time. The old data stays untouched and becomes stale after migration.

Each save updates the `notes` and `outbox` stores in one transaction. The outbox holds the latest pending version per note, including imported and sample notes. Deletes set `deletedAt` and retain the text so other devices can receive the deletion. Undo clears that timestamp. The hosted app removes each outbox entry after confirming that revision in D1.

When the page is hidden or closed, Keepnote also tries to save unfinished writes in `localStorage` for recovery on the next launch. Wait for “Saved locally” before closing. Use one tab per device for the most predictable editing experience.

### Local persistence smoke test

1. Open the HTML file offline. Create a note, type a distinctive phrase, and switch notes immediately. Search for the phrase and pin the result.
2. Delete the note and undo. Reload immediately after another edit. Check the text and pin state.
3. Delete a different note and restart the browser offline. Verify the deleted note stays hidden and the edited note is still searchable.
4. In browser developer tools, inspect IndexedDB. Check that each outbox entry matches its note’s ID and version, including the deleted record with a non-null deletion timestamp.

## Features and requirements

| Area | Prototype behavior |
| --- | --- |
| Writing | Create, read, edit and delete plain-text notes. New notes focus the body. An empty title uses up to 50 characters from the first nonblank line. Type a custom title to override it, or clear the title to resume automatic naming. Press Enter in the title to move to the body. |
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

## Worker and D1

The Worker bundles the same HTML file and authenticates every route. The standalone file remains available for local testing. A hosted origin has its own IndexedDB database and cannot import the file origin’s notes automatically. Existing notes on the hosted origin are queued for upload on the first launch after upgrading. New hosted profiles start empty and pull the cloud collection.

### Background sync

The editor opens from IndexedDB first. The hosted app checks D1 on launch, after local commits, on reconnect, when returning to the tab and about every 30 seconds while visible. New and upgraded profiles download the current collection once, in pages of 16 notes. Subsequent requests fetch only notes changed since the last checkpoint, including pins and deletions. An unchanged poll returns an empty list. Searches stay local.

D1 triggers update a sequence number on every accepted write. The change index keeps one entry per note, so multiple edits between polls produce one latest record. The sequence is independent of device clocks. Each page and its checkpoint commit together in IndexedDB. If a page overlaps unsaved typing, the checkpoint waits for a retry. Upload acknowledgements never advance the download checkpoint, so writes from other devices cannot be skipped.

Check the sidebar footer for cloud status. Click it to retry or choose **Sign in again** to renew an expired session in a new tab. The login link always uses the network. Return to the editor to resume sync. Local saves continue while signed out. After initial setup, the hosted app can also start offline.

- The local `sync` store tracks each last known server version and attempted upload. A lost response can be matched on retry. Acknowledging an older upload leaves newer edits queued.
- If two devices edit a note independently, the cloud version keeps its ID. Local edits become a new note marked **(conflict copy)**. Review both and delete the unwanted copy. Untouched duplicate sample notes from old profiles defer to the cloud.
- If a cloud deletion conflicts with a local edit, the original stays deleted and the edit becomes a copy. A stale local deletion leaves the newer cloud edit intact.
- Sync propagates deletions. Use Backups to recover an earlier version.

### Backups and recovery

The Worker takes a full snapshot of D1 daily at **03:00 UTC**. The hosted sidebar’s **Backups** dialog lists snapshots in local time. Wait for **Synced** and choose **Back up now** to save and verify a manual snapshot. Offline changes still queued on another device are excluded.

1. Choose a snapshot and preview the note. Deleted records are labeled and can be recovered individually.
2. Choose **Restore copy** for one note or **Restore active notes** for all notes that were active at that time. Confirm the number of copies.
3. Each copy gets a new ID and keeps its text, pin state and timestamps. Existing notes stay intact. Wait for **Synced** before checking another device. Repeating a restore creates duplicates.

The private bucket holds dated JSON objects under `snapshots/` with a format identifier, UTC creation time and all note records including tombstones. The Worker checks the stored SHA-256 checksum before serving a snapshot. All backup routes require owner authentication. There is no public bucket URL or app deletion route. No expiration rule is configured, so storage grows over time and deleted text remains recoverable. Check the latest timestamp in Backups and Worker scheduled invocation logs periodically. This is a small-collection design that reads a complete snapshot into memory.

### Verify locally

Use Node.js 24 or newer and npm. Run `npm ci`, then `npm test`. The tests sign temporary tokens, mock the Access public key endpoint and exercise the migration and API against isolated local D1. Set `CHROME_PATH` to your Chrome executable when running `npm test` to include browser sync tests. These use isolated profiles and intercepted requests routed through the API handler and local D1 and R2, including individual and bulk recovery. Run `npx wrangler deploy --dry-run --config wrangler.example.toml` to check the bundle. No account is needed for these checks.

### Configure a deployment

1. Run `npx wrangler login` and `npx wrangler d1 create keepnote`. Copy `wrangler.example.toml` to the Git-ignored `wrangler.toml`. Enable R2, run `npx wrangler r2 bucket create keepnote-backups` and keep the bucket private. Set the database ID and a dedicated hostname in your Cloudflare zone.
2. In Cloudflare Zero Trust, create a self-hosted Access application covering the entire hostname, including the API. Allow only your email address. Set `ACCESS_TEAM` to the team slug before `.cloudflareaccess.com` and `ACCESS_AUD` to the application audience tag. See [Cloudflare Access token validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).
   For fewer login prompts on trusted devices, set this application’s session duration to one month and let the owner policy inherit it. The global session setting affects other applications too.
3. Run `npx wrangler d1 migrations apply keepnote --remote`, then `npx wrangler deploy`. Run `npx wrangler secret put OWNER_EMAIL` and enter the same allowed email. The Worker rejects requests until all three settings are present. Preview and workers.dev URLs are disabled.
4. Verify that signed-out visitors cannot read the app or API. Sign in as the owner and open `/api/notes` to verify the database connection. A new database returns an empty notes array. Access protects network requests. Anyone with access to the browser profile may still read local data.

### API contract

- `GET /api/notes?since=0` begins incremental sync. Use the returned `cursor` for the next request. Continue while `more` is true. Apply migration 0002 before deploying the updated Worker.
- `GET /api/notes` returns a JSON object with a `notes` array including deleted records.
- `PUT /api/notes/{id}` accepts JSON containing `id`, `title`, `body`, `pinned`, `created`, `edited`, `deletedAt` and `version`. Use milliseconds since epoch and a null deletion time for active notes. Send the full note with a deletion time to delete it. The combined title and body limit is 1,000,000 UTF-8 bytes.
- Send version 0 to create or the last observed **server version** to update. A successful write returns the stored note with its new version. A stale write returns HTTP 409. The next sync fetches the cloud revision before retrying.

## Local-first architecture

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
| Browser | Render the list and editor, search the local collection and keep pending changes across reloads. IndexedDB stores notes and pending revisions. |
| Cloudflare Worker | Serve the frontend and handle authenticated reads and writes in one deployment. Run scheduled backups in the same Worker. |
| D1 | Store the synchronized copy of each note. Local search covers the primary use case. Any future D1 full-text search must preserve partial-word matches such as `yot` in `Kyoto`. |
| R2 | Keep dated snapshots in a private bucket. The format is JSON containing note text and metadata so restoration can rebuild any search index. |
| Access control | Restrict both the deployed app and API to the owner. Cloudflare Access checks an email allowlist. The Worker verifies the signed token, issuer, audience, expiration and owner email. |

### Sync and recovery requirements

1. Save each change locally before attempting a network write. Keep enough information to retry failed changes after a restart.
2. When connected, send pending edits and retrieve changes from other devices. Keep local save status distinct from cloud sync status.
3. Synchronize pin changes and deletions along with note text. Prevent stale copies from silently overwriting newer edits or bringing deleted notes back.
4. Keep backups separate from sync so an accidental deletion can be recovered. Test restoring a snapshot before relying on it.

The proposed note record includes a stable ID, optional title, body, pin state, creation and modification times, a version for detecting conflicts and a deletion timestamp for propagating deletes.

### Decisions still open

- Whether to expire old snapshots and add a longer-lived trash view.

## Before using real notes

Verify that edits survive an offline reload, sync resumes after reconnection, unauthorized requests cannot read or change notes, and a backup restores note contents and pin state. The public source repository should contain only code, documentation and sample data. Keep personal notes, credentials and backup files out of Git.
