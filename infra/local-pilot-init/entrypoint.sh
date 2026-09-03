#!/bin/sh
set -eu
umask 077
exec 3>&2
exec 2>/tmp/parenting-pilot-offline-init-internal.log

pgdata=/var/lib/postgresql/data
run_root=/run/parenting-pilot-init
socket_root=${run_root}/socket
tls_root=${run_root}/tls
postgres_tmp=${run_root}/postgres-tmp
worker_tmp=${run_root}/worker-tmp
output_root=/output
published_receipt=/published/receipt.json
node_entry=/workspace/apps/pilot-api/dist/offline-synthetic-index.js
postgres_bin=/usr/lib/postgresql/17/bin/postgres
pg_ctl_bin=/usr/lib/postgresql/17/bin/pg_ctl
initdb_bin=/usr/lib/postgresql/17/bin/initdb
pg_isready_bin=/usr/lib/postgresql/17/bin/pg_isready
config_file=/etc/parenting-pilot-init/postgresql.conf
auto_config=${pgdata}/postgresql.auto.conf
initdb_auto_config_sha256=0874e665ecf5c0a6135a73158ea1b71a959dafb809574810da5c9cc28c0c63ed

failed() {
  trap - HUP INT TERM EXIT
  stop_failed_postgres
  printf '%s\n' 'LOCAL_PILOT_OFFLINE_INIT_FAILED' >&3
  exec 3>&-
  exit 70
}

exact_inputs() {
  [ "$(id -u)" = '0' ] || failed
  [ "$(id -g)" = '0' ] || failed
  case "${PA_LOCAL_PILOT_INIT_NONCE:-}" in
    *[!a-f0-9]*|'') failed ;;
  esac
  [ "${#PA_LOCAL_PILOT_INIT_NONCE}" = '64' ] || failed
  case "${PA_LOCAL_PILOT_INIT_IMAGE_ID:-}" in
    sha256:*) image_digest=${PA_LOCAL_PILOT_INIT_IMAGE_ID#sha256:} ;;
    *) failed ;;
  esac
  case "${image_digest}" in
    *[!a-f0-9]*|'') failed ;;
  esac
  [ "${#image_digest}" = '64' ] || failed
  case "${PA_LOCAL_PILOT_OUTPUT_UID:-}" in
    *[!0-9]*|''|0) failed ;;
  esac
  case "${PA_LOCAL_PILOT_OUTPUT_GID:-}" in
    *[!0-9]*|''|0) failed ;;
  esac
  [ "${PA_LOCAL_PILOT_OUTPUT_UID}" -le 2147483647 ] || failed
  [ "${PA_LOCAL_PILOT_OUTPUT_GID}" -le 2147483647 ] || failed
  [ "${PA_LOCAL_PILOT_OUTPUT_UID}" != '999' ] || failed
  [ ! -L "${pgdata}" ] || failed
  [ -d "${pgdata}" ] || failed
  assert_offline_network_namespace
}

assert_offline_network_namespace() {
  [ -d /sys/class/net/lo ] || failed
  for interface_path in /sys/class/net/*; do
    [ -d "${interface_path}" ] || continue
    interface_name=${interface_path##*/}
    [ "${interface_name}" = 'lo' ] && continue
    IFS= read -r interface_state <"${interface_path}/operstate" || failed
    IFS= read -r interface_flags <"${interface_path}/flags" || failed
    [ "${interface_state}" = 'down' ] || failed
    case "${interface_flags}" in
      0x|0x*[!0-9a-fA-F]*) failed ;;
    esac
    [ "$((interface_flags & 1))" = '0' ] || failed
  done
  [ "$(wc -l < /proc/net/route)" = '1' ] || failed
  /usr/bin/awk 'NF > 0 && $NF != "lo" { exit 1 }' /proc/net/ipv6_route || failed
}

