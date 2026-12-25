#!/bin/sh

set -ex

apt-get update

apt-get install ghostscript imagemagick optipng iproute2 --yes

rm -rf /var/lib/apt/lists/*

# Allow ImageMagick to process PDF files. Filestore does pdf to image
# conversion for the templates service.
# (The former hardcoded-line-number `patch` broke when the base image's
# policy.xml shifted; sed on the exact policy line is shift-proof.)
for policy in /etc/ImageMagick-*/policy.xml; do
  [ -f "$policy" ] || continue
  sed -i '/<policy domain="coder" rights="none" pattern="PDF" \/>/d' "$policy"
done

# Add resource limits for ImageMagick, For Large PDF.
# (guard each base dir: trixie ships ImageMagick 7, not 6)
for policy in /etc/ImageMagick-*/policy.xml; do
  [ -f "$policy" ] || continue
  sed -i -E \
    -e 's/(<policy[^>]*domain="resource"[^>]*name="memory"[^>]*value=")[^"]*(")/\12GiB\2/' \
    -e 's/(<policy[^>]*domain="resource"[^>]*name="map"[^>]*value=")[^"]*(")/\14GiB\2/' \
    -e 's/(<policy[^>]*domain="resource"[^>]*name="area"[^>]*value=")[^"]*(")/\14GP\2/' \
    -e 's/(<policy[^>]*domain="resource"[^>]*name="disk"[^>]*value=")[^"]*(")/\11GiB\2/' \
    "$policy"
done
