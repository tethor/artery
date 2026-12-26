# HLS / live streams

Artery records HLS (`.m3u8`) streams itself. Pass the playlist URL to `--add`, the UI, the extension popup or `POST /v1/add`:

```bash
curl -s -X POST http://127.0.0.1:17890/v1/add \
  -H "X-Artery-Token: <token>" -H "Content-Type: application/json" \
  -d '{"url":"https://cdn.example/live/index.m3u8","dir":"C:\\Downloads\\Artery"}'
```

- **Detection:** URL path ending in `.m3u8` (query/fragment ignored) or a probe response whose `Content-Type` is `application/vnd.apple.mpegurl`, `application/x-mpegurl` or `audio/mpegurl`.
- **Master playlists:** the highest-`BANDWIDTH` `#EXT-X-STREAM-INF` variant is used (first on ties). A default `AUDIO` rendition (`#EXT-X-MEDIA:TYPE=AUDIO,DEFAULT=YES`) is downloaded as a second file next to the video (`<stem>.audio.m4a` when it has an `#EXT-X-MAP`, else `<stem>.audio.aac`); other renditions (subtitles, alternate audio) are ignored.
- **Media playlists:** segments are downloaded in parallel (up to the job's `connections`, subject to `max_concurrent` and the global speed limit) into `<path>.hls/seg_N.part`, then concatenated in playlist order into the output file. `#EXT-X-MAP` init segments are prepended (fMP4 → `.mp4`); without a map the output is MPEG-TS (`.ts`). `#EXT-X-BYTERANGE` segments are fetched with `Range`.
- **Output naming:** the playlist URL (`index.m3u8` → `index.mp4`/`index.ts`), with the usual collision suffixing (`index (1).ts`).
- **Live playlists** (no `#EXT-X-ENDLIST`): the playlist is re-fetched every `min(target/2, 3 s)` and new segments are downloaded as they appear, until `#EXT-X-ENDLIST` (then the job completes), the job is cancelled (segments recorded so far are concatenated and kept; status `Cancelled`) or a 6 hour cap is reached. Recording a live stream is cancelable with `POST /v1/cancel {"id":<n>}` (or Pause/Cancel in the UI).
- **Not supported:** encrypted playlists (`#EXT-X-KEY:METHOD=AES-128` / `SAMPLE-AES` fail with `encrypted HLS (METHOD=…) is not supported`), re-encoding/muxing, and `#EXT-X-DISCONTINUITY` remuxing (segments are concatenated as-is).
- **Resume and verification:** HLS jobs are not resumable; resuming restarts the stream from the first segment. While recording, `total` stays `0` (unknown) and becomes the final byte count on completion. SHA-256 verification is skipped for HLS jobs.
- **UI and extension:** the New download dialog shows an “HLS stream — recorded segment by segment (VOD or live)” hint for `.m3u8` URLs, and the extension's link collector labels `.m3u8` links **HLS**.
