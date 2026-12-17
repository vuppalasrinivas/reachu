#!/usr/bin/env python3
"""Writes the server & AWS status shown on the app's /platform page.

Runs hourly from cron on the server (installed by server-deploy.sh), as the server's IAM role:
no access keys. Only free AWS APIs are called (Free Tier API, CloudWatch GetMetricStatistics);
Cost Explorer is avoided because it costs $0.01 per request. Each part is collected on its own, so
a missing permission shows as that part's error instead of breaking the page. The API reads the
file through a read-only mount and turns it into PlatformStatusDto (apps/api/src/platform).

Usage: collect-status.py [output file]   (default /opt/reachu/status/status.json)
"""
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone

ENV_FILE = os.environ.get("ENV_FILE", "/opt/reachu/.env.production")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/opt/reachu/status/status.json"


def env_value(name, default=""):
    try:
        with open(ENV_FILE) as f:
            for line in f:
                if line.startswith(name + "="):
                    return line.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        pass
    return default


def aws(*args, region):
    """Runs the AWS CLI; returns parsed JSON or raises with AWS's own message."""
    result = subprocess.run(
        ["aws", *args, "--region", region, "--output", "json"],
        capture_output=True,
        text=True,
        timeout=60,
    )
    if result.returncode != 0:
        lines = (result.stderr or "AWS CLI failed").strip().splitlines()
        raise RuntimeError(lines[-1][:300] if lines else "AWS CLI failed")
    return json.loads(result.stdout or "{}")


def section(fn):
    try:
        return {"ok": True, "raw": fn()}
    except Exception as e:  # each part fails on its own
        return {"ok": False, "error": str(e)[:300]}


def iso(t):
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


def metric(namespace, name, dimensions, stat, region, days, period):
    now = datetime.now(timezone.utc)
    return aws(
        "cloudwatch", "get-metric-statistics",
        "--namespace", namespace, "--metric-name", name,
        "--dimensions", *[f"Name={k},Value={v}" for k, v in dimensions],
        "--start-time", iso(now - timedelta(days=days)), "--end-time", iso(now),
        "--period", str(period), "--statistics", stat,
        region=region,
    )


def free_tier_usage():
    usages, token = [], None
    while True:
        args = ["freetier", "get-free-tier-usage"] + (["--next-token", token] if token else [])
        page = aws(*args, region="us-east-1")
        usages += page.get("freeTierUsages", [])
        token = page.get("nextToken")
        if not token:
            return {"freeTierUsages": usages}


def buckets(region):
    names = [b for b in env_value("BACKUP_S3_BUCKET").split(",") if b]
    out = []
    for b in names:
        out.append({
            "bucket": b,
            "size": metric("AWS/S3", "BucketSizeBytes",
                           [("BucketName", b), ("StorageType", "StandardStorage")],
                           "Average", region, 3, 86400),
            "objects": metric("AWS/S3", "NumberOfObjects",
                              [("BucketName", b), ("StorageType", "AllStorageTypes")],
                              "Average", region, 3, 86400),
        })
    return out


def disk():
    d = shutil.disk_usage("/")
    return {"total": d.total, "used": d.used, "free": d.free}


def memory():
    info = {}
    with open("/proc/meminfo") as f:
        for line in f:
            key, value = line.split(":", 1)
            info[key] = int(value.split()[0]) * 1024
    return {"total": info["MemTotal"], "available": info["MemAvailable"]}


def main():
    region = env_value("AWS_REGION", "ap-south-1")
    status = {
        "collectedAt": iso(datetime.now(timezone.utc)),
        "plan": section(lambda: aws("freetier", "get-account-plan-state", region="us-east-1")),
        # Billing metrics live in us-east-1 and exist only with billing alerts turned on.
        "charges": section(lambda: metric("AWS/Billing", "EstimatedCharges",
                                          [("Currency", "USD")], "Maximum",
                                          "us-east-1", 2, 21600)),
        "freeTier": section(free_tier_usage),
        "s3": section(lambda: buckets(region)),
        "disk": section(disk),
        "memory": section(memory),
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    tmp = OUT + ".tmp"
    with open(tmp, "w") as f:
        json.dump(status, f, default=str)
    os.chmod(tmp, 0o644)
    os.replace(tmp, OUT)  # the API never sees a half-written file
    failed = [k for k, v in status.items() if isinstance(v, dict) and not v.get("ok", True)]
    print(f"status written to {OUT}" + (f"; failed: {', '.join(failed)}" if failed else ""))


if __name__ == "__main__":
    main()
