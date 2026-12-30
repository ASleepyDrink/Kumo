# Kumo

Read manga and watch anime on your PC with Mihon and Aniyomi extensions, in a dark, streaming-style app. Phones and tablets can connect to it with the Android app.

Kumo comes with no sources or content. You add the extension repositories you want yourself.

## What it does

- Runs Mihon (manga) and Aniyomi (anime) extensions on Windows
- Plays your own video files, including ones with Blu-ray picture subtitles
- Continue watching and reading, library statuses, batch marking, progress reset
- Titles, descriptions and artwork from AniList, heavily cached; episode thumbnails from ani.zip
- Shares to phones and tablets with a password; the progress is the same everywhere

## Run it

You need Windows, [Node.js](https://nodejs.org), a JDK (21 or newer), Python, and Git Bash. Your own video files also need FFmpeg.

In Git Bash:

```bash
bash setup.sh        # downloads the engine and compiler (about 270 MB) and npm packages
npm run engine       # builds the engine
npm start            # builds the interface and opens Kumo
```

The scripts look for Java in `JAVA_HOME`, then in `C:\Program Files\Java\jdk-22`.

## Phones and tablets

Turn on sharing in Kumo's settings and choose a password. Install `ui/public/kumo.apk` on the Android device, then enter the address Kumo shows and the password. Kumo must be open on the PC. Over plain http the connection isn't encrypted, so keep it to your home network or put https in front.

`bash android/build.sh` rebuilds the app (Android SDK 36). It makes its own signing key in `android/signing`, which is deliberately not in this repository. An app signed with a different key can't update one that is already installed.

## Layout

| Folder | What's in it |
| --- | --- |
| `app/` | The Electron window |
| `ui/` | The interface (React, Vite) |
| `engine/src/` | Kumo's engine: anime extensions, library, video, sharing |
| `engine/aniyomi-api/` | The extension interface from Aniyomi |
| `engine/android-patches/` | Changed Android stand-ins from Suwayomi |
| `android/` | The Android app |

## Credits and licences

Kumo is MPL-2.0. It builds on [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server) (MPL-2.0), [Aniyomi](https://github.com/aniyomiorg/aniyomi) (Apache-2.0, see `engine/aniyomi-api/LICENSE`) and [NanoHTTPD](https://github.com/NanoHttpd/nanohttpd) (BSD). It isn't affiliated with Mihon, Aniyomi, Suwayomi or AniList.
