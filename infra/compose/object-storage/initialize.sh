#!/bin/sh

set -eu

endpoint="${OBJECT_STORAGE_ENDPOINT:?OBJECT_STORAGE_ENDPOINT is required}"
access_key="${OBJECT_STORAGE_ACCESS_KEY:?OBJECT_STORAGE_ACCESS_KEY is required}"
secret_key="${OBJECT_STORAGE_SECRET_KEY:?OBJECT_STORAGE_SECRET_KEY is required}"
bucket="${OBJECT_STORAGE_BUCKET:?OBJECT_STORAGE_BUCKET is required}"

case "$bucket" in
  *[!a-z0-9.-]* | .* | *.)
    printf '%s\n' 'OBJECT_STORAGE_BUCKET must be a non-empty lowercase S3 bucket name.' >&2
    exit 1
    ;;
esac

mc alias set local "$endpoint" "$access_key" "$secret_key"
mc mb --ignore-existing "local/$bucket"
mc anonymous set none "local/$bucket"
