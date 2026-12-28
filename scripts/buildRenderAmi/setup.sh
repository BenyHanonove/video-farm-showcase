#!/bin/bash
# EC2 user data for the render AMI (Amazon Linux 2023 arm64). Runs once, then stops the instance.
# A failed install leaves the instance running; see /var/log/cloud-init-output.log or the system log.
set -Eeuo pipefail
trap 'echo "VF SETUP FAILED at line $LINENO" >&2' ERR

# Pinned downloads (SHA256 from each publisher's checksum file)
NODE_URL=https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-arm64.tar.xz
NODE_SHA256=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31
# BtbN keeps the last build of each month for two years
FFMPEG_URL=https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n8.1.3-1018-g945159fc5b-linuxarm64-gpl-8.1.tar.xz
FFMPEG_SHA256=ecc3b94e08441bbb1d1ed4e1d27c6000d8f8e7069a74661db639b8228fce6fdd

# Download to disk (/tmp is a small tmpfs) and verify before unpacking
mkdir -p /opt/vf-setup && cd /opt/vf-setup
fetch() {
  curl -fsSL --retry 3 -o "$3" "$1"
  echo "$2  $3" | sha256sum -c -
}
fetch "$NODE_URL" "$NODE_SHA256" node.tar.xz
fetch "$FFMPEG_URL" "$FFMPEG_SHA256" ffmpeg.tar.xz
tar -xJf node.tar.xz -C /usr/local --strip-components=1
tar -xJf ffmpeg.tar.xz -C /usr/local/bin --strip-components=2 --wildcards '*/bin/ffmpeg' '*/bin/ffprobe'

# Non-root service user and caption font
dnf install -y dejavu-sans-fonts
useradd --system --home-dir /opt/vf-worker --shell /sbin/nologin vfworker
mkdir -p /opt/vf-worker/fonts
cp /usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf /opt/vf-worker/fonts/DejaVuSans.ttf
chown -R vfworker:vfworker /opt/vf-worker

# Started by the launch template user data after it downloads main.mjs; never enabled here
cat > /etc/systemd/system/vf-worker.service <<'UNIT'
[Unit]
Description=Video Farm render worker
After=network-online.target

[Service]
User=vfworker
EnvironmentFile=/etc/vf-worker.env
ExecStart=/usr/local/bin/node /opt/vf-worker/main.mjs
Restart=no
# "+" runs as root: vfworker may not shut the instance down
ExecStopPost=+/sbin/shutdown -h now
StandardOutput=journal+console
StandardError=journal+console
NoNewPrivileges=yes
ProtectSystem=strict
PrivateTmp=yes
ReadWritePaths=/tmp /var/tmp
UNIT
systemctl daemon-reload

# Prove the tools work before declaring success
/usr/local/bin/node --version
/usr/local/bin/ffmpeg -version
/usr/local/bin/ffprobe -version
/usr/local/bin/ffmpeg -hide_banner -encoders | grep libx264 > /dev/null
/usr/local/bin/ffmpeg -hide_banner -filters | grep drawtext > /dev/null
/usr/local/bin/ffmpeg -hide_banner -filters | grep loudnorm > /dev/null
command -v aws

rm -rf /opt/vf-setup
echo "VF SETUP OK: create the image from this stopped instance"
shutdown -h now
