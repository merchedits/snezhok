#!/usr/bin/env bash
# Allow Snezhok transactional email egress (Resend HTTPS 443 and optional SMTP TLS 465/587)
# through the host's Docker ingress guard without opening any inbound ports.
set -euo pipefail

network_id=$(docker network inspect snezhok-v3_backend --format '{{.Id}}')
network_subnet=$(docker network inspect snezhok-v3_backend --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}')
bridge_name="br-${network_id:0:12}"
outbound_interface=$(ip -o route get 1.1.1.1 | awk '{for(i=1;i<=NF;i++) if($i=="dev") {print $(i+1); exit}}')
test -n "$outbound_interface"

for port in 443 465 587; do
  rule=(-i "$bridge_name" -o "$outbound_interface" -s "$network_subnet" -p tcp --dport "$port" -m comment --comment snezhok-mail-egress -j RETURN)
  if ! iptables -w -C DOCKER-USER "${rule[@]}" 2>/dev/null; then
    iptables -w -I DOCKER-USER 1 "${rule[@]}"
  fi
done

echo "Snezhok mail egress enabled on ports 443, 465, 587 for $bridge_name ($network_subnet -> $outbound_interface)."
