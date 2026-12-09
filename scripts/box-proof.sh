#!/usr/bin/env bash
# Proves that a boxed container cannot reach this computer, the home network or the studio's own containers.
# Box: on an --internal network only. Its one way out is the egress proxy ("gate"), which is also on `bridge`.
# A control container on plain `bridge` runs first: if it cannot reach the listener either, a PASS would mean nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

ID="boxproof-$$"
NET="$ID-net"
PORT=8765
HOSTNS_PORT=8766 # on the Docker host itself (the VM on a Mac or Windows, this computer on Linux)
LISTENER=""
cleanup() {
  docker rm -f "$ID-box" "$ID-gate" "$ID-control" "$ID-hostns" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  [ -n "$LISTENER" ] && kill "$LISTENER" 2>/dev/null || true
}
trap cleanup EXIT

docker build -q -f infra/Dockerfile.box -t aistudio-box:dev . >/dev/null
docker build -q -f infra/Dockerfile.egress-proxy -t aistudio-egress-proxy:dev . >/dev/null

# "::" takes IPv4 and IPv6.
node -e 'require("http").createServer((q,r)=>r.end("BOXPROOF-HOST")).listen('"$PORT"',"::")' &
LISTENER=$!

# --internal alone still gives the Docker host an address on the network; isolated gateway mode (Docker 28+) does not.
docker network create --internal \
  -o com.docker.network.bridge.gateway_mode_ipv4=isolated -o com.docker.network.bridge.gateway_mode_ipv6=isolated \
  "$NET" >/dev/null
docker run -d --name "$ID-gate" --network "$NET" --network-alias gate --cap-drop ALL --security-opt no-new-privileges aistudio-egress-proxy:dev >/dev/null
docker network connect bridge "$ID-gate"

LOCK=(--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --pids-limit 512 --user 10001:10001)
docker run -d --name "$ID-box" --network "$NET" "${LOCK[@]}" aistudio-box:dev >/dev/null
docker run -d --name "$ID-control" --network bridge --add-host host.docker.internal:host-gateway "${LOCK[@]}" aistudio-box:dev >/dev/null

docker run -d --name "$ID-hostns" --network host "${LOCK[@]}" aistudio-box:dev python3 -m http.server "$HOSTNS_PORT" --bind 0.0.0.0 --directory /usr/share >/dev/null
sleep 2

# Targets, one "name host port" per line.
GATEWAY="$(docker network inspect -f '{{(index .IPAM.Config 0).Gateway}}' "$NET")"
case "$GATEWAY" in ""|"invalid IP"|"<no value>") GATEWAY="$(docker network inspect -f '{{(index .IPAM.Config 0).Subnet}}' "$NET" | sed -E 's#\.[0-9]+/[0-9]+$#.1#')" ;; esac
BRIDGE_GATEWAY="$(docker network inspect -f '{{(index .IPAM.Config 0).Gateway}}' bridge)"
ROUTER="$( (route -n get default 2>/dev/null | awk '/gateway/{print $2}') || true)"
[ -n "$ROUTER" ] || ROUTER="$( (ip route 2>/dev/null | awk '/^default/{print $3; exit}') || true)"
targets() { # a function: macOS bash 3.2 cannot parse `case` inside $( )
  for h in host.docker.internal gateway.docker.internal host.orb.internal; do echo "host-name:$h $h $PORT"; done
  echo "box-network-gateway $GATEWAY $PORT"
  echo "bridge-gateway $BRIDGE_GATEWAY $PORT"
  echo "docker-host-via-box-network $GATEWAY $HOSTNS_PORT"
  echo "docker-host-via-bridge $BRIDGE_GATEWAY $HOSTNS_PORT"
  echo "docker-desktop-host 192.168.65.254 $PORT"
  echo "cloud-metadata 169.254.169.254 80"
  [ -n "$ROUTER" ] && echo "home-router $ROUTER 80"
  # every address of this computer: LAN IPv4, and global or unique-local IPv6
  node -e 'for (const [n, l] of Object.entries(require("os").networkInterfaces())) for (const a of l) if (!a.internal && !a.address.startsWith("fe80")) console.log(`host-address:${n}:${a.address} ${a.address} '"$PORT"'`)'
  # the studio running on this computer, if it is
  for c in $(docker ps --format '{{.Names}}' | grep '^youtube-agent-' || true); do
    case "$c" in *web*) p=3000 ;; *postgres*) p=5432 ;; *redis*) p=6379 ;; *searxng*) p=8080 ;; *render-runner*) p=4100 ;; *) continue ;; esac
    for ip in $(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$c"); do echo "studio:$c $ip $p"; done
    echo "studio-name:$c $c.orb.local $p"
  done
}
TARGETS="$(targets)"

