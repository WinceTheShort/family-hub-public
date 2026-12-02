# Week 3

## Notes

### Remote access solution

Több lehetőség is van a weboldal eléréséhez, különböző előnyökkel és hátrányokkal.

#### Felfedés az interneten

Előnye, hogy semmilyen plusz szoftvert, vagy szolgáltatást nem igényel a felhasználó oladalán. Bárhol elérhető a világon. Lehetséges, hogy az átviteli sebességek is magasabbak.

Hátránya, hogy sokkal komolyabb biztosággal kell ellátni, mivel bárki elérheti az interneten, így fenn áll a veszélye, hogy feltörik az oldalt, ellopnak adatot, stb.

#### VPN-en keresztüli elérés

Előnye, hogy jóval kevesebbet kell foglakozni a védelemmel.

Hátrány, hogy metódustól függően a felhasználónak meg kell tanítani, hogy hogy használjon egy vpn-t, vagy az adott szoftvert ami szükséges a csatlakozáshoz.

#### Választás: VPN

A vpn-eken belül is számos megoldás létezik.

#### Választás: Tailscale

Az egyszerűsége miatt. További alternatívák az összehasonlításhoz: WireGuard (kézi konfiguráció), Headscale (saját üzemeltetésű Tailscale vezérlőszerver), NetBird, ZeroTier.

- `tailscale serve --bg http://127.0.0.1:8080`: az app csak a tailneten érhető el (`https://<gép>.<tailnet>.ts.net`), automatikus TLS-tanúsítvánnyal. HTTPS kell a PWA-hoz, a secure cookie-khoz és a passkey-khez. A Funnel nem kell, az nyilvánossá tenné az oldalt.
- Beépített hitelesítés: a Serve minden továbbított kéréshez hozzáadja a `Tailscale-User-Login`, `Tailscale-User-Name` és `Tailscale-User-Profile-Pic` fejlécet, így nem kell saját bejelentkezés és jelszótárolás.
- Opcionális: a `--accept-app-caps` kapcsolóval a policy fájlban (grants) megadott jogosultságok a `Tailscale-App-Capabilities` fejlécben érkeznek.
- A grants hálózati szinten is korlátoz: a családi eszközök csak a szerver 443-as portját érjék el.
- Lassú stream esetén `tailscale ping <szerver>`: a "via DERP" relay-en átmenő, nem közvetlen kapcsolatot jelent.
- Az ingyenes csomag felhasználószáma korlátozott, ellenőrizni kell a család méretéhez.

Buktatók (a Tailscale forráskódjában ellenőrizve: `ipn/ipnlocal/serve.go`):

- A backend csak `127.0.0.1`-en figyeljen, különben a helyi hálózatról hamisítható az identitás. Otthon is a ts.net címet kell használni.
- Taggelt eszköz nem kap identitást. A közös eszköz (pl. tablet) a bejelentkezett fiók nevében fut → profilválasztó vagy vendég szerepkör kell.
- Az ékezetes nevek RFC 2047 kódolással érkeznek (`Éva` → `=?utf-8?q?=C3=89va?=`), dekódolni kell.

### Media streaming

1. **Direct play (MVP):** HTTP Range kérések (`206 Partial Content`); a pufferelést és a tekerést a `<video>` elem maga kezeli. A H.264/AAC MP4 és az MP3/AAC/FLAC mindenhol lejátszható. Az iPhone alapból HEVC-ben rögzít, ami nem minden böngészőben megy.
2. **Újracsomagolás / átkódolás a háttérben** az `ffprobe` eredménye alapján:
   - rossz konténer (MKV + H.264) → `ffmpeg -c copy`, szinte ingyenes;
   - AC3/DTS hang → csak a hangot kell átkódolni;
   - HEVC → H.264-re a háttérben, az eredményt eltárolva.
3. **Valós idejű adaptív streaming (stretch goal):** ffmpeg → HLS szegmensek + `.m3u8`, lejátszás hls.js-sel (Safari/iOS natívan tudja). Így működik a Jellyfin; ez a projekt legnehezebb része. Alternatíva: DASH.

- A hardver dönti el, mennyi átkódolás fér bele: az Intel Quick Sync (pl. N100 mini PC) ideális, a Raspberry Pi 5-ben nincs hardveres videóenkóder.
- Távoli lejátszásnál az otthoni feltöltési sebesség a szűk keresztmetszet.
- Felirat: a böngészők csak WebVTT-t ismernek, az SRT-t ffmpeg-gel kell konvertálni.
- Fotók: bélyegképek libvips-szel; a HEIC-et konvertálni kell, a legtöbb böngésző nem jeleníti meg.

### Access control

- A hitelesítés (Tailscale) és a jogosultságkezelés (saját kód) legyen külön, egy interfész mögött, hogy később cserélhető legyen (jelszó, OIDC).
- Modell: `users`, `groups` (szülők, gyerekek, vendégek), `folders`, `grants(ki, mappa, jog)`. A jogok (read / download / upload / delete / share) a mappafán lefelé öröklődnek. Saját és közös mappák.
- Minden fájlvégpont (lista, bélyegkép, stream, letöltés, zip) egyetlen ellenőrzési ponton menjen át; a bélyegképet szokták kifelejteni.
- Path traversal (`../../etc/passwd`) ellen: a fájlokat DB-azonosítóval címezzük; Go 1.24+-ban `os.Root`.
- A `<video src>` és az `<img src>` nem küld `Authorization: Bearer` fejlécet, így a localStorage-ban tárolt JWT nem jó. Az identitásfejléc, a cookie vagy a rövid életű aláírt URL működik.
- Opcionális policy engine: Casbin (RBAC/ABAC) vagy OpenFGA (Zanzibar-stílusú).

### Downloads & uploads

- `Content-Disposition: attachment; filename*=UTF-8''…`: az ékezetes fájlnevekhez a `filename*` forma kell (RFC 6266/8187).
- A Range támogatással a letöltés folytatható; mellé `ETag`/`Last-Modified`.
- Mappa letöltése: menet közben generált ZIP tömörítés nélkül (store), 4 GB felett ZIP64.
- Nagy feltöltések: tus protokoll (`tusd` + Uppy).

### Existing solutions

| Projekt | Mit fed le | Stack |
|---|---|---|
| Jellyfin | médiaszerver, átkódolás, HLS | C#/.NET |
| Immich | családi fotó- és videómentés | NestJS + SvelteKit |
| FileBrowser | webes fájlkezelő felhasználónkénti jogokkal | Go + Vue |
| copyparty | fájlszerver streaminggel, folytatható feltöltéssel | Python |
| Navidrome | zenestreaming | Go + React |
| Nextcloud | teljes fájlszinkronizálás és -megosztás | PHP |

Miért saját megoldás: Tailscale-alapú azonosítás, családra szabott funkciók (a tervezés is), egyetlen SPA.

### Backup

A családi fotók pótolhatatlanok: ZFS/Btrfs snapshotok + külső másolat restic/Borg-gal (pl. egy rokon gépére Tailscale-en).

## Navigation

- Previous: —
- Next: [Week 4](week-4.md)
