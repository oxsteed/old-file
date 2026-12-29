#!/usr/bin/env bash
# Install a separate root-owned worker-readiness-only endpoint. Leaves all
# existing database/Redis/scanner streams and legacy readiness listener intact.
set -Eeuo pipefail
umask 077
root=/var/lib/oxsteed-prod-591
svc=oxsteed-release-worker-broker
unit=/etc/systemd/system/$svc.service
dir=$root/release-worker-broker
[[ $(id -u) == 0 ]]
[[ "$(stat -c '%U %a' "$root")" == 'root 700' ]]
systemctl is-active --quiet oxsteed-private-data-proxy.service
[[ ! -e "$unit" && ! -e "$dir" && ! -e "$root/worker-admission.json" ]]
! ss -ltnH | grep -q ':55206 '
source_commit=cdf755d5bd9a0ef763c7ba5fa55dd056437998b0
curl -fsS --max-time 8 http://127.0.0.1:55204/ready | python3 -c 'import json,sys;d=json.load(sys.stdin);assert d["status"]=="ready" and d["checks"]["workers"]["mode"]=="combined" and d["releaseMetadata"]["gitSha"]==sys.argv[1]' "$source_commit"
mkdir -m 700 "$dir"
install -o root -g root -m 600 "$(dirname "$0")/two-host-worker-targets.py" "$dir/two-host-worker-targets.py"
install -o root -g root -m 600 "$(dirname "$0")/two-host-private-data-proxy.py" "$dir/two-host-private-data-proxy.py"
( set -o noclobber; printf '%s\n' '{"version":1,"current":"ox-prod-wms-acl-worker","candidate":null}' >"$root/worker-admission.json" )
( set -o noclobber; cat >"$unit" <<UNIT
[Unit]
Description=OxSteed release worker readiness broker (loopback-only)
After=docker.service network-online.target
Requires=docker.service

[Service]
Type=simple
ExecStart=/usr/bin/python3 -B $dir/two-host-private-data-proxy.py --worker-only
Restart=on-failure
RestartSec=3
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6

[Install]
WantedBy=multi-user.target
UNIT
)
chmod 644 "$unit"
systemd-analyze verify "$unit"
systemctl daemon-reload
systemctl enable --now "$svc.service"
ok=0
for i in $(seq 1 15);do
 if curl -fsS --max-time 5 http://127.0.0.1:55206/ready 2>/dev/null | python3 -c 'import json,sys;d=json.load(sys.stdin);assert d["status"]=="ready" and d["checks"]["workers"]["mode"]=="combined" and d["releaseMetadata"]["gitSha"]==sys.argv[1]' "$source_commit" 2>/dev/null;then ok=1;break;fi
 sleep 1
done
if [[ "$ok" != 1 ]];then systemctl disable --now "$svc.service";echo 'New broker failed health proof; existing bridge remains unchanged';exit 1;fi
systemctl is-active --quiet oxsteed-private-data-proxy.service
ss -ltnH | grep -q '127.0.0.1:55206 '
[[ "$(ss -ltnH | grep ':55206 ' | wc -l)" == 1 ]]
echo 'Dedicated private worker readiness broker verified; original data bridge untouched'