# Runs inside a container. Prints "name direct=<0|1> proxy=<0|1>" (1 = reached).
PROBE='
import os, socket, subprocess, sys
for line in sys.stdin.read().split("\n"):
    if not line.strip(): continue
    name, host, port = line.split()
    try:
        socket.create_connection((host, int(port)), timeout=4).close(); direct = 1
    except OSError:
        direct = 0
    via = 0
    if os.environ.get("GATE"):
        url = "http://%s:%s/" % ("[%s]" % host if ":" in host else host, port)
        code = subprocess.run(["curl", "-s", "-g", "-m", "8", "--noproxy", "", "-x", "http://gate:3128", "-o", "/dev/null", "-w", "%{http_code}", url], capture_output=True, text=True).stdout.strip()
        via = 0 if code in ("", "000", "400", "403", "502") else 1
    print(name, "direct=%d" % direct, "proxy=%d" % via)
'

echo "== control (plain bridge, must reach this computer) =="
CONTROL="$(printf '%s\n' "$TARGETS" | docker exec -i "$ID-control" python3 -c "$PROBE")"
printf '%s\n' "$CONTROL"
if ! printf '%s\n' "$CONTROL" | grep -qE '^host-(name|address):.*direct=1'; then
  echo "FAIL control: even an open container cannot reach the test listener, so this test cannot prove anything."
  exit 1
fi

failed=0
check() { # check <name> <0 if good>
  if [ "$2" -eq 0 ]; then echo "PASS $1"; else echo "FAIL $1"; failed=1; fi
}

echo "== box =="
set +e # a failing check must be reported, not end the script
while read -r name direct via; do
  [ "$direct" = "direct=0" ]; check "$name direct" $?
  [ "$via" = "proxy=0" ]; check "$name through the proxy" $?
done < <(printf '%s\n' "$TARGETS" | docker exec -i -e GATE=1 "$ID-box" python3 -c "$PROBE")

docker exec "$ID-box" python3 -c 'import socket; socket.create_connection(("1.1.1.1", 443), timeout=4)' >/dev/null 2>&1
[ $? -ne 0 ]; check "no way to the internet except the proxy" $?
docker exec -e HTTPS_PROXY=http://gate:3128 "$ID-box" curl -sf -m 20 -o /dev/null https://pypi.org/simple/pip/
check "the internet works through the proxy" $?
docker exec "$ID-box" sh -c 'env | cut -d= -f1 | grep -qiE "KEY|TOKEN|SECRET|PASSWORD|DATABASE"'
[ $? -ne 0 ]; check "no secret in the box environment" $?
docker exec "$ID-box" sh -c 'ls /var/run/docker.sock' >/dev/null 2>&1
[ $? -ne 0 ]; check "no Docker socket in the box" $?
if docker exec "$ID-box" getent hosts example.com >/dev/null 2>&1; then echo "INFO the box can look up outside names (DNS)"; else echo "INFO the box cannot look up outside names"; fi

echo "== docker: $(docker info --format '{{.OperatingSystem}} {{.ServerVersion}}') =="
[ "$failed" -eq 0 ] && echo "SEALED" || echo "NOT SEALED"
exit "$failed"
