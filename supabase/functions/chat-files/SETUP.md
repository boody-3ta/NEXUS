# chat-files setup

The chat file sharing service. It checks that the caller is signed in and is a member of the room, then gives the browser a short-lived upload permission or a one-hour download link for the private Backblaze B2 bucket `nexus-files-boody2026`. Files are limited to 30 MB. The bucket key never reaches the browser.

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

In the bucket settings on Backblaze, add a CORS rule that allows the origin `https://boody-3ta.github.io` with the operation `b2_upload_file` and all headers. Without it, the browser cannot upload to the bucket.

## 4. Database

The chat `messages` table must have the columns `file_path` (text), `file_name` (text) and `file_size` (integer), and `kind` must accept the value `file`. This was not checked from the sandbox.

## Notes

- Files uploaded with the earlier Supabase storage version are not reachable through this function.
- Each upload permission is issued for one file. Backblaze limits such permissions to 24 hours and they cover the bucket, so keep the upload count in mind if the chat is ever opened to strangers.
- Download links expire after one hour; the browser asks again after 50 minutes.
- Browser side: `assets/js/chat.js` (cache version `chat.js?v=10` in `index.html`).
