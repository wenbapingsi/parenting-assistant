#!/bin/sh
set -eu
umask 077

exec 3>&1
exec 1>/dev/null 2>&1

pgdata=/var/lib/postgresql/data
version_file=${pgdata}/PG_VERSION
auto_config=${pgdata}/postgresql.auto.conf
run_root=/run/parenting-pilot-recovery
socket_root=${run_root}/postgresql
postgres_tmp=${run_root}/postgres-tmp
effective_hba=${run_root}/pg_hba.conf
postgres_log=${run_root}/postgres.log
secret_path=/run/secrets/database-url
config_file=/etc/parenting-pilot-recovery/postgresql.conf
hba_template=/usr/share/parenting-pilot-recovery/pg_hba.conf
runner_bridge=/usr/local/lib/parenting-pilot/invoke-recovery-runner.mjs
postgres_bin=/usr/lib/postgresql/17/bin/postgres
pg_ctl_bin=/usr/lib/postgresql/17/bin/pg_ctl
pg_isready_bin=/usr/lib/postgresql/17/bin/pg_isready
database_name=parenting_pilot_synthetic_v1
maintenance_role=parenting_pilot_synthetic_maintenance_v1
postgres_pid=''

failed() {
  trap - HUP INT TERM EXIT
  stop_postgres
  cleanup_runtime
  printf '%s\n' 'LOCAL_PILOT_RECOVERY_FAILED' >&3
  exec 3>&-
  exit 70
}

assert_exact_invocation() {
  [ "$#" = '1' ] || failed
  [ "$1" = 'replay' ] || failed
  [ "${NODE_ENV:-}" = 'production' ] || failed
  [ "${DATABASE_URL+x}" != 'x' ] || failed
  [ "${PGPASSWORD+x}" != 'x' ] || failed
  [ "${PGPASSFILE+x}" != 'x' ] || failed
  [ "${PGSERVICE+x}" != 'x' ] || failed
  [ "${PGSERVICEFILE+x}" != 'x' ] || failed
  [ "$(id -u)" = '0' ] || failed
  [ "$(id -g)" = '0' ] || failed
  assert_network_none
  assert_pinned_file \
    "${hba_template}" \
    '0:0:444:1:246' \
    'e62e32f423e4ff6c60feef74cce97e4478e6bc192ecc60d85932f4baebee410c'
  assert_pinned_file \
    "${config_file}" \
    '0:0:444:1:575' \
    '74851eda3946fd582998cb3eb298cb4842b7dea358144b973bb33ee487bcf6be'
  [ -f "${runner_bridge}" ] || failed
  [ ! -L "${runner_bridge}" ] || failed
  [ "$(stat -c '%u:%g:%a:%h' "${runner_bridge}")" = '0:0:555:1' ] || failed
  [ -d "${run_root}" ] || failed
  [ ! -L "${run_root}" ] || failed
  [ "$(stat -c '%u:%g:%a' "${run_root}")" = '999:999:700' ] || failed
  [ "$(ls -A "${run_root}")" = '' ] || failed
  [ -d "${pgdata}" ] || failed
  [ ! -L "${pgdata}" ] || failed
  [ "$(stat -c '%u:%g:%a' "${pgdata}")" = '999:999:700' ] || failed
  [ -f "${version_file}" ] || failed
  [ ! -L "${version_file}" ] || failed
  [ "$(stat -c '%u:%g:%a:%h' "${version_file}")" = '999:999:600:1' ] || failed
  [ "$(tr -d '\r\n' <"${version_file}")" = '17' ] || failed
  [ -f "${auto_config}" ] || failed
  [ ! -L "${auto_config}" ] || failed
  [ "$(stat -c '%u:%g:%a:%h:%s' "${auto_config}")" = '999:999:600:1:0' ] || failed
  [ -f "${secret_path}" ] || failed
  [ ! -L "${secret_path}" ] || failed
}

assert_network_none() {
  [ -d /sys/class/net/lo ] || failed
  interface_count=0
  for interface_path in /sys/class/net/*; do
    [ -d "${interface_path}" ] || failed
    interface_count=$((interface_count + 1))
    [ "${interface_path##*/}" = 'lo' ] || failed
  done
  [ "${interface_count}" = '1' ] || failed
  [ "$(wc -l </proc/net/route)" = '1' ] || failed
  /usr/bin/awk 'NF > 0 && $NF != "lo" { exit 1 }' /proc/net/ipv6_route || failed
}