postgres_pid=''
postgres_is_running() {
  [ -n "${postgres_pid}" ] || return 1
  [ -r "/proc/${postgres_pid}/status" ] || return 1
  /usr/bin/awk -v expected_parent="$$" '
    $1 == "State:" { state = $2 }
    $1 == "PPid:" { parent = $2 }
    $1 == "Uid:" { uids = $2 ":" $3 ":" $4 ":" $5 }
    $1 == "Gid:" { gids = $2 ":" $3 ":" $4 ":" $5 }
    END {
      valid_state = state == "R" || state == "S" || state == "D" || state == "I"
      if (!valid_state || parent != expected_parent || uids != "999:999:999:999" ||
          gids != "999:999:999:999") exit 1
    }
  ' "/proc/${postgres_pid}/status"
}

stop_failed_postgres() {
  if [ -n "${postgres_pid}" ]; then
    if postgres_is_running; then
      gosu postgres "${pg_ctl_bin}" -D "${pgdata}" -m fast -w stop \
        >"${run_root}/failed-stop.log" 2>&1 || true
    fi
    wait "${postgres_pid}" 2>/dev/null || true
  fi
}

normalize_initdb_auto_config() {
  [ ! -L "${auto_config}" ] || failed
  [ -f "${auto_config}" ] || failed
  [ "$(stat -c '%u:%g:%a:%h:%s' "${auto_config}")" = '999:999:600:1:88' ] || failed
  printf '%s  %s\n' "${initdb_auto_config_sha256}" "${auto_config}" \
    | sha256sum --check --strict --status || failed
  gosu postgres /usr/bin/truncate --size=0 "${auto_config}" || failed
  gosu postgres /usr/bin/sync -d "${auto_config}" || failed
  [ ! -L "${auto_config}" ] || failed
  [ -f "${auto_config}" ] || failed
  [ "$(stat -c '%u:%g:%a:%h:%s' "${auto_config}")" = '999:999:600:1:0' ] || failed
}

