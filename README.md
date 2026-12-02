# family-hub
A web app for a small home server with filesharing, media streaming, and planning functionalities

## How to use

The project is at an early stage: you can log in, browse folders, view common kinds of files and download them. The music page is a placeholder. The plan is in [`docs/plan.md`](docs/plan.md). To run it on a home server, see [Running with Docker](#running-with-docker).

It's an npm workspace with three packages, all in TypeScript: `web/` (React, MUI, Vite), `server/` (Fastify) and `shared/` (API schemas and types used by both).

### Setup

You need Node.js 24.7 or newer, with npm: passwords are hashed with the Argon2 built into it. Listing folders and sending files need Linux. Thumbnails, and the tests, need libvips' command line tools, `vips` and `vipsheader`: the `libvips-tools` package on Debian and Ubuntu, or `libvips` on Arch. Without them the app still runs, but pictures keep their icons. `vips --version` shows whether they're installed. The tests have passed with versions 8.16.1 (Debian 13, as in the app's image) and 8.18.7.

From the repository root:

```sh
npm install
npm run dev
```

This builds `shared/`, starts the web app and API, and reloads them when you change the code:

- Web app: http://localhost:5173
- API: http://localhost:3000 (try `/api/health`)

The Vite dev server forwards `/api` requests to the API.

### Configuration

The API reads these environment variables. In development they come from [`server/dev.env`](server/dev.env), which uses the gitignored folders `.dev-data/` and `.app-data/`. Create `.dev-data/` yourself before the first start.

| Variable | Meaning | Default |
|---|---|---|
| `DATA_DIR` | The family's files. Must already exist | required |
| `APP_DIR` | The app's own storage: the database and saved thumbnails. Must be outside `DATA_DIR` | required |
| `WEB_DIR` | The built web app, `web/dist`, for the API to serve. Everything in it is public. Must not overlap `DATA_DIR` or `APP_DIR` (see [Serving the built web app](#serving-the-built-web-app)) | none: API only |
| `DATA_MARKER` | The name of a file at the top of `DATA_DIR` that shows the data disk is mounted (see [When the data disk is missing](#when-the-data-disk-is-missing)) | none: not checked |
| `HOST` | Address the API listens on | `127.0.0.1` |
| `PORT` | Port the API listens on. The dev proxy expects `3000` | `3000` |
| `TRUST_PROXY` | IP addresses or ranges, separated by commas, of proxies whose `X-Forwarded-*` headers are believed | none |

Set `TRUST_PROXY` only to the address of a proxy in front of the API, and never to a range that covers every address: any sender in the range can fake its address, and so get around the login limit. Behind an HTTPS proxy it's required, because otherwise the `Origin` check refuses every login. Development doesn't need it.

### Accounts

There's no sign-up page. Accounts are created, and passwords reset, with a command:

```sh
npm run user -- create alice
npm run user -- reset-password alice
```

- Create the folder `people/<username>` in `DATA_DIR` before creating the account.
- A username is 1–32 characters: a lowercase letter, then lowercase letters, digits, `_` or `-`. Use the same name as in Navidrome.
- A password is 12–128 characters. The command asks for it twice without showing it, so it needs an interactive terminal.
- Resetting a password ends all of that user's sessions.
- Passwords are hashed with Node's own Argon2id and saved as `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`. A saved hash says how much memory and work to use, so only the settings listed in `server/src/modules/identity/passwords.ts` are accepted. To strengthen them, add the new ones there and keep the old ones, or existing accounts stop working.
- If a saved hash isn't in that form, logging in to the account gets a general error, and the API's log says `A saved password hash isn't in a form the app accepts`. Resetting the password fixes it.

The command uses the same settings and database as the API, and the API can stay running. In development the settings come from `server/dev.env`. The compiled version is `server/dist/cli/user.js`, which reads the environment variables above.

### Login API

| Request | Success | Failure |
|---|---|---|
| `POST /api/auth/login` with JSON `{ "username", "password" }` | `200 { "username" }` and a session cookie | `401` for a wrong username or password |
| `GET /api/auth/me` | `200 { "username" }` | `401` if not logged in |
| `POST /api/auth/logout` | `204`, also when not logged in | |

A session lasts 30 days from login, and using it doesn't extend it. The cookie is `HttpOnly` and `SameSite=Strict`. It's marked `Secure` when the API knows the request used HTTPS, which behind a proxy requires `TRUST_PROXY`.

**Login limits:** within 15 minutes, 10 failed logins are allowed per client address and 30 per username. After that, logins get `429` with a `Retry-After` header, even with the right password. Existing sessions keep working. IPv6 addresses that share their first 64 bits count as one. The counts are kept in memory, so restarting the API clears them.

**`Origin` check:** every request except `GET`, `HEAD` and `OPTIONS` must have an `Origin` header that matches the address it was sent to, or it gets `403`. Browsers add the header themselves. With other tools, add it yourself, for example `curl -X POST -H 'Origin: http://localhost:3000' http://localhost:3000/api/auth/logout`.

**Sessions are required by default:** a request without a valid session gets `401`, including one to an unknown URL. The exceptions are the health check, login, logout and, with `WEB_DIR`, the web app's own pages and files. A new route is protected automatically. To make one public, declare it with `config: { public: true }` and add it to the list in `session-guard.test.ts`. A protected route gets the logged-in user from `currentUser(request)`. This checks who someone is. What they may open is decided separately, by `can()`.

On the server, other devices reach the app through HTTPS from Caddy (see [HTTPS under your own domain](#https-under-your-own-domain)). Don't publish the app's own port to them.

### Files API

`POST /api/files/list` with JSON `{ "root", "path" }` lists one folder. `root` is `home`, your own folder under `people/`, or `shared`. `path` is the folder inside it, with `/` between names, and `""` for the root itself. It's a `POST` so that paths don't end up in the request logs.

```json
{ "entries": [
  { "name": "2025", "kind": "folder", "modified": "2026-03-01T10:00:00.000Z" },
  { "name": "cat.jpg", "kind": "file", "size": 48213, "modified": "2026-02-11T18:30:00.000Z", "view": "image",
    "thumbnail": "/api/thumbnails/Xb3kQ9_vT2mLpR8a?v=1f-11v-abc123-abc123" }
] }
```

- The entries are in no particular order. Only files have a size, in bytes.
- A file that the browser may show has `view`: `image`, `video`, `audio`, `pdf` or `text`. Others have none. It comes from the same list that decides how the file is sent.
- A picture that gets a thumbnail has `thumbnail`, its address (see Thumbnails below). Listing a folder creates the link IDs that these addresses need.
- Names starting with a dot, symlinks, other special files and names that aren't valid UTF-8 are left out. For the last, the API logs how many.
- A path that's refused for any reason, or that leads to a file, gets the same `404 {"message":"Not found"}`.
- An unexpected error gets `500` with a general message. The details, which can include paths on disk, are only in the server's log. This applies to every route.

To try it, log in at http://localhost:5173 and run this in the browser's console:

```js
await (await fetch('/api/files/list', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ root: 'shared', path: '' }),
})).json();
```

### File links and downloads

To get a file, first ask for its link: `POST /api/files/link` with JSON `{ "root", "path" }`, as for a listing. The answer is `{ "url": "/api/files/content/<16 characters>" }`. `GET` or `HEAD` that URL for the file.

- The URL doesn't show the path. The same person and file always get the same link, also after a restart. It's saved in the database.
- A link gives no access by itself. It needs a session, it only works for the person who made it, and the path and permission are checked again every time.
- It stands for a place: it stops working if the file is renamed or removed, and it gives a new file that's put there.
- Only the types below open in the browser. Everything else is sent as a download.
- Add `?download` to the URL to download a file that would otherwise open. It's a download whenever `download` is in the query, whatever its value. A request can't make a file open.
- Both ways, the answer carries the file's name, so it's saved under it (RFC 6266). Only the file's own name is sent, never its folders. Browsers may change characters that can't be used in file names, such as `?` or `:`. In testing, Firefox also replaced `%` with `_`, and read `%C5%91` in a name as `ő`.
- A name longer than 240 bytes is shortened for the browser, keeping its ending. In testing with Brave under automation, longer than 244 bytes didn't download.
- `Range` requests for one part get `206`, or `416` if it's outside the file. Several parts at once get the whole file. Every full or partial answer has an `ETag`, and `If-Range` with it resumes only if the file hasn't changed.
- The session is checked when a request starts. Logging out doesn't stop a download that's already running.

To try it, log in at http://localhost:5173, put a file in `.dev-data/shared/`, and run this in the browser's console with its name:

```js
const { url } = await (await fetch('/api/files/link', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ root: 'shared', path: 'your-file.txt' }),
})).json();
location.assign(url); // opens or downloads it
```

**What the browser may show** goes by the end of the file's name, ignoring capitals. The list is in `server/src/modules/files/file-types.ts`:

| Kind | Endings |
|---|---|
| Images | `jpg` `jpeg` `png` `gif` `webp` `avif` `bmp` |
| Video | `mp4` `m4v` `webm` `mov` `mkv` |
| Audio | `mp3` `m4a` `ogg` `oga` `opus` `wav` `flac` |
| PDF | `pdf` |
| Plain text, as UTF-8 | `txt` `md` `log` `csv` |

- `html`, `svg` and `xml` files can run scripts, so they're downloads, like any type that isn't listed. Nothing in a request, such as `?inline`, changes this.
- The browser is told not to guess a type from the contents. A file that isn't what its name says shows as broken. Old text files in another encoding than UTF-8 may show wrong accented letters.
- A file that's shown can't run scripts: it gets `Content-Security-Policy: default-src 'none'; sandbox`. Images also get `style-src 'unsafe-inline'`, without which Chrome doesn't center them. Video and audio also get `media-src 'self'` and `allow-same-origin`, without which Chrome's player can't load them.
- Not every video or song plays everywhere. In testing, opening `wav` by its link in Firefox, and `mov` in Brave, downloaded the file, although both play inside a page.

### Logging in with the web app

Create an account (see [Accounts](#accounts)), then open http://localhost:5173. Every page leads to the login page until you're logged in, and then back to the page you asked for. **Log out** is in the header. If the server doesn't confirm a logout, you stay logged in and the app says so.

The pages only notice that a session has ended when they're loaded again, for example after logging out in another tab.

**Changing how the login page looks:** edit `web/src/features/identity/LoginPage.tsx`, whose comments explain how, with examples. Its behaviour is in `useLoginForm.ts` next to it. Colors and fonts for the whole app are in `web/src/app/theme.ts`.

### Browsing files

The **Files** page has a tab for your own folder and one for `shared`. Click a folder to open it, and use the breadcrumbs or the browser's Back button to go up. The address stays `/files`, so there are no bookmarks or links to a folder, and a folder can't be opened in a new tab. Back, Forward and reload do work.

- Sort by name, size or date. Folders come first, and the choice is remembered on that device.
- Wide screens show sizes and dates in columns, with a download button on each file. Phones show only names: the **⋮** button on a row opens its details, with **Download** for a file. The phone look is used in windows narrower than 700px, and on touch phones held sideways.
- Downloading keeps you on the page, and the browser's own list shows how the download goes. Folders can't be downloaded.
- Changes made over Samba show up when you open a folder or press **Refresh**.
- A large folder shows 500 items at a time.

**Changing how it looks:** the tabs, the number of items shown at a time and the text are at the top of `web/src/features/files/FilesPage.tsx`. The list, the phone menu and the download buttons are in `FileList.tsx` next to it, and the rule for what counts as a phone is in `phone.ts`.

### Viewing files

Click or tap a file to view it. The viewer covers the window, with the file's name, **Close** and **Download**. The address stays `/files`, **Back** closes the viewer, and a reload keeps it open.

| File | Viewer |
|---|---|
| Images | `yet-another-react-lightbox`: swipe or use the arrows for the folder's other images, in the order of the list, and zoom. Until a photo has arrived, its thumbnail is shown scaled up |
| Video and audio | Video.js 10. It starts when you press play, and stops when you close it |
| PDF | The browser's viewer, inside the page. On phones, **Open PDF** opens it in a new tab |
| Text | The app's own viewer, reading UTF-8. Only the first 1 MB of a longer file |
| Anything else | A message, and **Download** |

- A file that doesn't load says why: it isn't there any more, or it couldn't be shown. If your session has ended, you get the login page.
- Some `mkv` and `mov` files may play without sound or picture, if their encoding isn't supported. The player doesn't always notice. Subtitles and other movie features come later (see `docs/plan.md`).
- The photo viewer and the player are loaded only when a file first needs them.

**Changing how it looks:** the viewers are in `web/src/features/files/viewer/`, and their comments say what to change where. Text is in `FileViewer.tsx`, and the player's style settings are at the top of `MediaPlayer.tsx`. In a viewer, don't disable a button that can have the focus: a disabled button loses it, and then Escape and the arrow keys may stop working.

### Thumbnails

`jpg`, `jpeg`, `png`, `gif`, `webp` and `avif` files show a small picture in place of the icon. Others, `bmp` included, keep the icon, as does a picture that can't be decoded. The browser asks for them only near the part of the list on screen.

- `GET /api/thumbnails/<id>` takes the same ID as the file's own link. It sends a WebP picture of at most 320 × 320: upright, in the photo's shape, without the photo's details such as where it was taken, and only the first frame of an animation.
- Every request checks the session and the file again, also when the browser only asks whether its copy is still good. The browser may keep copies (`private, no-cache`), so they can stay on a device after logout.
- A thumbnail is made when it's first asked for, two at a time, and saved in `APP_DIR/thumbnails/`. A changed file gets a new one. **The folder can be deleted at any time.** Thumbnails of deleted or renamed files stay in it until then.
- They're made by libvips' command line tools (see Setup), run as separate programs without a shell. The home server's processor is too old for the Node packages that do this, which end the whole API there. A tool that crashes takes only itself down.
- A file is decoded only if its first bytes are those of a JPEG, PNG, GIF, WebP or AVIF **and** the tools name that format's reader for it. This matters because the tools read many more formats, whatever a file is named. The decoders that libvips calls untrusted are also switched off, which by itself would still allow a TIFF.
- The tools get a copy of the checked bytes in a private temporary folder, which is removed afterwards. Never pass them a person's file name: they read text in square brackets at its end as settings.
- A file over 100 MB, a picture over about 268 million pixels, or damaged data gets no thumbnail, and each program is stopped after 20 seconds. The app doesn't limit their memory itself: with Docker, the container does (see [Running with Docker](#running-with-docker)). A picture whose program is stopped for that gets no thumbnail.
- A picture that's refused isn't tried again until the API restarts or the file changes. The log says why: `Couldn't make a thumbnail`. If the tools can't be run, the log says `Thumbnails need the vips tools`, and pictures are tried again later.
- If the API is killed while making a thumbnail, rather than stopped, a copy of that picture can stay in the temporary folder, in a `family-hub-thumbnail-…` folder that only the API's user can open.

On the home server, generated JPEG, PNG and WebP test pictures took 0.65–1.96 seconds each, one at a time. Each `vips` program used up to about 50 MB, except 336 MB for a 50-megapixel progressive JPEG. Two at a time were about twice as fast as one. A 12-megapixel AVIF took 1.2 seconds, and its memory use wasn't measured there. The API itself used about 105 MB there when idle, and had stayed around 250 MB in a test on a development computer.

**Changing how they look:** the size in the list and the corners are at the top of `web/src/features/files/Thumbnail.tsx`. How the server makes them is in `server/src/modules/media/make-thumbnail.ts`; raise `SETTINGS_VERSION` there after a change, so that saved ones are made again. A few test pictures are in `server/src/modules/media/fixtures/`, described in `pictures.fixtures.ts` next to it. Changing the 320 pixels also means changing the web's copy of the number in `viewer/ImageViewer.tsx`: the build fails until it matches.

### Serving the built web app

In development, Vite serves the web app. On the server there's no Vite, so the API serves a build of it when `WEB_DIR` is set. To try that, run this from the repository root, with `npm run dev` stopped, and open http://localhost:3000:

```sh
npm run build
WEB_DIR=../web/dist npm run dev -w server
```

The path is relative to `server/`.

- The build is read into memory at startup. **After building the web app again, restart the API.**
- Anyone can fetch everything in `WEB_DIR` without logging in, and so everything in `web/public/`, which the build copies.
- The API doesn't start if the folder has no `index.html`, or has a symlink, a hidden file, a name with characters other than `A-Z a-z 0-9 . _ -`, or an ending other than `html`, `js`, `css`, `svg`, `woff` and `woff2`. To put another kind of file in the app, such as a `png`, add its type in `server/src/platform/web-app.ts`.
- The page itself is sent at `/`, `/login`, `/files` and `/music`. **A new page in `App.tsx` also goes in `PAGE_PATHS`** in `web-app.ts`; a test fails until it does. Other addresses, such as `/fils`, get the same JSON answer as any unknown URL: `401`, or `404` when logged in.
- Files in `assets/` have a hash in their names, so browsers may keep them for a year. For the others, `index.html` included, they ask again each time.
- No other site or page can show the app in a frame.
- A tab that was open during an update may ask for a file that no longer exists, for example when first opening a viewer. Reloading the page fixes that.

### When the data disk is missing

With `DATA_MARKER` set, the API looks for that file at the top of `DATA_DIR` on every request that needs the family's files. The file is only on the data disk, so it's missing when the disk isn't mounted, even though the folder is still there. Without it:

- The API starts, and logging in works, because accounts are in `APP_DIR`.
- Everything that reads the family's files answers `503 {"message":"The data disk is not available"}`. Without a session, the answer is still `401`.
- `GET /api/data-disk` answers `{ "available": false }`. It needs a session.
- The web app shows only a warning, with **Try again** and **Log out**: no files, music or navigation. The login page looks as usual.
- The API's log says `The data disk is not available`, with the reason.

It checks that the disk is there, **not that it's healthy**: a failing disk can stay mounted and pass. It doesn't replace disk health checks or backups. It also does nothing about Samba and Navidrome. In a test on the home server, with the empty folder locked (see [Preparing the server](#preparing-the-server-once)):

- Samba started, but couldn't be reached from Windows.
- Navidrome didn't start, because Docker couldn't create its missing music folder, and restarting Docker didn't start it.
- After mounting the disk, restart Family Hub and Samba, and start Navidrome: `sudo docker restart family-hub-app-1 samba`, then `sudo docker start navidrome`.

If the disk can't be mounted while the server starts, the server still boots, but Docker and so all its containers start later: after about 94 seconds in a test on the home server, instead of 6. Family Hub and Samba then started, and Navidrome didn't.

Before unmounting the disk on purpose, stop all three: `sudo docker stop family-hub-app-1 navidrome samba`.

A new route that reads the family's files goes in the group in `app.ts` that has the check. A test in `data-disk.test.ts` fails for a protected route that works without the disk, unless it's listed there.

**To change the warning,** edit `TEXT` at the top of `web/src/app/DataDiskGate.tsx`.

### Running with Docker

`Dockerfile` and `compose.yaml` run the app on the home server: as `1000:2000`, with the data folder mounted read-only, and the database and thumbnails in a Docker volume, `family-hub_app-data`, on the system disk. The image includes the web app and the `vips` tools. **The app's own port is only open on the server itself.** Other devices come in through Caddy (below). Two files that aren't in Git have to exist before any `docker compose` command works: `.env` (below) and Caddy's [`caddy.env`](#https-under-your-own-domain).

**Names and addresses in this section are placeholders.** Replace them with your own:

| Placeholder | Stands for |
|---|---|
| `USER` | The server account whose home holds the data folder, `/home/USER/data`. The real folder is `DATA_PATH` in `.env` |
| `SERVER_ADDRESS` | The server's LAN address: `LAN_ADDRESS` in `.env` |
| `SERVER` | The name or address you connect to the server with |
| `alice` | A family member's username |

**For a new server,** you need Git, Docker with Compose, and Tailscale for use away from home. The data disk has to be mounted, with the folders `shared` and `people/<username>` on it, readable by `1000:2000`. Then, in this order:

1. Get the code with Git, and make `.env` in its folder: `cp .env.example .env`, then put your values in it. Git ignores the file.
2. [Prepare the server](#preparing-the-server-once).
3. Set up [HTTPS under your own domain](#https-under-your-own-domain).
4. [Start the app](#starting-and-updating) and create the accounts.
5. Set up [access away from home](#using-the-same-address-away-from-home).
6. Reboot the server, and check that the app still loads.

#### Preparing the server (once)

**1. Lock the empty folder under the disk.** While the disk is missing, `/home/USER/data` is an ordinary folder on the system disk, where Samba or another program could save files. They'd be hidden once the disk is mounted. Locking that folder prevents it. A second view of the system disk reaches it while the data disk stays mounted:

```sh
findmnt -no TARGET -T /home/USER    # must print /
sudo mkdir /mnt/rootview && sudo mount --bind --make-private / /mnt/rootview
sudo ls -lA /mnt/rootview/home/USER/data
```

Continue only if that folder is empty: the lock doesn't reach inside folders that are already there. If it isn't, don't delete anything before knowing what it is.

```sh
sudo chattr +i /mnt/rootview/home/USER/data
sudo lsattr -d /mnt/rootview/home/USER/data    # includes "i"
sudo touch /mnt/rootview/home/USER/data/test   # must fail: "Operation not permitted"
sudo lsattr -d /home/USER/data                 # the data disk: no "i"
sudo umount /mnt/rootview && sudo rmdir /mnt/rootview
```

**Never run `chattr` on `/home/USER/data` while the disk is mounted:** that's the disk's own top folder. To undo the lock, use `chattr -i` on the same `/mnt/rootview` path.

**2. Create the marker on the data disk.** The first command stops this from creating it anywhere else:

```sh
mountpoint /home/USER/data && sudo touch /home/USER/data/.family-hub-disk
```

**3. Make Docker wait for the mount.** Without this, Docker may start before a slow disk is mounted, and the app would show the warning until restarted. In the copied file, put in the unit name of your data folder; the file says how to get it. It takes effect from the next start of the server:

```sh
sudo mkdir -p /etc/systemd/system/docker.service.d
sudo cp deploy/wait-for-data-disk.conf /etc/systemd/system/docker.service.d/
sudo nano /etc/systemd/system/docker.service.d/wait-for-data-disk.conf   # the unit name
sudo systemctl daemon-reload
systemctl show docker.service -p After | grep -o home-USER-data.mount
```

#### Starting and updating

Get the code with Git, and run these in its folder. Leave out `sudo` if your user may use Docker.

```sh
sudo docker compose up -d --build                                     # first start, and after `git pull`
sudo docker compose exec app node server/dist/cli/user.js create alice  # an account
sudo docker compose logs -f app                                       # the log
sudo docker compose restart                                           # after mounting the data disk again
sudo docker compose stop                                              # before working on the data disk
```

**After mounting or unmounting the data disk, restart the app.** A running container keeps seeing what was there when it started. If the disk was there, unmounting it goes unnoticed, and the app may go on using it, so stop the app first. Mount propagation (`rslave`) would show a disk mounted later, but writable, so it isn't used.

To use the app's own port from your computer, without Caddy, open an SSH tunnel: leave it running, and open http://localhost:3000:

```sh
ssh -L 3000:127.0.0.1:3000 USER@SERVER
```

**Stopping,** also for a restart or an update, takes up to about 5 seconds. Requests that are under way get that long to finish, and then their connections are closed: an unfinished download is cut off. A thumbnail that's already being made isn't interrupted, so a stuck one could keep the app running until Docker, after its 10 seconds, kills it. This is in `server/src/platform/stop-app.ts`. If you give requests longer, also set `stop_grace_period` in `compose.yaml` to well above that.

The app's container may use up to 1.5 GB of memory, the `vips` programs included, with no swap on top. This keeps a huge picture from taking the server's memory. When the limit is reached, Linux stops a process in the container, usually the biggest, which is expected to be the `vips` program with that picture: it then gets no thumbnail until the app restarts or the file changes. If the app itself were stopped, Docker would start it again. After an update, `sudo docker stats --no-stream` should show `1.5GiB` as the app's limit.

The app's network has fixed addresses. After a change to the network's settings in `compose.yaml`, Docker has to make the network again:

```sh
sudo docker compose down && sudo docker compose up -d --build    # never add --volumes
```

The log is kept in up to three files of about 10 MB each, and the oldest is deleted when a new one is needed. It goes with the container, so it starts empty when an update recreates it.

Don't remove the volume: `docker compose down --volumes` deletes the accounts. `APP_PORT` in `.env` can change the app's own port from 3000.

#### HTTPS under your own domain

Caddy, a second container, gets the app a certificate for your own name and passes requests on to it. It proves that the domain is yours by adding a DNS record (DNS-01), so nothing has to be reachable from the internet. It needs:

- The domain's DNS at Cloudflare, with an `A` record for the app's name that points to the server's LAN address, **DNS only**, without Cloudflare's proxy.
- That address reserved for the server in the router. Put it in `.env` as `LAN_ADDRESS`. Caddy listens only there, not on the server's other addresses, IPv6 included.
- Permission to use that address before the server has it (below).
- A Cloudflare API token with the permissions **Zone: Read** and **DNS: Edit**, for that one domain.
- The file `caddy.env` in the repository's folder on the server. Copy the example, which explains each line. Git ignores the file.

After a reboot, Docker may start Caddy before the router has given the server its address. Caddy then showed as running, but had no network and no ports. This setting lets it use the address early. Run it once on the server:

```sh
echo 'net.ipv4.ip_nonlocal_bind=1' | sudo tee /etc/sysctl.d/90-family-hub.conf
echo 1 | sudo tee /proc/sys/net/ipv4/ip_nonlocal_bind
```

It applies to every program on the server: one set to a wrong IPv4 address may start without an error and receive nothing. To undo it, delete the file and write `0` the same way. `compose.yaml` also gives Caddy its own DNS servers, because a container that starts without a network has none from the server.

Then make `caddy.env` and build:

```sh
install -m 600 deploy/caddy/caddy.env.example caddy.env
nano caddy.env
sudo docker compose build
sudo docker run --rm --network none --env-file caddy.env family-hub-caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

**Keep the token private.** Don't paste the output of `docker compose config`, which includes it. If Caddy says the token appears invalid, its message includes the whole value.

Start with the example's `ACME_DIRECTORY`, Let's Encrypt's test service. Browsers don't trust its certificates, so don't log in through them. When Caddy has got one, change `ACME_DIRECTORY` to `https://acme-v02.api.letsencrypt.org/directory` and run `sudo docker compose up -d`. `sudo docker compose logs caddy` shows how it goes. The certificate puts the app's full name in a public log.

Caddy replaces any `X-Forwarded-*` headers that a device sends. `compose.yaml` gives it a fixed address, `172.16.30.2`, the only one in `TRUST_PROXY`. Devices behind a router that hides their addresses look like one device to the app, and then share the login limit.

The certificates are in the volume `family-hub_caddy-data`. After changing `deploy/caddy/Caddyfile`, build again: `sudo docker compose up -d --build`.

#### If the app doesn't load after a reboot

- `ip -4 -brief addr` on the server should show its LAN address. An address starting with `169.254` means the router gave it none. This happened once, and restarting the router fixed it; the cause isn't known.
- `sudo docker port family-hub-caddy-1` should list ports 80 and 443. If it lists nothing although the container is running, replace the container: `sudo docker compose up -d --force-recreate caddy`.
- With the cable unplugged during a reboot, and plugged in a few minutes later, both should still work. It's a way to test this after changing the setup.

#### Using the same address away from home

The app's name points to the server's LAN address. A Tailscale subnet route for that one address lets devices with Tailscale on reach it from anywhere. On the server, which needs IPv4 forwarding (`cat /proc/sys/net/ipv4/ip_forward` prints `1`):

```sh
sudo tailscale set --advertise-routes=SERVER_ADDRESS/32
sudo tailscale set --snat-subnet-routes=false
```

Then approve the route in Tailscale's admin console: **Machines**, the server, **Edit route settings**. Disabling key expiry for the server there keeps it from dropping off the tailnet when its key expires, but then a lost or stolen server has to be removed by hand.

- **Keep SNAT off.** With it on, the app saw everyone on the route as the Docker gateway, `172.16.30.1`, so they shared the login limit. Without it, it sees each device's Tailscale address. This works because the route only leads to the server itself. A route to other devices would also need them to know the way back.
- Linux devices have to accept routes: `sudo tailscale set --accept-routes`. Android, iOS, macOS and Windows do by default.
- A device with Tailscale on may use the route at home too, for everything it sends to that address, such as Samba.
- Without Tailscale, the address only works at home.

#### Tailscale Serve, another way in

The setup above doesn't use `tailscale serve`; it was used before Caddy. Run on the server, it gives devices on the tailnet a second HTTPS address, `https://<machine>.<tailnet>.ts.net`, and passes their requests to the app's port. People still log in to the app.

First, enable MagicDNS and **HTTPS Certificates** on the DNS page of Tailscale's admin console. The certificate puts the machine's and the tailnet's name in a public log, so rename them first if they shouldn't be public. Then, on the server:

```sh
sudo tailscale serve --bg http://127.0.0.1:3000
sudo tailscale serve status        # should say "tailnet only"
sudo tailscale serve --https=443 off    # turns it off
```

`--bg` keeps it on after a restart of the server. Don't use `tailscale funnel`, which would open the app to the internet. If you change `APP_PORT`, use that port here.

For login to work, the app has to believe the headers that say the request used HTTPS. Add the gateway of the app's network to `TRUST_PROXY` in `compose.yaml`, so that it reads `172.16.30.1,172.16.30.2`, and run `sudo docker compose up -d`. The gateway is the address the app sees for what `tailscale serve` sends. The app then sees each device's own Tailscale address, so the login limit counts devices separately. Other programs on the server that use the port come from the gateway too, so they could fake their address. Remove it again after turning Serve off.

### Other commands

Run these from the repository root:

| Command | What it does |
|---|---|
| `npm run dev -w web` | Start only the web app |
| `npm run dev -w server` | Start only the API (build `shared` first) |
| `npm run build` | Build everything: `shared`, then the API and web app |
| `npm run build -w shared` | Compile the shared schemas into `shared/dist/` |
| `npm test` | Run the server tests |
| `npm run typecheck -w server` | Type-check the server and its tests (build `shared` first) |
| `npm start -w server` | Run the compiled API (build first and set the variables above) |
| `npm run lint` | Check formatting with Prettier, then lint with ESLint |
| `npm run format` | Format the code with Prettier |
| `npm run preview -w web` | Preview the built web app |

More notes are in [`docs/`](docs/), in Hungarian except the plan and the research notes.
