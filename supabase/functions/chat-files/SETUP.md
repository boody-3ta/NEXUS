# chat-files setup

The chat file sharing service. It checks that the caller is signed in and is a member of the room, then gives the browser a short-lived upload permission or a one-hour download link for the private Backblaze B2 bucket `nexus-files-boody2026`. Files are limited to 800 MB. Files up to 50 MB are stored in a private Supabase storage bucket `nexus-chat-small` (created by the function on first use, with a 50 MB limit); larger files go to the Backblaze bucket. The bucket key never reaches the browser.

## 1. Secrets in Supabase

Add these two Edge Function secrets in the Supabase dashboard (Edge Functions, then Secrets) or with `supabase secrets set`. The names must match exactly:

- `B2_KEY_ID` = the key ID of the Backblaze application key
- `B2_APPLICATION_KEY` = the key secret

Never paste the values into the repository, a file, or a chat.

The key must allow reading, writing and sharing files on that bucket only. Sharing is needed for download links.

## 2. Deploy

`supabase functions deploy chat-files`

Keep JWT verification on (the default). The function also checks the user itself.

## 3. Backblaze bucket CORS rule

In the bucket settings on Backblaze, add a CORS rule with these settings:

- Allowed origin: `https://boody-3ta.github.io`
- Allowed operation: `b2_upload_file`
- Allowed headers, listed one by one: `authorization`, `content-type`, `x-bz-file-name`, `x-bz-content-sha1`

Do not use the "all headers" option (`*`) for this rule. A browser does not treat `*` as covering `authorization`, so uploads of files over 50 MB fail until the four headers are listed. Without this rule the browser cannot upload to the bucket, and the chat shows "the file could not reach storage".

## 4. Database

The chat `messages` table must have the columns `file_path` (text), `file_name` (text) and `file_size` (integer), and `kind` must accept the value `file`. This was not checked from the sandbox.

## Notes

- Space per store: 1 GB for the Supabase bucket and 10 GB for the Backblaze bucket (`supabaseCapBytes` and `b2CapBytes` in `config.ts`). When a new file does not fit, the oldest files are removed first: the sender's own oldest file in that room if they have one, otherwise the oldest file on the site. The first upload request only lists the files that would go; the browser shows a notice and then repeats the request with that same list, so nothing is removed without that second step; the removed file's message stays in the chat as "File removed".
- The 50 MB limit is set when the Supabase bucket is first created. If the bucket already exists, change its limit in the Supabase dashboard too.

- Files uploaded with the earlier Supabase storage version are not reachable through this function.
- Each upload permission is issued for one file. Backblaze limits such permissions to 24 hours and they cover the bucket, so keep the upload count in mind if the chat is ever opened to strangers.
- Download links expire after one hour; the browser asks again after 50 minutes.
- Browser side: `assets/js/chat.js` (cache version `chat.js?v=14` in `index.html`).
