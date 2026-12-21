#!/bin/sh
set -eu
umask 077
printf 'robos:%s\n' "$(cat /keys/token)" > /tmp/robos.passwd
mosquitto_passwd -U /tmp/robos.passwd
exec mosquitto -c /mosquitto/config/mosquitto.conf
