#!/usr/bin/env bash
# Checks that the Proxmox installer puts a complete copy of itself into the new container, both
# when run from a file (`bash proxmox.sh`) and when piped in (`bash -c "$(curl …)"`, where there is
# no file to copy). The Proxmox tools are fakes that record what they are asked to do; nothing is
# created. CI runs this in the `installer` job.
set -Eeuo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
installer="${here}/proxmox.sh"
work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
mkdir -p "${work}/bin"

# pct push keeps the pushed file as pushed.sh, pct exec writes down its command line.
cat > "${work}/bin/pct" <<'FAKE'
#!/usr/bin/env bash
case "$1" in
  create) printf '%s\n' "$*" > "${WORK}/create.txt" ;;
  push) cp "$3" "${WORK}/pushed.sh" ;;
  exec) shift 3; printf '%s\n' "$*" > "${WORK}/exec.txt" ;;
esac
FAKE
cat > "${work}/bin/pvesh" <<'FAKE'
#!/usr/bin/env bash
echo 900
FAKE
cat > "${work}/bin/pveam" <<'FAKE'
#!/usr/bin/env bash
case "$1" in
  available) printf 'system          debian-13-standard_13.1-2_%s.tar.zst\n' amd64 arm64 ;;
  list) echo "local:vztmpl/debian-13-standard_13.1-2_amd64.tar.zst 123MB" ;;
esac
FAKE
printf '#!/usr/bin/env bash\n' > "${work}/bin/sleep"
# The fake reads FAKE_ARCH when it runs, not now.
# shellcheck disable=SC2016
printf '#!/usr/bin/env bash\necho "${FAKE_ARCH:-amd64}"\n' > "${work}/bin/dpkg"
chmod +x "${work}/bin/"*

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
pass() { printf 'ok: %s\n' "$*"; }

# Runs the installer's host step with the fakes first on the PATH.
host() { rm -f "${work}/pushed.sh" "${work}/exec.txt"; PATH="${work}/bin:${PATH}" WORK="${work}" "$@" >/dev/null; }

# Every function a script defines, as bash prints them, without running its main.
definitions() { bash -c "$(grep -vxF 'main "$@"' "$1")"$'\ndeclare -f'; }

# 1. From a file: the file itself is pushed.
host bash "${installer}"
cmp -s "${installer}" "${work}/pushed.sh" || fail "run from a file: the pushed copy differs from proxmox.sh"
grep -qF 'bash /root/proxmox.sh --in-container' "${work}/exec.txt" || fail "run from a file: no install step in the container"
pass "run from a file pushes proxmox.sh itself"

# The template matches the host's architecture, and the container may nest (systemd 257 wants it).
grep -qF 'debian-13-standard_13.1-2_amd64.tar.zst' "${work}/create.txt" || fail "amd64 host: not the amd64 template"
grep -qF 'nesting=1' "${work}/create.txt" || fail "the container is created without nesting"
FAKE_ARCH=arm64 host bash "${installer}"
grep -qF 'debian-13-standard_13.1-2_arm64.tar.zst' "${work}/create.txt" || fail "arm64 host: not the arm64 template"
pass "the template follows the host's architecture"

# 2. Piped in: a copy rebuilt from the loaded functions is pushed, and it holds the same code.
host bash -c "$(cat "${installer}")"
[ -s "${work}/pushed.sh" ] || fail "piped: nothing was pushed"
bash -n "${work}/pushed.sh" || fail "piped: the pushed copy is not valid bash"
[ "$(head -1 "${work}/pushed.sh")" = '#!/usr/bin/env bash' ] || fail "piped: the copy has no shebang"
[ "$(definitions "${installer}")" = "$(definitions "${work}/pushed.sh")" ] ||
  fail "piped: the pushed copy's functions differ from proxmox.sh"
grep -qF 'bash /root/proxmox.sh --in-container' "${work}/exec.txt" || fail "piped: no install step in the container"
pass "piped in pushes a rebuilt copy with the same functions"

# 3. The rebuilt copy works the same way: piping it in again gives the same copy.
cp "${work}/pushed.sh" "${work}/first.sh"
host bash -c "$(cat "${work}/first.sh")"
cmp -s "${work}/first.sh" "${work}/pushed.sh" || fail "piped twice: the copy changed"
pass "the rebuilt copy rebuilds itself unchanged"

# 4. Functions exported by the caller's shell stay out of the copy.
caller_function() { :; }
export -f caller_function
host bash -c "$(cat "${installer}")"
! grep -q 'caller_function' "${work}/pushed.sh" || fail "piped: an exported function from the caller ended up in the copy"
pass "exported functions from the caller are left out"

# 5. Anything but create, update or the container step stops with the usage.
if out="$(bash "${work}/first.sh" nonsense 2>&1)"; then fail "unknown command: exit 0"; fi
grep -qF 'Usage: proxmox.sh' <<<"${out}" || fail "unknown command: no usage"
pass "the copy answers an unknown command with the usage"

# 6. restore outside an installed container stops before touching anything.
if out="$(bash "${work}/first.sh" restore latest --yes 2>&1)"; then fail "restore without an install: exit 0"; fi
grep -qF 'is not installed here' <<<"${out}" || fail "restore without an install: no clear message"
pass "restore needs an installed container"
