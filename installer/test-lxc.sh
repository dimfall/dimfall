#!/usr/bin/env bash
# The in-container part of the Proxmox installer, for real (ADR 0011, engineering §5): a Debian 13
# container with systemd as PID 1 stands in for the LXC the host step creates. It installs from a
# locally served release tarball, checks the service, updates to a second tarball, and updates to
# a broken one, which must roll back. CI runs this in the `install` job, after `pnpm release:build`.
#
#   bash installer/test-lxc.sh [release-dir]      (default: release/)
#
# Needs Docker that can run a privileged container (systemd), python3 and curl. The container uses
# the host's network, so the service answers on 127.0.0.1:8080 and the tarballs are served on
# 127.0.0.1:${SERVE_PORT}. Node comes from NodeSource, as on a real install, so it needs internet.
# What this does not cover: the host step (pct, templates; installer/test-proxmox.sh fakes those)
# and an unprivileged LXC's own limits, which stay a manual check on a Proxmox host.
set -Eeuo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
release="${1:-${here}/../release}"
name="dimfall-lxc-test"
image="dimfall-lxc-test:trixie"
port="${SERVE_PORT:-8099}"
app="http://127.0.0.1:8080"
work="$(mktemp -d)"
server_pid=""

fail() { printf 'FAIL: %s\n' "$*" >&2; docker exec "${name}" journalctl -u dimfall --no-pager -n 50 >&2 || true; exit 1; }
pass() { printf 'ok: %s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
cleanup() {
  docker rm -f "${name}" >/dev/null 2>&1 || true
  if [ -n "${server_pid}" ]; then kill "${server_pid}" 2>/dev/null || true; fi
  rm -rf "${work}"
}
trap cleanup EXIT
in_ct() { docker exec "${name}" "$@"; }
ready() {
  for _ in $(seq 1 60); do
    curl -fsS "${app}/api/health/ready" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

[ -f "${release}/dimfall.tar.gz" ] || { echo "No ${release}/dimfall.tar.gz: run pnpm release:build first" >&2; exit 2; }

step "Three tarballs: the release, a second one (with a marker file), and a broken one"
mkdir -p "${work}/serve" "${work}/second" "${work}/broken"
cp "${release}/dimfall.tar.gz" "${work}/serve/dimfall.tar.gz"
tar -xzf "${release}/dimfall.tar.gz" -C "${work}/second"
echo second > "${work}/second/dimfall/CI-SECOND"
tar -czf "${work}/serve/dimfall-second.tar.gz" -C "${work}/second" dimfall
tar -xzf "${release}/dimfall.tar.gz" -C "${work}/broken"
echo 'process.exit(1);' > "${work}/broken/dimfall/server.mjs"
tar -czf "${work}/serve/dimfall-broken.tar.gz" -C "${work}/broken" dimfall
# The checksums the installer checks before it unpacks anything, as the release publishes them.
(cd "${work}/serve" && sha256sum -- *.tar.gz > SHA256SUMS)
# One more, changed after its checksum was written: the installer must refuse it.
cp "${work}/serve/dimfall-second.tar.gz" "${work}/serve/dimfall-tampered.tar.gz"
(cd "${work}/serve" && sha256sum dimfall-tampered.tar.gz >> SHA256SUMS)
printf 'x' >> "${work}/serve/dimfall-tampered.tar.gz"
python3 -m http.server "${port}" --bind 127.0.0.1 --directory "${work}/serve" >/dev/null 2>&1 &
server_pid=$!

step "A Debian 13 container with systemd, like the LXC template (no curl, no Node)"
docker build -q -t "${image}" - >/dev/null <<'DOCKERFILE'
FROM debian:trixie
RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends systemd systemd-sysv dbus >/dev/null \
 && rm -rf /var/lib/apt/lists/*
STOPSIGNAL SIGRTMIN+3
CMD ["/lib/systemd/systemd"]
DOCKERFILE
docker run -d --name "${name}" --privileged --cgroupns=host --network host \
  -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock --tmpfs /tmp \
  "${image}" >/dev/null
for _ in $(seq 1 30); do
  state="$(in_ct systemctl is-system-running 2>/dev/null || true)"
  case "${state}" in running|degraded) break ;; esac
  sleep 1
done
case "${state}" in running|degraded) pass "systemd is up (${state})" ;; *) fail "systemd did not start: ${state}" ;; esac
# The host step pushes the installer to /root/proxmox.sh with mode 0755; so does this.
docker cp "${here}/proxmox.sh" "${name}:/root/proxmox.sh"
in_ct chmod 0755 /root/proxmox.sh

step "Install: bash proxmox.sh --in-container"
in_ct env RELEASE_URL="http://127.0.0.1:${port}/dimfall.tar.gz" bash /root/proxmox.sh --in-container \
  | tee "${work}/install.log"
ready || fail "the service did not get ready"
pass "the service answers /api/health/ready"
code="$(grep -o 'Setup code: [A-Z0-9-]*' "${work}/install.log" | tail -1 | cut -d' ' -f3)"
[ -n "${code}" ] || fail "the installer did not print the setup code"
pass "the installer printed the setup code"
[ "$(in_ct systemctl is-enabled dimfall)" = enabled ] || fail "the unit is not enabled"
[ "$(in_ct systemctl is-active dimfall)" = active ] || fail "the unit is not active"
pass "one unit, enabled and active"
in_ct id dimfall >/dev/null || fail "no dimfall user"
[ "$(in_ct getent passwd dimfall | cut -d: -f7)" = /usr/sbin/nologin ] || fail "the dimfall user can log in"
pid="$(in_ct systemctl show -p MainPID --value dimfall)"
[ "$(in_ct stat -c %U "/proc/${pid}")" = dimfall ] || fail "the server does not run as dimfall"
pass "the server runs as the system user dimfall, which has no shell"
[ "$(in_ct stat -c %U /var/lib/dimfall)" = dimfall ] || fail "the data folder is not dimfall's"
in_ct test -f /var/lib/dimfall/app.db || fail "no app.db in /var/lib/dimfall"
in_ct test -f /opt/dimfall/server.mjs || fail "no release in /opt/dimfall"
pass "the release in /opt/dimfall, the data in /var/lib/dimfall"
[ "$(in_ct stat -c %a /var/lib/dimfall)" = 700 ] || fail "the data folder is not private (0700)"
pass "the data folder is private to dimfall"
unit="$(in_ct cat /etc/systemd/system/dimfall.service)"
for want in "User=dimfall" "Environment=DATA_DIR=/var/lib/dimfall" "ProtectSystem=strict" \
  "ReadWritePaths=/var/lib/dimfall" "NoNewPrivileges=true" "Restart=on-failure"; do
  grep -qx "${want}" <<<"${unit}" || fail "the unit lacks ${want}"
done
pass "the unit is hardened and writes only the data folder"
in_ct node --version | grep -q '^v24\.' || fail "Node is not version 24"
pass "Node $(in_ct node --version) from NodeSource"

# An admin account, so the data has to survive the updates below.
curl -fsS -X POST "${app}/api/v1/setup" -H 'content-type: application/json' -H "origin: ${app}" \
  -d "{\"code\":\"${code}\",\"name\":\"Admin\",\"username\":\"admin\",\"password\":\"install-test-pw\"}" >/dev/null \
  || fail "setting up the admin failed"
setup_done() { curl -fsS "${app}/api/v1/setup" | grep -q '"required":false'; }
setup_done || fail "the setup is not recorded"
pass "the admin account exists"

step "Update to a second release: bash proxmox.sh update"
in_ct env RELEASE_URL="http://127.0.0.1:${port}/dimfall-second.tar.gz" bash /root/proxmox.sh update
ready || fail "the service did not come back after the update"
in_ct test -f /opt/dimfall/CI-SECOND || fail "the second release is not in /opt/dimfall"
in_ct test -f /opt/dimfall.previous/server.mjs || fail "the previous release was not kept"
setup_done || fail "the data did not survive the update"
pass "updated, the previous release kept, the data still there"

step "A download that does not match its checksum is refused"
if in_ct env RELEASE_URL="http://127.0.0.1:${port}/dimfall-tampered.tar.gz" bash /root/proxmox.sh update; then
  fail "the update to a tampered download reported success"
fi
ready || fail "the service was disturbed by the refused download"
in_ct test -f /opt/dimfall/CI-SECOND || fail "the refused download changed the release"
pass "refused before unpacking, the running release untouched"

step "Update to a release that does not start: it must roll back"
if in_ct env RELEASE_URL="http://127.0.0.1:${port}/dimfall-broken.tar.gz" bash /root/proxmox.sh update; then
  fail "the update to a broken release reported success"
fi
ready || fail "the service did not come back after the rollback"
in_ct test -f /opt/dimfall/CI-SECOND || fail "the rollback did not put the second release back"
setup_done || fail "the data did not survive the rollback"
pass "rolled back to the release before, the data still there"

printf '\nThe LXC install, update and rollback passed.\n'
