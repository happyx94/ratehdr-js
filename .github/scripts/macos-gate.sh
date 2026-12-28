#!/usr/bin/env bash
# Starts a macOS workflow and waits for it.
#
# Hosted macOS runners are short, and GitHub cancels a job that gets no runner
# after about 15 minutes, which fails the whole run. When every failed job in
# the macOS run was cancelled before any step ran, this tries again. A real
# failure (a job that started and failed) fails this step.
#
# Usage: macos-gate.sh WORKFLOW_FILE [TRIES]
# Needs GH_TOKEN with actions: write, and GH_REPO.
set -euo pipefail

wf=$1
tries=${2:-3}
ref=$GITHUB_REF_NAME

for try in $(seq 1 "$tries"); do
  tag="gate-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-${try}"
  gh workflow run "$wf" --ref "$ref" -f caller="$tag"

  id=""
  for _ in $(seq 1 30); do
    sleep 10
    id=$(gh run list --workflow "$wf" --event workflow_dispatch --limit 20 \
      --json databaseId,displayTitle \
      --jq ".[] | select(.displayTitle | endswith(\"$tag\")) | .databaseId" | head -n 1)
    [ -n "$id" ] && break
  done
  if [ -z "$id" ]; then
    echo "::error::could not find the $wf run that was just started"
    exit 1
  fi
  url="$GITHUB_SERVER_URL/$GH_REPO/actions/runs/$id"
  echo "try $try: $url"

  while [ "$(gh run view "$id" --json status --jq .status)" != completed ]; do
    sleep 30
  done

  conclusion=$(gh run view "$id" --json conclusion --jq .conclusion)
  if [ "$conclusion" = success ]; then
    echo "macOS passed: $url"
    exit 0
  fi

  started_and_failed=$(gh api "repos/$GH_REPO/actions/runs/$id/jobs?per_page=100" --jq '
    [.jobs[]
     | select(.conclusion != "success" and .conclusion != "skipped")
     | select(.conclusion != "cancelled" or (.steps | length) > 0)]
    | length')
  if [ "$started_and_failed" != 0 ]; then
    echo "::error::macOS failed: $url"
    exit 1
  fi

  echo "::warning::try $try got no macOS runner: $url"
  if [ "$try" -lt "$tries" ]; then sleep 60; fi
done

echo "::warning::no macOS runner after $tries tries, so macOS was not tested"
echo "No macOS runner after $tries tries, so macOS was not tested for $ref." >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