bootstrap() {
  exact_inputs
  [ "$#" = '0' ] || failed
  [ "$(ls -A "${pgdata}")" = '' ] || failed
  [ ! -L "${output_root}" ] || failed
  [ -d "${output_root}" ] || failed
  [ "$(ls -A "${output_root}")" = '' ] || failed

  chown 999:999 "${pgdata}" || failed
  chmod 0700 "${pgdata}" || failed
  chown "${PA_LOCAL_PILOT_OUTPUT_UID}:${PA_LOCAL_PILOT_OUTPUT_GID}" "${output_root}" || failed
  chmod 0700 "${output_root}" || failed
  install -d -o root -g root -m 0711 "${run_root}" || failed
  install -d -o root -g root -m 0777 "${socket_root}" || failed
  install -d -o 999 -g 999 -m 0700 "${postgres_tmp}" || failed
  install -d \
    -o "${PA_LOCAL_PILOT_OUTPUT_UID}" \
    -g "${PA_LOCAL_PILOT_OUTPUT_GID}" \
    -m 0700 \
    "${tls_root}" "${worker_tmp}" || failed

  trap 'stop_failed_postgres; failed' HUP INT TERM EXIT

  gosu postgres env -i \
    HOME=/var/lib/postgresql \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    TMPDIR="${postgres_tmp}" \
    "${initdb_bin}" \
      --pgdata="${pgdata}" \
      --username=postgres \
      --encoding=UTF8 \
      --locale=C.UTF-8 \
      --auth-local=trust \
      --auth-host=reject \
      --data-checksums \
      --no-instructions \
      >"${run_root}/initdb.log" 2>&1 || failed

  normalize_initdb_auto_config

  gosu postgres env -i \
    HOME=/var/lib/postgresql \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    TMPDIR="${postgres_tmp}" \
    "${postgres_bin}" -D "${pgdata}" -c "config_file=${config_file}" \
    >"${run_root}/postgres.log" 2>&1 &
  postgres_pid=$!

  ready='false'
  attempts=0
  while [ "${attempts}" -lt 100 ]; do
    if gosu postgres "${pg_isready_bin}" \
      --host="${socket_root}" --port=5432 --dbname=postgres --username=postgres --timeout=1 \
      >/dev/null 2>&1; then
      ready='true'
      break
    fi
    postgres_is_running || failed
    attempts=$((attempts + 1))
    sleep 0.1
  done
  [ "${ready}" = 'true' ] || failed

  gosu "${PA_LOCAL_PILOT_OUTPUT_UID}:${PA_LOCAL_PILOT_OUTPUT_GID}" env -i \
    HOME=/nonexistent \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    NODE_ENV=production \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    TMPDIR="${worker_tmp}" \
    PA_LOCAL_PILOT_INIT_IMAGE_ID="${PA_LOCAL_PILOT_INIT_IMAGE_ID}" \
    PA_LOCAL_PILOT_INIT_NONCE="${PA_LOCAL_PILOT_INIT_NONCE}" \
    PA_LOCAL_PILOT_OUTPUT_UID="${PA_LOCAL_PILOT_OUTPUT_UID}" \
    PA_LOCAL_PILOT_OUTPUT_GID="${PA_LOCAL_PILOT_OUTPUT_GID}" \
    node "${node_entry}" prepare \
    >"${run_root}/prepare.log" 2>&1 || failed

  gosu postgres "${pg_ctl_bin}" -D "${pgdata}" -m fast -w stop \
    >"${run_root}/stop.log" 2>&1 || failed
  wait "${postgres_pid}" || failed
  postgres_pid=''

  env -i \
    HOME=/nonexistent \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    NODE_ENV=production \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    TMPDIR="${worker_tmp}" \
    PA_LOCAL_PILOT_INIT_IMAGE_ID="${PA_LOCAL_PILOT_INIT_IMAGE_ID}" \
    PA_LOCAL_PILOT_INIT_NONCE="${PA_LOCAL_PILOT_INIT_NONCE}" \
    PA_LOCAL_PILOT_OUTPUT_UID="${PA_LOCAL_PILOT_OUTPUT_UID}" \
    PA_LOCAL_PILOT_OUTPUT_GID="${PA_LOCAL_PILOT_OUTPUT_GID}" \
    node "${node_entry}" seal-output \
    >"${run_root}/seal.log" 2>&1 || failed

  trap - HUP INT TERM EXIT
  exec 3>&-
  printf '%s\n' 'LOCAL_PILOT_OFFLINE_INIT_OK'
}

write_marker() {
  exact_inputs
  [ "$#" = '0' ] || failed
  install -d -o root -g root -m 0711 "${run_root}" || failed
  install -d -o root -g root -m 0700 "${worker_tmp}" || failed
  [ ! -L /published ] || failed
  [ -d /published ] || failed
  [ ! -L "${published_receipt}" ] || failed
  [ -f "${published_receipt}" ] || failed
  env -i \
    HOME=/nonexistent \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    NODE_ENV=production \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    TMPDIR="${worker_tmp}" \
    PA_LOCAL_PILOT_INIT_IMAGE_ID="${PA_LOCAL_PILOT_INIT_IMAGE_ID}" \
    PA_LOCAL_PILOT_INIT_NONCE="${PA_LOCAL_PILOT_INIT_NONCE}" \
    PA_LOCAL_PILOT_OUTPUT_UID="${PA_LOCAL_PILOT_OUTPUT_UID}" \
    PA_LOCAL_PILOT_OUTPUT_GID="${PA_LOCAL_PILOT_OUTPUT_GID}" \
    node "${node_entry}" write-marker \
    >"${run_root}/marker.log" 2>&1 || failed
  exec 3>&-
  printf '%s\n' 'LOCAL_PILOT_OFFLINE_MARKER_OK'
}

case "${1:-bootstrap}" in
  bootstrap)
    [ "$#" -le 1 ] || failed
    [ "${1:-bootstrap}" = 'bootstrap' ] || failed
    shift "$#"
    bootstrap
    ;;
  write-marker)
    [ "$#" = '1' ] || failed
    shift
    write_marker
    ;;
  *) failed ;;
esac
