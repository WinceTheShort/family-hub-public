# Week 4

## Notes

### Tech stack

- Frontend: React (eldöntve) + MUI (valószínű), Vite, TypeScript.
- Backend: Go (javasolt, még nem végleges), SQLite (`modernc.org/sqlite`, cgo nélkül), FFmpeg.
- Élesben egyetlen Go bináris fut a `tailscale serve` mögött.
- Miért Go: a standard library kezeli a Range kéréseket (`http.ServeContent`), az `os.Root` véd a path traversal ellen, goroutine-okkal egyszerű az ffmpeg-folyamatok kezelése, egyetlen bináris ARM-ra is, a `tsnet` és a `tusd` natív Go.
- Alternatíva: TypeScript mindkét oldalon (Fastify + Drizzle + React).

### React + Go

A React a böngészőben fut, a Go a webszerver: kiszolgálja a lebuildelt React fájlokat, utána már csak JSON és médiabájtok mennek HTTP-n. A Go nem tud a MUI-ról.

- Fejlesztés: `go run .` (API, :8080) és `npm run dev` a `web/` mappában (Vite, :5173, hot reload). A Vite proxy továbbítja az `/api/*` kéréseket a Go-nak, és hamis Tailscale-fejléceket tesz rájuk. Egy origin, nincs CORS.
- Éles: `npm run build` → `web/dist/` → a `go build` beágyazza (`//go:embed`) → egy bináris. Előbb a frontendet kell buildelni: `web/dist` nélkül a `go run` is fordítási hibát ad.
- Router: a Go 1.22+ `http.ServeMux` kezeli a `GET /api/files/{path...}` mintákat, framework nem kell.
- Ismeretlen útvonal → `index.html` (React Router). Ismeretlen `/api/*` → 404, különben a hibás API-hívás HTML-t kap vissza.
- Típusok szinkronban tartása: eleinte kézzel; később `tygo` (Go struct → TS) vagy OpenAPI (`oapi-codegen` + `openapi-typescript`), ami egyben API-dokumentáció is.

Kipróbált prototípus (Go 1.27, React 19.3, MUI 9.4, Vite 8.3):

- `/api/me` helyesen dekódolja az RFC 2047 kódolású nevet (`Éva`).
- Range kérés → `206 Partial Content`.
- `..%2F..%2Fetc%2Fpasswd` → 404 (az `os.Root` blokkolja).
- A Vite proxyn keresztül is működik az identitás és a Range.
- `GOOS=linux GOARCH=arm64 go build` (és `amd64`) → statikusan linkelt Linux bináris a Macről.

### Go for C++ developers

| C++ | Go |
|---|---|
| osztályok, öröklődés, `virtual` | struct + metódusok, implicit interfészek, kompozíció |
| RAII / destruktor | GC + `defer f.Close()` |
| kivételek | hiba mint visszatérési érték: `if err != nil` |
| `public` / `private` | nagybetűs név = exportált |
| template-ek | egyszerűbb generikusok |
| `std::thread` | goroutine-ok + csatornák (channel) |
| header, CMake | nincs: `go build`, `go test`, `gofmt`, `go.mod` |

- Meglepetések: a nem használt import és lokális változó fordítási hiba; a slice-ok közös tömbön osztozhatnak, az `append` új tömböt foglalhat (mint a `std::vector` iterátor-invalidációja).
- Tanulás: [Tour of Go](https://go.dev/tour), [Go by Example](https://gobyexample.com).

### MUI

- `npm install @mui/material @emotion/react @emotion/styled`, `<CssBaseline />` a `main.tsx`-ben.
- Komponensek: `Breadcrumbs` és `List` (mappák), `ImageList` (fotók), `Dialog` + `Autocomplete` (megosztás), `LinearProgress` (feltöltés), `BottomNavigation` (mobil).
- MUI X (MUI 9-cel kompatibilis; az alapverzió MIT, a Pro/Premium fizetős): Data Grid (fájllista), Tree View (mappafa), Date Pickers (tervezés).
- Videólejátszó nincs benne, a natív `<video>` elég.

## Navigation

- Previous: [Week 3](week-3.md)
- Next: [Week 5](week-5.md)
