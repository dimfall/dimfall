#!/usr/bin/env bash
# Dimfall installer for Proxmox VE (ADR 0011). On the Proxmox host, straight from the latest
# release:
#   bash -c "$(curl -fsSL https://github.com/dimfall/dimfall/releases/download/v1.0.0-beta.14/proxmox.sh)"
# or with a downloaded copy:
#   bash proxmox.sh            create a new LXC and install the latest release
#   bash proxmox.sh update     inside the LXC: fetch the latest release, migrate, restart
#   bash proxmox.sh restore [<backup>|latest] [--yes]
#                              inside the LXC: list the backups, or stop, restore one, start
#
# Settings come from the environment: CTID, STORAGE, RAM (MB), DISK (GB), NET, and RELEASE_URL
# for a release other than the latest stable one (for example a beta's dimfall.tar.gz).
#
# Not yet split into the community-scripts pair (ct/ and install/), a later step.
#
# Everything below is a function, so the script can write itself into the container even when it
# was piped in and there is no file to copy (own_source).
set -Eeuo pipefail

# Functions that came from the environment rather than from this script (own_source leaves them out).
INHERITED_FUNCTIONS="$(declare -F)"

# Names and paths shared by every step; called first in main.
settings() {
  APP="dimfall"
  REPO="dimfall/dimfall"
  # Empty: the latest stable release, found in fetch_release (resolve_release).
  RELEASE_URL="${RELEASE_URL:-}"
  NODE_MAJOR=24
  APP_DIR="/opt/${APP}"
  DATA_DIR="/var/lib/${APP}"
  SERVICE="/etc/systemd/system/${APP}.service"
}

# A progress line, and an error line that ends the script.
msg() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

# Steps that run inside the container.

# Node from NodeSource, at the major version the release is built for.
install_node() {
  msg "Installing Node ${NODE_MAJOR}"
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg >/dev/null
  # NodeSource's apt repository, signed by its key (their manual setup, without piping a script).
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key |
    gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main"     >/etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs >/dev/null
}

# The release assets have stable names (docs/engineering.md §9): the same URL always gives the
# latest stable release, for a new install and for `update` alike. Before the first stable release
# there is none, so the newest beta stands in.
resolve_release() {
  [ -n "${RELEASE_URL}" ] && return
  local stable="https://github.com/${REPO}/releases/latest/download/${APP}.tar.gz" tag
  if curl -fsSLI -o /dev/null "${stable}" 2>/dev/null; then
    RELEASE_URL="${stable}"
    return
  fi
  tag="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases?per_page=1" |
    sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n 1)"
  [ -n "${tag}" ] || die "No release of ${REPO} found"
  RELEASE_URL="https://github.com/${REPO}/releases/download/${tag}/${APP}.tar.gz"
}

# Downloads the release, checks its checksum and unpacks it; prints the unpacked directory.
fetch_release() {
  resolve_release
  local tmp file
  tmp="$(mktemp -d)"
  file="${RELEASE_URL##*/}"
  msg "Downloading ${RELEASE_URL}" >&2
  curl -fsSL "${RELEASE_URL}" -o "${tmp}/${file}"
  # The checksums of the same release, from the same place: a download that was cut short or
  # changed on the way is not unpacked, let alone run.
  curl -fsSL "${RELEASE_URL%/*}/SHA256SUMS" -o "${tmp}/SHA256SUMS" ||
    die "No SHA256SUMS next to ${RELEASE_URL}"
  awk -v f="${file}" '$2 == f || $2 == "*" f' "${tmp}/SHA256SUMS" > "${tmp}/SHA256SUMS.one"
  [ -s "${tmp}/SHA256SUMS.one" ] || die "SHA256SUMS does not list ${file}"
  (cd "${tmp}" && sha256sum -c SHA256SUMS.one >&2) || die "The checksum of ${file} does not match"
  mkdir -p "${tmp}/unpacked"
  tar -xzf "${tmp}/${file}" -C "${tmp}/unpacked"
  [ -f "${tmp}/unpacked/${APP}/server.mjs" ] || die "The download is not a ${APP} release"
  echo "${tmp}/unpacked/${APP}"
}

