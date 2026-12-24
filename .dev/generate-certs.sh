#!/usr/bin/env bash
# Generates a local CA + a dev-server leaf certificate into .dev/certs/.
# Run from WSL (openssl is preinstalled there). See .dev/README.md for the full steps.
#
# Usage (from the repo root):
#   .dev/generate-certs.sh                 # covers localhost / 127.0.0.1 only
#   .dev/generate-certs.sh 192.168.1.50   # also covers your PC's LAN IP (phone testing)
set -euo pipefail

LAN_IP="${1:-}"
CERT_DIR="$(cd "$(dirname "$0")/certs" && pwd)"
DAYS_LEAF=825   # browser-compatible max (~27 months)
DAYS_CA=3650

# SAN list; regenerate whenever the LAN IP changes.
SAN="DNS:localhost,IP:127.0.0.1,IP:0:0:0:0:0:0:0:1"
if [ -n "$LAN_IP" ]; then
    SAN="$SAN,IP:$LAN_IP"
    # auto-detect the WSL NAT IP if it differs, so WSL-local testing also works
    WSL_IP=$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if ($i=="src") print $(i+1)}')
    if [ -n "$WSL_IP" ] && [ "$WSL_IP" != "$LAN_IP" ]; then
        SAN="$SAN,IP:$WSL_IP"
    fi
fi

echo "==> Generating local CA (valid $DAYS_CA days)"
openssl req -x509 -newkey rsa:2048 -nodes -days "$DAYS_CA" \
    -keyout "$CERT_DIR/ca-key.pem" \
    -out    "$CERT_DIR/ca-cert.pem" \
    -subj   "/CN=DCBC Dev Local CA/O=DiazCrossBirdClub-Map dev"

echo "==> Generating dev certificate (SANs: $SAN)"
openssl req -newkey rsa:2048 -nodes \
    -keyout "$CERT_DIR/localhost-key.pem" \
    -out    "$CERT_DIR/localhost.csr" \
    -subj   "/CN=localhost/O=DiazCrossBirdClub-Map dev"

openssl x509 -req -days "$DAYS_LEAF" \
    -in       "$CERT_DIR/localhost.csr" \
    -CA       "$CERT_DIR/ca-cert.pem" \
    -CAkey    "$CERT_DIR/ca-key.pem" \
    -CAcreateserial \
    -out      "$CERT_DIR/localhost.pem" \
    -extfile  <(printf 'subjectAltName=%s\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' "$SAN")

rm -f "$CERT_DIR/localhost.csr"

echo
echo "Done. Files in $CERT_DIR:"
echo "  ca-cert.pem        <- trust THIS on Windows and on your phone"
echo "  localhost.pem      <- served by Vite (dev:https)"
echo "  localhost-key.pem  <- served by Vite"