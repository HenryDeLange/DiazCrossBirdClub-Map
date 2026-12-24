# Dev HTTPS certificates

Local HTTPS for the Vite dev server (`npm run dev:https`), needed to test the PWA /
service worker from a phone over the LAN. Certificates are created with plain
**openssl** (preinstalled in WSL Ubuntu) — no extra tools required.

Nothing in `.dev/certs/` is committed (see `.gitignore`), since real certificates
should never end up in version control.

## How it works

`.dev/generate-certs.sh` creates a small local **CA** plus a leaf certificate for
the dev server. Your PC and phone only ever need to trust `ca-cert.pem`, so leaf
certs can be re-issued freely (e.g. when the LAN IP changes) without re-trusting
anything.

## 1. Generate the certificates

From the repo root, in WSL Ubuntu (or any machine with openssl):

```bash
.dev/generate-certs.sh                # localhost only
# or, to access from your phone (find the PC's IPv4 with `ipconfig` on Windows):
.dev/generate-certs.sh 192.168.1.50
```

If the LAN IP changes, just re-run the script with the new IP (the CA and trust
installation stay).

This produces in `.dev/certs/`:

| File                 | Purpose                                     |
| -------------------- | ------------------------------------------- |
| `ca-cert.pem`        | local CA — the only cert you need to trust  |
| `localhost.pem`      | leaf cert served by Vite                    |
| `localhost-key.pem`  | private key served by Vite                  |

## 2. Trust the CA on your PC

**Windows (PowerShell, admin):**

```powershell
certutil -addstore -f Root .dev\certs\ca-cert.pem
```

(Undo later with `certutil -delstore Root "DCBC Dev Local CA"` if ever needed.)

**WSL itself** (only needed if you browse from inside WSL):

```bash
sudo cp .dev/certs/ca-cert.pem /usr/local/share/ca-certificates/dcbc-dev-ca.crt
sudo update-ca-certificates
```

## 3. Trust the CA on your phone

Copy `ca-cert.pem` to the phone (email, chat/drive, `python -m http.server` in
`.dev/certs`, whatever):

- **iOS:** open the file to install the profile (Settings → Profile Downloaded →
  Install), then Settings → General → About → Certificate Trust Settings →
  enable full trust for "DCBC Dev Local CA".
- **Android:** Settings → Security → Install from storage / CA certificate
  (exact path varies by vendor). User-installed CAs are not trusted by apps,
  but Chrome/browsers are fine.

## 4. Run

```powershell
npm run dev        # HTTP on all interfaces  (http://192.168.1.50:5173)
npm run dev:https  # HTTPS on all interfaces (https://192.168.1.50:5173)
```

`dev:https` runs Vite in `--mode https`, which enables `server.https` in
[vite.config.ts](../vite.config.ts) using the certificates above. If they are
missing it logs a warning and falls back to plain HTTP. Vite serves one protocol
per process, so pick one mode at a time.

On the phone use the HTTPS URL — service workers need a secure context, and the
`localhost` secure-context exception does not apply to LAN IPs.
