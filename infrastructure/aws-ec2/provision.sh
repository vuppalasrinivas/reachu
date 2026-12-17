#!/usr/bin/env bash
# Create the AWS resources for a single-server Reachu deployment. Run ONCE from your machine
# after `aws login`. Creates: SSH key pair, private S3 backup bucket, IAM role for the server,
# security group, EC2 instance (Ubuntu 24.04) and an Elastic IP. Uses the region's default VPC.
# Overrides: AWS_REGION (ap-south-1), NAME (reachu), INSTANCE_TYPE (t3.small), DISK_GB (30).
set -euo pipefail

REGION=${AWS_REGION:-ap-south-1}
NAME=${NAME:-reachu}
INSTANCE_TYPE=${INSTANCE_TYPE:-t3.small}
DISK_GB=${DISK_GB:-30}
HERE=$(cd "$(dirname "$0")" && pwd)
aws() { command aws --region "$REGION" "$@"; }

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET="$NAME-backups-$ACCOUNT"
MY_IP=$(curl -fsS https://checkip.amazonaws.com)
echo "Account $ACCOUNT, region $REGION, SSH allowed from $MY_IP"

echo "==> SSH key pair"
KEY_FILE="$HOME/.ssh/$NAME.pem"
if [ ! -f "$KEY_FILE" ]; then
  (umask 077 && aws ec2 create-key-pair --key-name "$NAME" --key-type ed25519 \
    --query KeyMaterial --output text > "$KEY_FILE")
fi

echo "==> Backup bucket s3://$BUCKET (private, encrypted, dumps kept 30 days)"
if [ "$REGION" = us-east-1 ]; then
  aws s3api create-bucket --bucket "$BUCKET" >/dev/null
else
  aws s3api create-bucket --bucket "$BUCKET" \
    --create-bucket-configuration LocationConstraint="$REGION" >/dev/null
fi
aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration \
  '{"Rules":[{"ID":"expire-dumps","Status":"Enabled","Filter":{"Prefix":"postgres/"},"Expiration":{"Days":30}}]}'

echo "==> IAM role $NAME-server (lets the server write backups; no access keys on the server)"
aws iam create-role --role-name "$NAME-server" --assume-role-policy-document \
  '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
aws iam put-role-policy --role-name "$NAME-server" --policy-name backups --policy-document \
  "{\"Version\":\"2012-10-17\",\"Statement\":[
    {\"Effect\":\"Allow\",\"Action\":[\"s3:PutObject\",\"s3:GetObject\"],\"Resource\":\"arn:aws:s3:::$BUCKET/*\"},
    {\"Effect\":\"Allow\",\"Action\":\"s3:ListBucket\",\"Resource\":\"arn:aws:s3:::$BUCKET\"}]}"
# Read-only and free: the Server & AWS page's credits, free tier use, billing estimate, S3 sizes.
aws iam put-role-policy --role-name "$NAME-server" --policy-name platform-status --policy-document \
  '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["freetier:GetAccountPlanState","freetier:GetFreeTierUsage","cloudwatch:GetMetricStatistics"],"Resource":"*"}]}'
aws iam create-instance-profile --instance-profile-name "$NAME-server" >/dev/null
aws iam add-role-to-instance-profile --instance-profile-name "$NAME-server" --role-name "$NAME-server"

echo "==> Security group: 80/443 open, SSH only from $MY_IP"
SG=$(aws ec2 create-security-group --group-name "$NAME" --description "Reachu server" \
  --query GroupId --output text)
aws ec2 authorize-security-group-ingress --group-id "$SG" --ip-permissions \
  "IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0}]" \
  "IpProtocol=tcp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0}]" \
  "IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=$MY_IP/32}]" >/dev/null

echo "==> EC2 instance ($INSTANCE_TYPE, Ubuntu 24.04, ${DISK_GB} GB encrypted disk)"
AMI=$(aws ssm get-parameter \
  --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
  --query Parameter.Value --output text)
INSTANCE=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  # A new instance profile takes a few seconds to become usable, so retry.
  INSTANCE=$(aws ec2 run-instances --image-id "$AMI" --instance-type "$INSTANCE_TYPE" \
    --key-name "$NAME" --security-group-ids "$SG" \
    --iam-instance-profile Name="$NAME-server" \
    --block-device-mappings "DeviceName=/dev/sda1,Ebs={VolumeSize=$DISK_GB,VolumeType=gp3,Encrypted=true}" \
    --metadata-options HttpTokens=required \
    --user-data "file://$HERE/setup-server.sh" \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$NAME}]" \
    --query 'Instances[0].InstanceId' --output text) && break
  echo "   waiting for the IAM instance profile..."
  sleep 10
done
[ -n "$INSTANCE" ] || { echo "Could not launch the instance" >&2; exit 1; }
aws ec2 wait instance-running --instance-ids "$INSTANCE"

echo "==> Elastic IP"
ALLOC=$(aws ec2 allocate-address --domain vpc \
  --tag-specifications "ResourceType=elastic-ip,Tags=[{Key=Name,Value=$NAME}]" \
  --query AllocationId --output text)
aws ec2 associate-address --instance-id "$INSTANCE" --allocation-id "$ALLOC" >/dev/null
IP=$(aws ec2 describe-addresses --allocation-ids "$ALLOC" --query 'Addresses[0].PublicIp' --output text)

cat <<EOF

Done.
  Instance:      $INSTANCE
  Public IP:     $IP
  SSH:           ssh -i $KEY_FILE ubuntu@$IP
  Backup bucket: $BUCKET   (put this in .env.production as BACKUP_S3_BUCKET)

Next: create a DNS A record for your domain pointing at $IP, then run
  infrastructure/aws-ec2/deploy.sh $IP
EOF
