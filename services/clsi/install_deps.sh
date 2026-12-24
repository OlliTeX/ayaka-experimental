#!/bin/bash
set -ex

apt-get update

apt-get install -y \
  poppler-utils \
  ghostscript \

rm -rf /var/lib/apt/lists/*

# Allow ImageMagick to process PDF files. This is for tests only, but since we
# use the production images for tests, this will apply to production as well.
# (The former hardcoded-line-number `patch` broke when the base image's
# policy.xml shifted; sed on the exact policy line is shift-proof.)
for policy in /etc/ImageMagick-*/policy.xml; do
  [ -f "$policy" ] || continue
  sed -i '/<policy domain="coder" rights="none" pattern="PDF" \/>/d' "$policy"
done