assert_pinned_file() {
  path=$1
  metadata=$2
  sha256=$3
  [ -f "${path}" ] || failed
  [ ! -L "${path}" ] || failed
  [ "$(stat -c '%u:%g:%a:%h:%s' "${path}")" = "${metadata}" ] || failed
  printf '%s  %s\n' "${sha256}" "${path}" | sha256sum --check --strict --status || failed
}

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

stop_postgres() {
  if [ -n "${postgres_pid}" ]; then
    if postgres_is_running; then
      gosu postgres "${pg_ctl_bin}" -D "${pgdata}" -m fast -w stop >/dev/null 2>&1 || true
    fi
    wait "${postgres_pid}" 2>/dev/null || true
    postgres_pid=''
  fi
}

cleanup_runtime() {
  if [ -f "${postgres_log}" ] && [ ! -L "${postgres_log}" ]; then
    /usr/bin/truncate --size=0 "${postgres_log}" >/dev/null 2>&1 || true
    /usr/bin/sync -d "${postgres_log}" >/dev/null 2>&1 || true
    rm -f -- "${postgres_log}" >/dev/null 2>&1 || true
  fi
  if [ -f "${effective_hba}" ] && [ ! -L "${effective_hba}" ]; then
    rm -f -- "${effective_hba}" >/dev/null 2>&1 || true
  fi
  if [ -d "${socket_root}" ] && [ ! -L "${socket_root}" ]; then
    [ "$(ls -A "${socket_root}" 2>/dev/null)" = '' ] && rmdir "${socket_root}" >/dev/null 2>&1 || true
  fi
  if [ -d "${postgres_tmp}" ] && [ ! -L "${postgres_tmp}" ]; then
    [ "$(ls -A "${postgres_tmp}" 2>/dev/null)" = '' ] && rmdir "${postgres_tmp}" >/dev/null 2>&1 || true
  fi
  /usr/bin/sync -d "${run_root}" >/dev/null 2>&1 || true
}

run_recovery() {
  assert_exact_invocation "$@"

  install -d -o 999 -g 999 -m 0700 "${socket_root}" "${postgres_tmp}" || failed
  install -o 999 -g 999 -m 0600 "${hba_template}" "${effective_hba}" || failed
  assert_pinned_file \
    "${effective_hba}" \
    '999:999:600:1:246' \
    'e62e32f423e4ff6c60feef74cce97e4478e6bc192ecc60d85932f4baebee410c'

  trap 'failed' HUP INT TERM EXIT

  gosu postgres env -i \
    HOME=/var/lib/postgresql \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    TMPDIR="${postgres_tmp}" \
    "${postgres_bin}" -D "${pgdata}" -c "config_file=${config_file}" \
    >"${postgres_log}" 2>&1 &
  postgres_pid=$!

  ready='false'
  attempts=0
  while [ "${attempts}" -lt 100 ]; do
    if gosu postgres env -i \
      HOME=/nonexistent \
      LANG=C.UTF-8 \
      LC_ALL=C.UTF-8 \
      PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
      "${pg_isready_bin}" \
        --host="${socket_root}" \
        --port=5432 \
        --dbname="${database_name}" \
        --username="${maintenance_role}" \
        --timeout=1 \
        >/dev/null 2>&1; then
      ready='true'
      break
    fi
    postgres_is_running || failed
    attempts=$((attempts + 1))
    sleep 0.1
  done
  [ "${ready}" = 'true' ] || failed
  postgres_is_running || failed

  env -i \
    HOME=/nonexistent \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    NODE_ENV=production \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    TMPDIR="${run_root}" \
    /usr/local/bin/node "${runner_bridge}" \
    >/dev/null 2>&1 || failed

  gosu postgres "${pg_ctl_bin}" -D "${pgdata}" -m fast -w stop >/dev/null 2>&1 || failed
  wait "${postgres_pid}" || failed
  postgres_pid=''

  cleanup_runtime
  [ "$(ls -A "${run_root}")" = '' ] || failed
  trap - HUP INT TERM EXIT
  printf '%s\n' 'LOCAL_PILOT_RECOVERY_OK' >&3
  exec 3>&-
}

run_recovery "$@"
