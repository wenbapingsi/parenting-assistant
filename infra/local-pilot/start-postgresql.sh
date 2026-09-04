#!/bin/sh
set -eu

data_directory=/var/lib/postgresql/data
version_file=${data_directory}/PG_VERSION
auto_conf=${data_directory}/postgresql.auto.conf
sealed_hba=${data_directory}/pg_hba.conf
sealed_config=${data_directory}/postgresql.conf
completion_marker=${data_directory}/PA_LOCAL_PILOT_SYNTHETIC_V1
runtime_hba=/etc/parenting-pilot/pg_hba.conf
runtime_config=/etc/parenting-pilot/postgresql.conf

if [ ! -f "${runtime_hba}" ] || [ -L "${runtime_hba}" ]; then
  exit 70
fi
if [ "$(stat -c '%s' "${runtime_hba}")" != '317' ]; then
  exit 70
fi
if ! printf '%s  %s\n' '7ea12c9fd710d59bc34b20c126679ea11749e22ea4bf76cf326953e466f816bb' "${runtime_hba}" | sha256sum --check --strict --status; then
  exit 70
fi
if [ ! -f "${runtime_config}" ] || [ -L "${runtime_config}" ]; then
  exit 70
fi
if [ "$(stat -c '%s' "${runtime_config}")" != '485' ]; then
  exit 70
fi
if ! printf '%s  %s\n' 'c7d1520975a6e8c00d310d9ff5d7be4e15f7ae1782f8ba2db7eff64420435a66' "${runtime_config}" | sha256sum --check --strict --status; then
  exit 70
fi

if [ ! -d "${data_directory}" ] || [ -L "${data_directory}" ]; then
  exit 70
fi
if [ "$(stat -c '%u:%g:%a' "${data_directory}")" != '999:999:700' ]; then
  exit 70
fi
if [ ! -f "${version_file}" ] || [ -L "${version_file}" ]; then
  exit 70
fi
if [ "$(stat -c '%u:%g:%a:%h' "${version_file}")" != '999:999:600:1' ]; then
  exit 70
fi
if [ "$(tr -d '\r\n' < "${version_file}")" != '17' ]; then
  exit 70
fi
if [ ! -f "${auto_conf}" ] || [ -L "${auto_conf}" ]; then
  exit 70
fi
if [ "$(stat -c '%u:%g:%a:%h:%s' "${auto_conf}")" != '999:999:600:1:0' ]; then
  exit 70
fi
if [ ! -f "${sealed_hba}" ] || [ -L "${sealed_hba}" ]; then
  exit 70
fi
if [ "$(stat -c '%u:%g:%a:%h:%s' "${sealed_hba}")" != '999:999:600:1:76' ]; then
  exit 70
fi
if ! printf '%s  %s\n' 'cd13bc626fbd0273256ca91d1f3034ac9b14c35e26f68c9462a732d28ed2bce3' "${sealed_hba}" | sha256sum --check --strict --status; then
  exit 70
fi
if [ ! -f "${sealed_config}" ] || [ -L "${sealed_config}" ]; then
  exit 70
fi
if [ "$(stat -c '%u:%g:%a:%h:%s' "${sealed_config}")" != '999:999:600:1:496' ]; then
  exit 70
fi
if ! printf '%s  %s\n' 'efe1c866a207e1279c6daa2281913504ce03c66856c7df13776d9f3242f7fef0' "${sealed_config}" | sha256sum --check --strict --status; then
  exit 70
fi
if [ ! -f "${completion_marker}" ] || [ -L "${completion_marker}" ]; then
  exit 70
fi
if [ "$(stat -c '%u:%g:%a:%h' "${completion_marker}")" != '999:999:400:1' ]; then
  exit 70
fi
if [ "$(stat -c '%s' "${completion_marker}")" -ne 878 ]; then
  exit 70
fi
if [ "$(wc -l < "${completion_marker}")" -ne 0 ]; then
  exit 70
fi
if ! LC_ALL=C grep -Eq '^\{"contract":"local-pilot-synthetic-v1","initializerImageId":"sha256:[a-f0-9]{64}","initializationNonce":"[a-f0-9]{64}","migrations":\[\{"name":"0001_local_pilot_rls_contract\.up\.sql","sha256":"645e538a7ea6356b3283ac2d1e6421722a9a6b98befc324f050c157b58958fd7"\},\{"name":"0002_local_pilot_deletion_stop_use\.up\.sql","sha256":"c40e9f5e091bedeed9a722e32ab48b8b7d9c941e7662217c5ef2985532b7d3ae"\},\{"name":"0003_local_pilot_purge_restore\.up\.sql","sha256":"6c63f364bef7d01fac39650d0c43b46ed910a71b32c36fac818157778df6d432"\},\{"name":"0004_local_pilot_child_profiles\.up\.sql","sha256":"886235c4eba3d00cde7a35aa05aec7d66b43b71d99f14d5c301503a25b66f97e"\}\],"receiptSha256":"[a-f0-9]{64}","principals":\{"householdId":"00000000-0000-7000-8000-000000000041","husbandMemberId":"00000000-0000-7000-8000-000000000042","wifeMemberId":"00000000-0000-7000-8000-000000000043"\}\}$' "${completion_marker}"; then
  exit 70
fi

exec postgres -D "${data_directory}" -c config_file=/etc/parenting-pilot/postgresql.conf
