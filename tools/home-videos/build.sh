#!/usr/bin/env bash
# Apply the Gallery release overlay in a disposable copy, leaving the checkout alone.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ "$(uname -s)" == Darwin ]]; then
  export PATH="$(brew --prefix gnu-sed)/libexec/gnubin:$(brew --prefix coreutils)/libexec/gnubin:$PATH"
fi
if ! sed --version 2>/dev/null | grep -q GNU; then
  echo 'This build needs GNU sed for the Gallery branding scripts.' >&2
  exit 1
fi
if [[ -z "${FORK_VERSION:-}" ]]; then
  FORK_VERSION=$(git describe --tags --abbrev=0 --match 'v[0-9]*.[0-9]*.[0-9]*')
fi
export FORK_VERSION
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
# Include working tree edits and the new web feature even before its first commit.
# Leave out ignored and unrelated untracked files, credentials and the test submodule.
{
  git ls-files --cached -z -- . ':(exclude)e2e/test-assets'
  git ls-files --others --exclude-standard -z -- web/src/lib/gallery/home-videos 'web/src/routes/(user)/tv' \
    'web/static/poolnoodle*.png' branding/assets/notification-icon.png branding/assets/splash.png
} | tar -cf - --null -T - | tar -xf - -C "$stage"
cd "$stage"
./branding/scripts/apply-branding.sh
./branding/scripts/verify-branding.sh
docker build -t local/pool-noodle:home-videos -f server/Dockerfile .
docker build -t local/pool-noodle-ml:home-videos -f machine-learning/Dockerfile machine-learning