# The systemd unit: runs as the app user, with the filesystem read-only except the data directory.
write_service() {
  cat > "${SERVICE}" <<UNIT
[Unit]
Description=Dimfall
After=network.target

[Service]
Type=simple
User=${APP}
WorkingDirectory=${APP_DIR}
Environment=DATA_DIR=${DATA_DIR}
Environment=PORT=8080
Environment="NODE_OPTIONS=--max-old-space-size=192 --disable-warning=ExperimentalWarning"
ExecStart=/usr/bin/node server.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=${DATA_DIR}
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
}

# First install: Node, the app user, the release and the service, then prints the setup code.
install_in_container() {
  install_node
  id "${APP}" >/dev/null 2>&1 || useradd --system --home "${DATA_DIR}" --shell /usr/sbin/nologin "${APP}"
  # The databases hold everyone's history and the key to the sealed secrets: only this user reads them.
  mkdir -p "${DATA_DIR}" && chown "${APP}:${APP}" "${DATA_DIR}" && chmod 0700 "${DATA_DIR}"
  local rel
  rel="$(fetch_release)"
  rm -rf "${APP_DIR}" && mkdir -p "$(dirname "${APP_DIR}")" && mv "${rel}" "${APP_DIR}"
  write_service
  systemctl daemon-reload
  systemctl enable --now "${APP}"
  msg "Waiting for the first start"
  for _ in $(seq 1 30); do
    curl -fsS http://127.0.0.1:8080/api/health >/dev/null 2>&1 && break
    sleep 1
  done
  local ip
  ip="$(hostname -I | awk '{print $1}')"
  msg "Open http://${ip}:8080 and enter this setup code:"
  journalctl -u "${APP}" --no-pager | grep -o 'Setup code: [A-Z0-9-]*' | tail -1
}

# Swaps in the latest release and restarts; if it does not become ready, puts the old one back.
update_in_container() {
  [ -d "${APP_DIR}" ] || die "${APP} is not installed here"
  local rel backup
  rel="$(fetch_release)"
  chmod 0700 "${DATA_DIR}"
  backup="${APP_DIR}.previous"
  msg "Stopping ${APP}"
  systemctl stop "${APP}"
  # The app takes its own pre-update backup of the databases and the key on start-up when
  # migrations are pending. Keep the old release so a failed start can be rolled back.
  rm -rf "${backup}" && mv "${APP_DIR}" "${backup}"
  mv "${rel}" "${APP_DIR}"
  # The unit as this release writes it, so a fix to it reaches installs made by an older one.
  write_service
  systemctl daemon-reload
  systemctl start "${APP}"
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:8080/api/health/ready >/dev/null 2>&1; then
      msg "Updated. The previous release is in ${backup}"
      return
    fi
    sleep 1
  done
  msg "The new release did not start; rolling back"
  systemctl stop "${APP}" || true
  rm -rf "${APP_DIR}" && mv "${backup}" "${APP_DIR}"
  systemctl start "${APP}"
  die "Update failed and was rolled back. If needed: bash /root/proxmox.sh restore latest"
}

# The server's restore command (engineering §2) as the app user. Without arguments (or with
# --help) it only lists, and the service keeps running; otherwise the service is stopped for the
# restore and started again afterwards if it was running.
restore_in_container() {
  [ -d "${APP_DIR}" ] || die "${APP} is not installed here"
  local run=(runuser -u "${APP}" -- env DATA_DIR="${DATA_DIR}" node "${APP_DIR}/server.mjs" restore "$@")
  if [ "$#" -eq 0 ] || [ "$1" = "--help" ] || [ "$1" = "-h" ]; then
    (cd "${APP_DIR}" && "${run[@]}")
    return
  fi
  local was_active=0 status=0
  if systemctl is-active --quiet "${APP}"; then
    was_active=1
    msg "Stopping ${APP}"
    systemctl stop "${APP}"
  fi
  (cd "${APP_DIR}" && "${run[@]}") || status=$?
  if [ "${was_active}" = 1 ]; then
    msg "Starting ${APP}"
    systemctl start "${APP}"
  fi
  return "${status}"
}

