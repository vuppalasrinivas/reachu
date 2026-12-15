#!/usr/bin/env bash
# First-boot setup for the Reachu server (Ubuntu 24.04, x86_64). provision.sh passes this file as
# EC2 user data, so it runs once as root when the instance is created.
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive

# Swap gives headroom for memory spikes on a small (2 GB) instance.
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

apt-get update
apt-get install -y ca-certificates curl unzip

# Docker Engine + Compose plugin
curl -fsSL https://get.docker.com | sh
usermod -aG docker ubuntu

# AWS CLI v2 (for database backups to S3; credentials come from the instance role)
curl -fsSL https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip -o /tmp/awscliv2.zip
unzip -q /tmp/awscliv2.zip -d /tmp
/tmp/aws/install
rm -rf /tmp/aws /tmp/awscliv2.zip

install -d -o ubuntu -g ubuntu /opt/reachu

# Nightly database backup at 02:15 UTC
echo '15 2 * * * ubuntu bash /opt/reachu/app/infrastructure/aws-ec2/backup.sh >> /opt/reachu/backup.log 2>&1' \
  > /etc/cron.d/reachu-backup