# Steps that run on the Proxmox host.

# This script's own source, for the copy in the container that `update` runs later. From the file
# when there is one (`bash proxmox.sh`); otherwise, when piped in (`bash -c "$(curl …)"`, where $0
# is just "bash"), rebuilt from the functions bash has loaded: the same code, without comments.
own_source() {
  local self="${BASH_SOURCE[0]:-}"
  if [ -f "${self}" ] && grep -q '^own_source()' "${self}"; then
    cat "${self}"
    return
  fi
  # shellcheck disable=SC2016 # written out literally, expanded when the copy runs
  printf '%s\n' '#!/usr/bin/env bash' \
    '# Dimfall installer for Proxmox VE (ADR 0011), written into the container by the installer.' \
    '#   bash proxmox.sh update     fetch the latest release, migrate, restart' \
    '#   bash proxmox.sh restore    list the backups; with a name or latest: stop, restore, start' \
    'set -Eeuo pipefail' \
    'INHERITED_FUNCTIONS="$(declare -F)"'
  local name
  for name in $(declare -F | awk '{print $3}'); do
    grep -q " ${name}$" <<<"${INHERITED_FUNCTIONS}" || declare -f "${name}"
  done
  # shellcheck disable=SC2016
  printf '%s\n' 'main "$@"'
}

# Creates the container (CTID, STORAGE, RAM, DISK and NET override the defaults), copies this
# script into it and runs the install there.
create_container() {
  command -v pct >/dev/null || die "Run this on a Proxmox VE host (pct not found)"
  local ctid storage ram disk net
  ctid="${CTID:-$(pvesh get /cluster/nextid)}"
  storage="${STORAGE:-local-lvm}"
  ram="${RAM:-512}"
  disk="${DISK:-4}"
  net="${NET:-name=eth0,bridge=vmbr0,ip=dhcp}"

  msg "Looking for the Debian 13 template"
  pveam update >/dev/null
  local template
  # The list holds a template per architecture (amd64, arm64): take the host's own, or the
  # container cannot run its init ("Exec format error").
  local arch
  arch="$(dpkg --print-architecture)"
  template="$(pveam available --section system |
    awk -v arch="_${arch}." '/debian-13-standard/ && index($2, arch) {print $2}' | sort -V | tail -1)"
  [ -n "${template}" ] || die "No Debian 13 template found"
  pveam list local | grep -q "${template}" || pveam download local "${template}"

  msg "Creating container ${ctid}"
  pct create "${ctid}" "local:vztmpl/${template}" \
    --hostname "${APP}" --memory "${ram}" --cores 1 \
    --rootfs "${storage}:${disk}" --net0 "${net}" \
    --unprivileged 1 --features nesting=1 --onboot 1
  pct start "${ctid}"
  sleep 5
  local copy
  copy="$(mktemp)"
  own_source > "${copy}"
  pct push "${ctid}" "${copy}" /root/proxmox.sh --perms 0755
  rm -f "${copy}"
  # The host's locale is not in the fresh container; apt must not ask anything.
  pct exec "${ctid}" -- env LC_ALL=C.UTF-8 LANG=C.UTF-8 DEBIAN_FRONTEND=noninteractive \
    RELEASE_URL="${RELEASE_URL}" bash /root/proxmox.sh --in-container
}

# Picks the step from the first argument; with none, creates a container.
main() {
  settings
  case "${1:-create}" in
    --in-container) install_in_container ;;
    update) update_in_container ;;
    restore) shift; restore_in_container "$@" ;;
    create) create_container ;;
    *) die "Usage: proxmox.sh [create|update|restore [<backup>|latest] [--yes]]" ;;
  esac
}

main "$@"
